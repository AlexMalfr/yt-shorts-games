from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Path, Query, Request, Response
from fastapi.routing import APIRoute
from sqlalchemy import and_, delete, func, select
from sqlalchemy.orm import Session

from app.auth import require_admin
from app.chat.base import AdapterRuntimeStatus
from app.config import settings
from app.database import get_db
from app.models import ChatRestriction, Match, Player, PointReset
from app.schemas.api import (
    AdapterConfigRequest,
    AdminApiError,
    AdminStatusOut,
    AnnounceOut,
    AnnounceRequest,
    BanEntryOut,
    BanStatusOut,
    ChatSendOut,
    ChatSendPlatformResult,
    ChatSendRequest,
    ModerationPlayerOut,
    MuteEntryOut,
    MuteRequest,
    NextGameOut,
    NextGameRequest,
    RotationOut,
    RotationUpdateRequest,
    SimulatorConfigRequest,
    SimulatorStatusOut,
    TiebreakerOut,
)


class AdminNoStoreRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request):
            response = await handler(request)
            response.headers["Cache-Control"] = "no-store"
            return response

        return handle


router = APIRouter(
    prefix="/api/admin",
    tags=["Administration"],
    dependencies=[Depends(require_admin)],
    route_class=AdminNoStoreRoute,
    responses={
        401: {"model": AdminApiError, "description": "Token administrateur manquant ou invalide."},
        503: {"model": AdminApiError, "description": "Configuration serveur requise."},
    },
)
Database = Annotated[Session, Depends(get_db)]


ModeratedPlatform = Literal["web", "youtube", "tiktok", "twitch"]
PlatformId = Annotated[str, Path(min_length=1, max_length=128)]


def _player(db: Session, platform: str, uid: str) -> Player | None:
    return db.scalar(
        select(Player).where(Player.platform == platform, Player.platform_user_id == uid)
    )


def _set_player_ban(
    request: Request,
    db: Session,
    platform: ModeratedPlatform,
    platform_user_id: str,
    banned: bool,
) -> None:
    key = (platform, platform_user_id)
    player = _player(db, *key)
    restriction = db.get(ChatRestriction, key)
    if player is not None:
        player.is_banned = banned
    # A ban supersedes a mute. A subsequent unban must not resurrect it.
    if player is None and banned:
        db.merge(ChatRestriction(platform=platform, platform_user_id=platform_user_id, expires_at=None))
    elif restriction and (banned or restriction.expires_at is None):
        db.delete(restriction)
    db.commit()
    hub = request.app.state.hub
    if banned:
        hub.set_mute(*key, None)
    hub.set_banned(*key, banned)


@router.get("/status", response_model=AdminStatusOut, summary="Lire l’état global de la plateforme")
async def get_admin_status(request: Request) -> dict[str, Any]:
    return request.app.state.orchestrator.get_admin_status()


