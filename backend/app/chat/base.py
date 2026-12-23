from __future__ import annotations

import asyncio
import re
import unicodedata
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator, Iterable
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.games.sdk import Platform

AdapterState = Literal["stopped", "connecting", "connected", "reconnecting", "error"]

_HTML_TAG_RE = re.compile(r"<[^>]*>")
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")
_LEET_TRANS = str.maketrans(
    {
        "0": "o",
        "1": "i",
        "3": "e",
        "4": "a",
        "5": "s",
        "7": "t",
        "@": "a",
        "$": "s",
    }
)

# Minimal baseline FR/EN moderation list (extended via CHAT_FORBIDDEN_WORDS env var).
DEFAULT_FORBIDDEN_WORDS: tuple[str, ...] = (
    "connard",
    "connasse",
    "encule",
    "salope",
    "putain",
    "fdp",
    "ntm",
    "nique",
    "merde",
    "batard",
    "pd",
    "fuck",
    "shit",
    "bitch",
    "asshole",
    "cunt",
    "nigger",
    "nigga",
    "faggot",
    "retard",
)


def parse_forbidden_words(raw: str | None) -> tuple[str, ...]:
    """Parse a comma-separated forbidden words string into normalized unique terms."""
    if not raw:
        return ()
    seen: set[str] = set()
    result: list[str] = []
    for part in raw.split(","):
        norm = _normalize_for_filter(part).strip()
        if norm and norm not in seen:
            seen.add(norm)
            result.append(norm)
    return tuple(result)


def _normalize_for_filter(text: str) -> str:
    """Fold accents, lowercase, and apply light leetspeak normalization."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.lower().translate(_LEET_TRANS)


def compile_forbidden_pattern(words: Iterable[str]) -> re.Pattern[str] | None:
    """Compile a word-boundary regex for forbidden terms."""
    cleaned = [re.escape(_normalize_for_filter(w).strip()) for w in words if w and w.strip()]
    if not cleaned:
        return None
    # Deduplicate while preserving order
    unique = list(dict.fromkeys(cleaned))
    return re.compile(r"\b(?:" + "|".join(unique) + r")\b", re.IGNORECASE)


def contains_forbidden_word(
    text: str, pattern: re.Pattern[str] | None
) -> bool:
    """Return True if text matches the compiled forbidden-word pattern."""
    if pattern is None or not text:
        return False
    return pattern.search(_normalize_for_filter(text)) is not None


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

    async def send_message(
        self,
        text: str,
        config: dict[str, Any],
    ) -> tuple[bool, str | None]:
        """Send an operator message to the platform live chat.

        Returns (sent, detail_or_error). Adapters that do not support outbound
        messages leave the default implementation returning unsupported.
        """
        return False, "unsupported"
