from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi import WebSocket

from app.schemas.protocol import ActionFeedbackPayload


class Broadcaster:
    """Manages /ws/stream and /ws/play WebSocket clients and state fan-out."""

    def __init__(self) -> None:
        self.stream_clients: set[WebSocket] = set()
        self.play_clients: dict[WebSocket, str] = {}

    async def connect_stream(self, ws: WebSocket, *, accept: bool = False) -> None:
        if accept:
            await ws.accept()
        self.stream_clients.add(ws)

    def disconnect_stream(self, ws: WebSocket) -> None:
        self.stream_clients.discard(ws)

    async def connect_play(
        self, ws: WebSocket, player_key: str, *, accept: bool = False
    ) -> None:
        if accept:
            await ws.accept()
        self.play_clients[ws] = player_key

    def disconnect_play(self, ws: WebSocket) -> None:
        self.play_clients.pop(ws, None)

    async def send_feedback(
        self,
        player_key: str,
        payload: ActionFeedbackPayload | dict[str, Any],
    ) -> None:
        data = payload.model_dump() if isinstance(payload, ActionFeedbackPayload) else payload
        for ws, pk in list(self.play_clients.items()):
            if pk != player_key:
                continue
            try:
                await ws.send_json(data)
            except Exception:
                self.disconnect_play(ws)

    async def broadcast(
        self,
        base_payload_dict: dict[str, Any],
        me_builder: Callable[[str], dict[str, Any] | None] | None = None,
    ) -> None:
        for ws in list(self.stream_clients):
            try:
                await ws.send_json(base_payload_dict)
            except Exception:
                self.disconnect_stream(ws)

        for ws, player_key in list(self.play_clients.items()):
            try:
                if me_builder is not None:
                    me = me_builder(player_key)
                    payload = (
                        {**base_payload_dict, "me": me}
                        if me is not None
                        else base_payload_dict
                    )
                else:
                    payload = base_payload_dict
                await ws.send_json(payload)
            except Exception:
                self.disconnect_play(ws)

    def client_counts(self) -> dict[str, int]:
        return {
            "stream": len(self.stream_clients),
            "play": len(self.play_clients),
        }


__all__ = ["Broadcaster"]