@router.post(
    "/next-game",
    response_model=NextGameOut,
    summary="Forcer la transition vers le jeu suivant",
    responses={404: {"model": AdminApiError, "description": "Jeu introuvable."}},
)
async def force_next_game(
    request: Request,
    body: NextGameRequest = Body(default_factory=NextGameRequest),
) -> NextGameOut:
    orchestrator = request.app.state.orchestrator
    try:
        await orchestrator.force_next_game(body.game_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from None
    return NextGameOut(
        ok=True,
        phase=orchestrator._phase,
        game_id=orchestrator._active_game.game_id
        if orchestrator._active_game is not None
        else None,
    )


@router.get("/rotation", response_model=RotationOut, summary="Lire la rotation de jeux active")
def get_rotation(request: Request) -> RotationOut:
    orchestrator = request.app.state.orchestrator
    return RotationOut(
        **orchestrator._registry.get_state(),
        target_player_count=orchestrator._target_player_count,
    )


@router.put(
    "/rotation",
    response_model=RotationOut,
    summary="Mettre à jour la rotation de jeux",
    responses={422: {"model": AdminApiError, "description": "Configuration de rotation invalide."}},
)
async def update_rotation(
    request: Request, body: RotationUpdateRequest
) -> dict[str, Any]:
    orchestrator = request.app.state.orchestrator
    try:
        return orchestrator.set_rotation(
            pool=body.pool,
            queue=body.queue,
            target_player_count=body.target_player_count,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.post(
    "/finish-game",
    response_model=NextGameOut,
    summary="Enregistrer les scores actuels et revenir directement en attente",
    responses={409: {"model": AdminApiError, "description": "Aucune manche à terminer."}},
)
async def finish_game(request: Request) -> NextGameOut:
    orchestrator = request.app.state.orchestrator
    if not orchestrator.finish_game():
        raise HTTPException(status_code=409, detail="Aucune manche à terminer.")
    return NextGameOut(ok=True, phase=orchestrator._phase)


@router.post(
    "/tiebreaker",
    response_model=TiebreakerOut,
    summary="Rejouer le même jeu avec les mêmes équipes et les scores à zéro",
    responses={
        409: {
            "model": AdminApiError,
            "description": "Aucune manche active ne permet de lancer une revanche.",
        }
    },
)
async def trigger_tiebreaker(request: Request) -> TiebreakerOut:
    orchestrator = request.app.state.orchestrator
    if not orchestrator.trigger_tiebreaker():
        raise HTTPException(
            status_code=409,
            detail="Impossible de lancer une revanche hors d’une manche en cours.",
        )
    return TiebreakerOut(ok=True, phase=orchestrator._phase)


@router.post("/announce", response_model=AnnounceOut, summary="Diffuser un message des organisateurs sur le stream et sur /play")
async def announce(request: Request, body: AnnounceRequest) -> AnnounceOut:
    request.app.state.orchestrator.announce(body.message)
    return AnnounceOut(ok=True)


@router.post(
    "/chat/send",
    response_model=ChatSendOut,
    summary="Envoyer un message dans le chat des plateformes connectées",
)
async def send_platform_chat(request: Request, body: ChatSendRequest) -> ChatSendOut:
    hub = request.app.state.hub
    raw_results = await hub.send_to_platforms(body.message, platforms=body.platforms)
    results = [
        ChatSendPlatformResult(platform=platform, sent=sent, detail=detail)
        for platform, (sent, detail) in raw_results.items()
    ]
    return ChatSendOut(ok=any(r.sent for r in results), results=results)


@router.put(
    "/adapters/{platform}",
    response_model=AdapterRuntimeStatus,
    summary="Configurer ou arrêter un adapter de chat",
    responses={404: {"model": AdminApiError, "description": "Adapter introuvable."}},
)
async def configure_adapter(
    platform: Literal["youtube", "tiktok"],
    body: AdapterConfigRequest,
    request: Request,
) -> AdapterRuntimeStatus:
    hub = request.app.state.hub
    if not body.enabled:
        return await hub.stop_adapter(platform)

    config: dict[str, Any] = {}
    if body.video_id is not None:
        config["video_id"] = body.video_id
    if body.live_chat_id is not None:
        config["live_chat_id"] = body.live_chat_id
    if body.handle is not None:
        config["handle"] = body.handle
    if body.unique_id is not None:
        config["unique_id"] = body.unique_id
    if platform == "youtube" and settings.youtube_api_key is not None:
        config["api_key"] = settings.youtube_api_key.get_secret_value()

    try:
        return await hub.configure_adapter(platform, config)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from None


@router.put(
    "/simulator",
    response_model=SimulatorStatusOut,
    summary="Configurer le simulateur de bots",
)
async def configure_simulator(
    request: Request, body: SimulatorConfigRequest
) -> dict[str, Any]:
    return request.app.state.simulator.configure(
        enabled=body.enabled,
        count=body.count,
        rate_per_sec=body.rate_per_sec,
        unranked=body.unranked,
    )


@router.get("/bans", response_model=list[BanEntryOut], summary="Lister les utilisateurs bannis")
async def list_bans(request: Request, db: Database) -> list[BanEntryOut]:
    hub = request.app.state.hub
    db_banned = db.scalars(select(Player).where(Player.is_banned.is_(True))).all()
    entries: dict[tuple[str, str], BanEntryOut] = {
        (p.platform, p.platform_user_id): BanEntryOut(
            platform=p.platform,
            platform_user_id=p.platform_user_id,
            username=p.username,
        )
        for p in db_banned
    }
    for platform, uid in hub.banned_users:
        if (platform, uid) not in entries:
            entries[(platform, uid)] = BanEntryOut(
                platform=platform,
                platform_user_id=uid,
                username=None,
            )
    return list(entries.values())


@router.put(
    "/bans/{platform}/{platform_user_id}",
    response_model=BanStatusOut,
    summary="Bloquer les commandes et masquer le joueur des classements",
)
async def ban_player(
    request: Request,
    db: Database,
    platform: ModeratedPlatform,
    platform_user_id: PlatformId,
) -> BanStatusOut:
    _set_player_ban(request, db, platform, platform_user_id, True)
    return BanStatusOut(
        platform=platform,
        platform_user_id=platform_user_id,
        banned=True,
    )


@router.delete(
    "/bans/{platform}/{platform_user_id}",
    status_code=204,
    summary="Débannir un utilisateur",
)
async def unban_player(
    request: Request,
    db: Database,
    platform: ModeratedPlatform,
    platform_user_id: PlatformId,
) -> Response:
    _set_player_ban(request, db, platform, platform_user_id, False)
    return Response(status_code=204)


@router.get("/players", summary="Chercher un joueur par pseudo ou identifiant, même en jeu")
async def search_players(
    request: Request, db: Database, q: Annotated[str, Query(min_length=1, max_length=128)]
) -> list[ModerationPlayerOut]:
    term = q.strip()
    if not term:
        return []
    players = db.scalars(
        select(Player)
        .where(
            Player.platform != "bot",
            Player.username.icontains(term, autoescape=True) | (Player.platform_user_id == term),
        )
        .order_by((Player.platform_user_id == term).desc(), Player.last_seen_at.desc(), Player.id)
        .limit(30)
    )
    results = {
        (p.platform, p.platform_user_id): ModerationPlayerOut(
            id=p.id, username=p.username, platform=p.platform, platform_user_id=p.platform_user_id,
            avatar_url=p.avatar_url, avatar_seed=p.avatar_seed, total_points=p.total_points,
        )
        for p in players
    }
    for live in request.app.state.orchestrator.moderation_roster():
        key = (live.platform, live.platform_user_id)
        if term.casefold() not in live.username.casefold() and term != live.platform_user_id:
            continue
        row = results.get(key)
        results[key] = ModerationPlayerOut(
            id=row.id if row else None, username=live.username, platform=live.platform,
            platform_user_id=live.platform_user_id, avatar_url=live.avatar_url,
            avatar_seed=live.avatar_seed, total_points=row.total_points if row else 0,
        )
    return list(results.values())


@router.get("/mutes", summary="Lister les mutes en cours")
def list_mutes(db: Database) -> list[MuteEntryOut]:
    rows = db.execute(
        select(ChatRestriction, Player.username)
        .outerjoin(Player, and_(
            ChatRestriction.platform == Player.platform,
            ChatRestriction.platform_user_id == Player.platform_user_id,
        ))
        .where(ChatRestriction.expires_at > datetime.now(timezone.utc))
        .order_by(ChatRestriction.expires_at)
    )
    return [
        MuteEntryOut(
            platform=r.platform, platform_user_id=r.platform_user_id,
            username=name, expires_at=r.expires_at.replace(tzinfo=timezone.utc),
        )
        for r, name in rows
    ]


@router.put("/mutes/{platform}/{platform_user_id}", summary="Suspendre les commandes pendant 1 à 1440 minutes")
async def mute_player(
    request: Request, db: Database, platform: ModeratedPlatform, platform_user_id: PlatformId,
    body: MuteRequest,
) -> MuteEntryOut:
    hub = request.app.state.hub
    if hub.restriction(platform, platform_user_id) == "banned":
        raise HTTPException(409, "Ce joueur est déjà banni.")
    now = datetime.now(timezone.utc)
    until = now + timedelta(minutes=body.minutes)
    player = _player(db, platform, platform_user_id)
    name = player.username if player else None
    db.execute(delete(ChatRestriction).where(ChatRestriction.expires_at <= now))
    db.merge(ChatRestriction(platform=platform, platform_user_id=platform_user_id, expires_at=until))
    db.commit()
    hub.set_mute(platform, platform_user_id, until)
    return MuteEntryOut(
        platform=platform, platform_user_id=platform_user_id, username=name, expires_at=until,
    )


@router.delete("/mutes/{platform}/{platform_user_id}", status_code=204, summary="Lever un mute")
async def unmute_player(
    request: Request, db: Database, platform: ModeratedPlatform, platform_user_id: PlatformId,
) -> Response:
    row = db.get(ChatRestriction, (platform, platform_user_id))
    if row and row.expires_at is not None:
        db.delete(row)
        db.commit()
    request.app.state.hub.set_mute(platform, platform_user_id, None)
    return Response(status_code=204)


@router.post("/players/{player_id}/reset-points", status_code=204, summary="Remettre à zéro les points sans effacer les manches")
async def reset_points(player_id: int, request: Request, db: Database) -> Response:
    player = db.get(Player, player_id)
    if player is None or player.platform == "bot":
        raise HTTPException(404, "Joueur introuvable.")
    key = (player.platform, player.platform_user_id)
    last_match = db.scalar(select(func.max(Match.id))) or 0
    db.merge(PointReset(player_id=player_id, through_match_id=last_match))
    player.total_points = 0
    db.commit()
    request.app.state.orchestrator.reset_global_score(*key)
    return Response(status_code=204)
