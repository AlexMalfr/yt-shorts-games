from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import models  # noqa: F401  (registers models on Base.metadata)
from app.api import router
from app.config import settings
from app.database import Base, SessionLocal, engine
from app.game.service import GameService
from app.stream_admin import router as stream_admin_router, seed_stream_destinations
from app.stream_admin import worker_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    with SessionLocal.begin() as db:
        seed_stream_destinations(db)
    app.state.streamer_status = None
    app.state.game = GameService()
    await app.state.game.start()
    try:
        yield
    finally:
        await app.state.game.stop()


app = FastAPI(
    title="yt-shorts-games API",
    description="Jeu temps réel et administration des destinations de diffusion.",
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
