from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Request
from fastapi.routing import APIRoute
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import require_admin
from app.config import settings
from app.database import get_db
from app.models import Player
from app.schemas.api import (
    AdapterConfigRequest,
    AnnounceRequest,
    BanEntryOut,
    BanRequest,
    NextGameRequest,
    RotationUpdateRequest,
    SimulatorConfigRequest,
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
)
Database = Annotated[Session, Depends(get_db)]


@router.get("/status")
def get_admin_status(request: Request) -> dict[str, Any]:
    return request.app.state.orchestrator.get_admin_status()


@router.post("/next-game")
async def force_next_game(
    request: Request,
    body: NextGameRequest = Body(default_factory=NextGameRequest),
) -> dict[str, Any]:
    orchestrator = request.app.state.orchestrator
    try:
        await orchestrator.force_next_game(body.game_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from None
    return {
        "ok": True,
        "phase": orchestrator._phase,
        "game_id": orchestrator._active_game.game_id
        if orchestrator._active_game is not None
        else None,
    }


@router.put("/rotation")
def update_rotation(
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


@router.post("/tiebreaker")
def trigger_tiebreaker(request: Request) -> dict[str, Any]:
    orchestrator = request.app.state.orchestrator
    ok = orchestrator.trigger_tiebreaker()
    return {"ok": ok, "phase": orchestrator._phase}


@router.post("/announce")
def announce(request: Request, body: AnnounceRequest) -> dict[str, bool]:
    request.app.state.orchestrator.announce(body.message)
    return {"ok": True}


@router.put("/adapters/{platform}")
async def configure_adapter(
    platform: Literal["youtube", "tiktok"],
    body: AdapterConfigRequest,
    request: Request,
) -> dict[str, Any]:
    hub = request.app.state.hub
    if not body.enabled:
        status = await hub.stop_adapter(platform)
        return status.model_dump()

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
        status = await hub.configure_adapter(platform, config)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from None
    return status.model_dump()


@router.post("/simulator")
async def configure_simulator(
    request: Request, body: SimulatorConfigRequest
) -> dict[str, Any]:
    return request.app.state.simulator.configure(
        enabled=body.enabled,
        count=body.count,
        rate_per_sec=body.rate_per_sec,
        unranked=body.unranked,
    )


@router.post("/ban")
def set_ban(request: Request, body: BanRequest, db: Database) -> dict[str, Any]:
    hub = request.app.state.hub
    hub.set_banned(body.platform, body.platform_user_id, body.banned)

    player = db.scalar(
        select(Player).where(
            Player.platform == body.platform,
            Player.platform_user_id == body.platform_user_id,
        )
    )
    if player is not None:
        player.is_banned = body.banned
        db.commit()

    return {
        "ok": True,
        "platform": body.platform,
        "platform_user_id": body.platform_user_id,
        "banned": body.banned,
    }


@router.get("/bans", response_model=list[BanEntryOut])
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
