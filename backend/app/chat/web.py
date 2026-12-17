from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from app.chat.base import NormalizedChatEvent, sanitize_text, sanitize_username
from app.chat.hub import ChatIngestionHub


class WebChatAdapter:
    """Helper producing sanitized NormalizedChatEvent instances for /ws/play."""

    def __init__(self, hub: ChatIngestionHub | None = None) -> None:
        self._hub = hub

    def submit_message(
        self,
        player_id: str,
        username: str,
        avatar_url: str | None,
        text: str,
        *,
        event_id: str | None = None,
    ) -> NormalizedChatEvent:
        """Build a sanitized web NormalizedChatEvent and optionally ingest it into the hub."""
        event = NormalizedChatEvent(
            event_id=event_id or f"web-{uuid4().hex}",
            platform="web",
            platform_user_id=player_id,
            username=sanitize_username(username, max_len=24),
            avatar_url=avatar_url,
            text=sanitize_text(text, max_len=200),
            timestamp=datetime.now(timezone.utc),
        )
        if self._hub is not None:
            self._hub.ingest(event)
        return event
