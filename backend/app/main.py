from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import delete, select

from app import models  # noqa: F401  (registers models on Base.metadata)
from app.api import router
from app.chat import BotSimulator, ChatIngestionHub, TikTokChatAdapter, YouTubeChatAdapter
from app.chat.base import DEFAULT_FORBIDDEN_WORDS, parse_forbidden_words
from app.config import settings
from app.database import Base, SessionLocal, engine
from app.engine.broadcaster import Broadcaster
from app.engine.orchestrator import SessionOrchestrator
from app.engine.scoring import ScoringService
from app.games import default_registry, discover_builtin_games
from app.models import ChatRestriction, Player
from app.stream_admin import router as stream_admin_router, seed_stream_destinations
from app.stream_admin import worker_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    with SessionLocal.begin() as db:
        seed_stream_destinations(db)
        db.execute(delete(ChatRestriction).where(ChatRestriction.expires_at <= datetime.now(timezone.utc)))
        restrictions = db.execute(select(
            ChatRestriction.platform, ChatRestriction.platform_user_id, ChatRestriction.expires_at
        )).all()
        banned_rows = db.execute(
            select(Player.platform, Player.platform_user_id).where(Player.is_banned.is_(True))
        ).all()

    discover_builtin_games()

    extra_forbidden = parse_forbidden_words(settings.chat_forbidden_words)
    hub = ChatIngestionHub(
        rate_limit_sec=settings.chat_rate_limit_sec,
        forbidden_words=(*DEFAULT_FORBIDDEN_WORDS, *extra_forbidden),
    )
    hub.register_adapter("youtube", YouTubeChatAdapter())
    hub.register_adapter("tiktok", TikTokChatAdapter())
    hub.load_bans([(row[0], row[1]) for row in banned_rows])

    for platform, uid, until in restrictions:
        if until is None:
            hub.set_banned(platform, uid, True)
        else:
            # SQLite returns naive values for UTC timestamps.
            hub.set_mute(platform, uid, until.replace(tzinfo=timezone.utc))

    broadcaster = Broadcaster()
    scoring = ScoringService(session_factory=SessionLocal)
    simulator = BotSimulator(hub)
    orchestrator = SessionOrchestrator(
        registry=default_registry,
        hub=hub,
        simulator=simulator,
        scoring=scoring,
        broadcaster=broadcaster,
        session_factory=SessionLocal,
    )
    simulator._context_provider = orchestrator.get_simulator_context

    app.state.streamer_status = None
    app.state.hub = hub
    app.state.simulator = simulator
    app.state.broadcaster = broadcaster
    app.state.scoring = scoring
    app.state.orchestrator = orchestrator
    app.state.registry = default_registry

    await orchestrator.start()
    try:
        yield
    finally:
        simulator.stop()
        await orchestrator.stop()
        await hub.stop_all()


app = FastAPI(
    title="yt-shorts-games API",
    description="Jeu temps réel, API publique et administration de la plateforme.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)
app.include_router(stream_admin_router)
app.include_router(worker_router)
