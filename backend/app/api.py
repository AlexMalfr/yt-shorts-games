"""HTTP + WebSocket API.

Chat multiplexers push viewer messages to POST /api/commands (or /batch).
Stream screens subscribe to WS /ws/game.
"""

from fastapi import APIRouter, Query, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from app import persistence
from app.game.catalog import catalog_payload
from app.game.service import GameService

router = APIRouter()


class CommandIn(BaseModel):
    platform: str = Field("web", min_length=1, max_length=20, examples=["youtube"])
    user: str = Field(min_length=1, max_length=40, examples=["Alex"])
    text: str = Field(max_length=200, examples=["cactus 5 2"])


class CommandOut(BaseModel):
    ok: bool
    ignored: bool  # true when the message was plain chat, not a command
    message: str


class BatchIn(BaseModel):
    commands: list[CommandIn] = Field(max_length=500)


def _service(request: Request) -> GameService:
    return request.app.state.game


def _run(service: GameService, cmd: CommandIn) -> CommandOut:
    r = service.submit(cmd.platform, cmd.user, cmd.text)
    return CommandOut(ok=r.ok, ignored=r.ignored, message=r.message)


@router.get("/api/health")
def health():
    return {"status": "ok"}


@router.post("/api/commands", response_model=CommandOut)
async def post_command(cmd: CommandIn, request: Request):
    return _run(_service(request), cmd)


@router.post("/api/commands/batch", response_model=list[CommandOut])
async def post_commands(batch: BatchIn, request: Request):
    service = _service(request)
    return [_run(service, cmd) for cmd in batch.commands]


@router.get("/api/catalog")
def get_catalog():
    return catalog_payload()


@router.get("/api/state")
async def get_state(request: Request):
    return _service(request).game.snapshot()


@router.get("/api/leaderboard")
def get_leaderboard(limit: int = Query(20, ge=1, le=100)):
    return persistence.top_players(limit)


@router.get("/api/rounds")
def get_rounds(limit: int = Query(20, ge=1, le=100)):
    return persistence.recent_rounds(limit)


@router.websocket("/ws/game")
async def game_socket(ws: WebSocket):
    service: GameService = ws.app.state.game
    await service.connect(ws)
    try:
        while True:
            await ws.receive_text()  # screens are read-only; keeps the socket open
    except WebSocketDisconnect:
        pass
    finally:
        service.disconnect(ws)
