from __future__ import annotations

import asyncio
import re
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.games.sdk import Platform

AdapterState = Literal["stopped", "connecting", "connected", "reconnecting", "error"]

_HTML_TAG_RE = re.compile(r"<[^>]*>")
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def sanitize_username(raw: str, max_len: int = 24) -> str:
    """Strip HTML tags and control characters from a username and truncate."""
    cleaned = _HTML_TAG_RE.sub("", raw or "")
    cleaned = _CONTROL_CHAR_RE.sub("", cleaned)
    cleaned = " ".join(cleaned.split()).strip()
    if not cleaned:
        return "Player"
    return cleaned[:max_len]


def sanitize_text(raw: str, max_len: int = 200) -> str:
    """Strip HTML tags and control characters from chat text and truncate."""
    cleaned = _HTML_TAG_RE.sub("", raw or "")
    cleaned = _CONTROL_CHAR_RE.sub(" ", cleaned)
    cleaned = " ".join(cleaned.split()).strip()
    return cleaned[:max_len]


class NormalizedChatEvent(BaseModel):
    """Normalized chat event produced by all platform adapters."""

    event_id: str
    platform: Platform
    platform_user_id: str
    username: str
    avatar_url: str | None = None
    text: str
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class AdapterRuntimeStatus(BaseModel):
    """Runtime supervision status of a ChatAdapter."""

    platform: Platform
    state: AdapterState = "stopped"
    detail: str | None = None
    error: str | None = None
    retry_count: int = 0
    config: dict[str, Any] = Field(default_factory=dict)
    last_event_at: datetime | None = None
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class ChatAdapter(ABC):
    """Abstract base class for platform chat adapters."""

    platform: Platform

    @abstractmethod
    async def listen(
        self,
        config: dict[str, Any],
        stop_event: asyncio.Event,
    ) -> AsyncIterator[NormalizedChatEvent]:
        """Yield normalized chat events until stop_event is set."""
        if False:  # pragma: no cover
            yield
