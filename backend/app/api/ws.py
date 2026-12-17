from __future__ import annotations

import json
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.chat.base import NormalizedChatEvent, sanitize_text, sanitize_username
from app.schemas.protocol import ActionFeedbackPayload

router = APIRouter(tags=["WebSockets"])


async def _send_feedback(
    ws: WebSocket,
    *,
    accepted: bool,
    reason: str | None = None,
    sfx_id: str | None = None,
    command: str | None = None,
) -> None:
    payload = ActionFeedbackPayload(
        accepted=accepted,
        reason=reason,
        sfx_id=sfx_id,
        command=command,
    )
    await ws.send_json(payload.model_dump())


@router.websocket("/ws/stream")
async def ws_stream(ws: WebSocket) -> None:
    broadcaster = ws.app.state.broadcaster
    orchestrator = ws.app.state.orchestrator
    await ws.accept()
    await broadcaster.connect_stream(ws, accept=False)
    try:
        await ws.send_json(orchestrator.build_snapshot(player_key=None))
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        broadcaster.disconnect_stream(ws)


@router.websocket("/ws/play")
async def ws_play(ws: WebSocket) -> None:
    broadcaster = ws.app.state.broadcaster
    orchestrator = ws.app.state.orchestrator
    hub = ws.app.state.hub

    await ws.accept()
    session_id: str | None = None
    player_key: str | None = None
    username: str = "Player"
    avatar_seed: str = ""

    try:
        while True:
            raw = await ws.receive_text()
            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                await _send_feedback(ws, accepted=False, reason="invalid_json")
                continue

            if not isinstance(data, dict):
                await _send_feedback(ws, accepted=False, reason="invalid_payload")
                continue

            msg_type = data.get("type")

            if msg_type == "hello":
                raw_sid = str(data.get("session_id") or "").strip()
                session_id = raw_sid[:64] if raw_sid else uuid4().hex
                raw_user = str(data.get("username") or "Player")
                avatar_seed = str(data.get("avatar_seed") or "")[:64]
                player = orchestrator.register_web_player(
                    session_id, raw_user, avatar_seed
                )
                player_key = player.player_key
                username = player.username
                await broadcaster.connect_play(ws, player_key, accept=False)
                await ws.send_json(orchestrator.build_snapshot(player_key=player_key))
                continue

            if player_key is None or session_id is None:
                await _send_feedback(ws, accepted=False, reason="hello_required")
                continue

            if msg_type == "update_profile":
                raw_user = str(data.get("username") or username)
                avatar_seed = str(data.get("avatar_seed") or avatar_seed)[:64]
                player = orchestrator.register_web_player(
                    session_id, raw_user, avatar_seed
                )
                username = player.username
                await ws.send_json(orchestrator.build_snapshot(player_key=player_key))
                continue

            if msg_type == "ready":
                text = "!ready"
            elif msg_type == "chat":
                raw_text = data.get("text")
                if not isinstance(raw_text, str):
                    await _send_feedback(ws, accepted=False, reason="invalid_text")
                    continue
                if len(raw_text) > 200:
                    await _send_feedback(ws, accepted=False, reason="text_too_long")
                    continue
                text = sanitize_text(raw_text, max_len=200)
                if not text:
                    await _send_feedback(ws, accepted=False, reason="empty")
                    continue
            else:
                await _send_feedback(ws, accepted=False, reason="unknown_message_type")
                continue

            event = NormalizedChatEvent(
                event_id=f"web-{uuid4().hex}",
                platform="web",
                platform_user_id=session_id,
                username=sanitize_username(username, max_len=24),
                avatar_url=None,
                text=text,
                timestamp=datetime.now(timezone.utc),
            )
            accepted, reject_reason = hub.ingest(event, enqueue=False)
            if not accepted:
                await _send_feedback(ws, accepted=False, reason=reject_reason)
                continue

            feedback = orchestrator.process_event(event)
            if feedback is None:
                await _send_feedback(ws, accepted=False, reason="ignored_in_phase")
            else:
                await _send_feedback(
                    ws,
                    accepted=feedback.accepted,
                    reason=feedback.reason,
                    sfx_id=feedback.sfx_id,
                )
    except WebSocketDisconnect:
        pass
    finally:
        broadcaster.disconnect_play(ws)
