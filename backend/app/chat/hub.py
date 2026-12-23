from __future__ import annotations

import asyncio
import logging
import time
from collections import OrderedDict
from collections.abc import Callable, Iterable
from datetime import datetime, timezone
from typing import Any

from app.chat.base import (
    DEFAULT_FORBIDDEN_WORDS,
    AdapterRuntimeStatus,
    ChatAdapter,
    NormalizedChatEvent,
    compile_forbidden_pattern,
    contains_forbidden_word,
    sanitize_text,
    sanitize_username,
)
from app.games.sdk import Platform

logger = logging.getLogger(__name__)

_SECRET_CONFIG_KEYS = {"api_key", "token", "secret", "password"}


def _redact_config(config: dict[str, Any]) -> dict[str, Any]:
    return {
        k: ("***" if k.lower() in _SECRET_CONFIG_KEYS and v else v)
        for k, v in config.items()
    }


class ChatIngestionHub:
    """Central multi-platform chat ingestion, deduplication, rate-limit, and supervision hub."""

    DEFAULT_BACKOFF_SCHEDULE: tuple[float, ...] = (1.0, 2.0, 5.0, 30.0)

    def __init__(
        self,
        rate_limit_sec: float = 1.0,
        dedup_max: int = 2000,
        *,
        forbidden_words: Iterable[str] | None = None,
        clock: Callable[[], float] | None = None,
        backoff_schedule: tuple[float, ...] | None = None,
    ) -> None:
        self.queue: asyncio.Queue[NormalizedChatEvent] = asyncio.Queue()
        self._rate_limit_sec = max(0.0, float(rate_limit_sec))
        self._dedup_max = max(1, int(dedup_max))
        self._clock = clock or time.monotonic
        self._backoff_schedule = backoff_schedule or self.DEFAULT_BACKOFF_SCHEDULE
        effective_words = (
            DEFAULT_FORBIDDEN_WORDS if forbidden_words is None else forbidden_words
        )
        self._forbidden_pattern = compile_forbidden_pattern(effective_words)

        self._dedup_cache: OrderedDict[str, None] = OrderedDict()
        self._last_seen: dict[tuple[Platform, str], float] = {}
        self._muted_until: dict[tuple[str, str], datetime] = {}
        self._banned: set[tuple[Platform, str]] = set()

        self._adapters: dict[Platform, ChatAdapter] = {}
        self._adapter_configs: dict[Platform, dict[str, Any]] = {}
        self._statuses: dict[Platform, AdapterRuntimeStatus] = {}
        self._tasks: dict[Platform, asyncio.Task[None]] = {}
        self._stop_events: dict[Platform, asyncio.Event] = {}

    def remaining_ms(self, platform: Platform, user_id: str) -> int:
        """Remaining platform rate limit for the viewer's own controls."""
        last = self._last_seen.get((platform, user_id))
        if last is None:
            return 0
        return max(0, round(1000 * (last + self._rate_limit_sec - self._clock())))

    def ingest(
        self, event: NormalizedChatEvent, *, enqueue: bool = True
    ) -> tuple[bool, str | None]:
        """Sanitize, filter, deduplicate, rate-limit, and optionally enqueue a chat event."""
        clean_username = sanitize_username(event.username, max_len=24)
        clean_text = sanitize_text(event.text, max_len=200)
        if not clean_text:
            return False, "empty"

        user_key = (event.platform, event.platform_user_id)
        restriction = self.restriction(*user_key)
        if restriction:
            return False, restriction

        if contains_forbidden_word(clean_text, self._forbidden_pattern):
            return False, "forbidden_content"

        if contains_forbidden_word(clean_username, self._forbidden_pattern):
            clean_username = "Player"

        if event.event_id in self._dedup_cache:
            return False, "duplicate"

        now = self._clock()
        if self._rate_limit_sec > 0.0:
            last = self._last_seen.get(user_key)
            if last is not None and (now - last) < self._rate_limit_sec:
                return False, "rate_limited"
            self._last_seen[user_key] = now

        self._dedup_cache[event.event_id] = None
        if len(self._dedup_cache) > self._dedup_max:
            self._dedup_cache.popitem(last=False)

        sanitized_event = event.model_copy(
            update={"username": clean_username, "text": clean_text}
        )
        if enqueue:
            self.queue.put_nowait(sanitized_event)
        return True, None

    def restriction(self, platform: str, uid: str) -> str | None:
        key = (platform, uid)
        if key in self._banned:
            return "banned"
        until = self._muted_until.get(key)
        if until is not None:
            if until > datetime.now(timezone.utc):
                return "muted"
            self._muted_until.pop(key, None)
        return None

    def set_mute(self, platform: str, uid: str, until: datetime | None) -> None:
        if until is None:
            self._muted_until.pop((platform, uid), None)
        else:
            self._muted_until[(platform, uid)] = until

    @property
    def banned_users(self) -> frozenset[tuple[Platform, str]]:
        return frozenset(self._banned)

    def set_banned(self, platform: Platform, platform_user_id: str, banned: bool) -> None:
        """Ban or unban a platform user."""
        key = (platform, platform_user_id)
        if banned:
            self._banned.add(key)
        else:
            self._banned.discard(key)

    def load_bans(self, pairs: Iterable[tuple[Platform, str]]) -> None:
        """Replace the active banlist with the given (platform, platform_user_id) pairs."""
        self._banned = {(platform, uid) for platform, uid in pairs}

    def register_adapter(self, platform: Platform, adapter: ChatAdapter) -> None:
        """Register a ChatAdapter for a platform."""
        self._adapters[platform] = adapter
        if platform not in self._statuses:
            self._statuses[platform] = AdapterRuntimeStatus(
                platform=platform, state="stopped"
            )

    async def configure_adapter(
        self, platform: Platform, config: dict[str, Any]
    ) -> AdapterRuntimeStatus:
        """Hot-swap or start an adapter with a new configuration."""
        adapter = self._adapters.get(platform)
        if adapter is None:
            raise KeyError(f"No adapter registered for platform '{platform}'")

        await self.stop_adapter(platform)

        stop_event = asyncio.Event()
        self._stop_events[platform] = stop_event
        self._adapter_configs[platform] = dict(config)
        self._statuses[platform] = AdapterRuntimeStatus(
            platform=platform,
            state="connecting",
            detail="Starting adapter",
            error=None,
            retry_count=0,
            config=_redact_config(config),
            updated_at=datetime.now(timezone.utc),
        )
        task = asyncio.create_task(
            self._supervise_adapter(platform, adapter, dict(config), stop_event),
            name=f"chat-adapter-{platform}",
        )
        self._tasks[platform] = task
        return self._statuses[platform].model_copy()

    async def stop_adapter(self, platform: Platform) -> AdapterRuntimeStatus:
        """Stop a running adapter without affecting other adapters or active rounds."""
        stop_event = self._stop_events.pop(platform, None)
        if stop_event is not None:
            stop_event.set()

        task = self._tasks.pop(platform, None)
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

        current = self._statuses.get(platform)
        status = AdapterRuntimeStatus(
            platform=platform,
            state="stopped",
            detail=None,
            error=current.error if current else None,
            retry_count=0,
            config=current.config if current else {},
            last_event_at=current.last_event_at if current else None,
            updated_at=datetime.now(timezone.utc),
        )
        self._statuses[platform] = status
        return status.model_copy()

    async def stop_all(self) -> None:
        """Stop all running adapters."""
        platforms = list(self._tasks.keys())
        for platform in platforms:
            await self.stop_adapter(platform)

    async def send_to_platforms(
        self,
        text: str,
        platforms: Iterable[Platform] | None = None,
    ) -> dict[str, tuple[bool, str | None]]:
        """Send an operator message to one or more registered platform chat adapters."""
        clean_text = sanitize_text(text, max_len=200)
        if not clean_text:
            return {}

        targets: list[Platform] = (
            list(platforms) if platforms is not None else list(self._adapters.keys())
        )
        results: dict[str, tuple[bool, str | None]] = {}
        for platform in targets:
            adapter = self._adapters.get(platform)
            if adapter is None:
                results[str(platform)] = (False, "not_registered")
                continue
            status = self._statuses.get(platform)
            if status is None or status.state == "stopped":
                results[str(platform)] = (False, "adapter_stopped")
                continue
            config = dict(self._adapter_configs.get(platform, {}))
            try:
                sent, detail = await adapter.send_message(clean_text, config)
            except Exception as exc:
                logger.warning("Failed to send chat message to %s: %s", platform, exc)
                sent, detail = False, str(exc)
            results[str(platform)] = (sent, detail)
        return results

    def get_statuses(self) -> dict[str, AdapterRuntimeStatus]:
        """Return a snapshot of all registered adapter statuses."""
        return {
            str(platform): status.model_copy()
            for platform, status in self._statuses.items()
        }

    async def _supervise_adapter(
        self,
        platform: Platform,
        adapter: ChatAdapter,
        config: dict[str, Any],
        stop_event: asyncio.Event,
    ) -> None:
        retry_count = 0
        while not stop_event.is_set():
            self._update_status(
                platform,
                state="connecting" if retry_count == 0 else "reconnecting",
                retry_count=retry_count,
            )
            try:
                async for event in adapter.listen(config, stop_event):
                    if stop_event.is_set():
                        break
                    retry_count = 0
                    self._update_status(
                        platform,
                        state="connected",
                        detail="Streaming events",
                        error=None,
                        retry_count=0,
                        last_event_at=datetime.now(timezone.utc),
                    )
                    self.ingest(event)

                if stop_event.is_set():
                    break
                retry_count += 1
                delay = self._backoff_delay(retry_count)
                self._update_status(
                    platform,
                    state="reconnecting",
                    detail=f"Stream ended; reconnecting in {delay:.1f}s",
                    retry_count=retry_count,
                )
            except asyncio.CancelledError:
                break
            except (ValueError, RuntimeError, ImportError) as exc:
                if stop_event.is_set():
                    break
                logger.error(
                    "Chat adapter %s failed permanently: %s",
                    platform,
                    exc,
                )
                self._update_status(
                    platform,
                    state="error",
                    detail="Permanent configuration or dependency error",
                    error=str(exc),
                    retry_count=retry_count,
                )
                break
            except Exception as exc:
                if stop_event.is_set():
                    break
                retry_count += 1
                delay = self._backoff_delay(retry_count)
                logger.warning(
                    "Chat adapter %s failed (attempt %d): %s",
                    platform,
                    retry_count,
                    exc,
                )
                self._update_status(
                    platform,
                    state="reconnecting",
                    detail=f"Retrying in {delay:.1f}s",
                    error=str(exc),
                    retry_count=retry_count,
                )

            try:
                await asyncio.wait_for(stop_event.wait(), timeout=delay)
                break
            except asyncio.TimeoutError:
                continue

        if stop_event.is_set():
            self._update_status(platform, state="stopped", detail=None, retry_count=0)

    def _backoff_delay(self, retry_count: int) -> float:
        idx = min(max(0, retry_count - 1), len(self._backoff_schedule) - 1)
        return self._backoff_schedule[idx]

    def _update_status(self, platform: Platform, **changes: Any) -> None:
        current = self._statuses.get(
            platform, AdapterRuntimeStatus(platform=platform, state="stopped")
        )
        changes["updated_at"] = datetime.now(timezone.utc)
        self._statuses[platform] = current.model_copy(update=changes)
