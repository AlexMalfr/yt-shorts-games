from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Path, Request, Response
from fastapi.routing import APIRoute
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import require_admin
from app.chat.base import AdapterRuntimeStatus
from app.config import settings
from app.database import get_db
from app.models import Player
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


def _set_player_ban(
    request: Request,
    db: Session,
    platform: str,
    platform_user_id: str,
    banned: bool,
) -> None:
    hub = request.app.state.hub
    hub.set_banned(platform, platform_user_id, banned)

    player = db.scalar(
        select(Player).where(
            Player.platform == platform,
            Player.platform_user_id == platform_user_id,
        )
    )
    if player is not None:
        player.is_banned = banned
        db.commit()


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
def list_bans(request: Request, db: Database) -> list[BanEntryOut]:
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
    for platform, uid in hub._banned:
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
    summary="Bannir un utilisateur",
)
def ban_player(
    request: Request,
    db: Database,
    platform: Annotated[str, Path(min_length=1, max_length=20)],
    platform_user_id: Annotated[str, Path(min_length=1, max_length=128)],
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
def unban_player(
    request: Request,
    db: Database,
    platform: Annotated[str, Path(min_length=1, max_length=20)],
    platform_user_id: Annotated[str, Path(min_length=1, max_length=128)],
) -> Response:
    _set_player_ban(request, db, platform, platform_user_id, False)
    return Response(status_code=204)
