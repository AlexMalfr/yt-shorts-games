from __future__ import annotations

import asyncio
import random
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from app.chat.base import NormalizedChatEvent
from app.chat.hub import ChatIngestionHub
from app.games.sdk import CommandSpec


class BotSimulator:
    """Generates synthetic bot chat events for load testing and solo demo play."""

    MAX_BOTS = 200

    def __init__(
        self,
        hub: ChatIngestionHub,
        context_provider: Callable[[], Any] | None = None,
    ) -> None:
        self._hub = hub
        self._context_provider = context_provider or (lambda: {"phase": "INTERMISSION", "commands": []})

        self._enabled = False
        self._count = 0
        self._rate_per_sec = 1.0
        self._unranked = True
        self._emitted_count = 0

        self._task: asyncio.Task[None] | None = None
        self._stop_event: asyncio.Event | None = None
        self._bot_cursor = 0
        self._cmd_cursor = 0

    def configure(
        self,
        enabled: bool,
        count: int,
        rate_per_sec: float,
        unranked: bool = True,
    ) -> dict[str, Any]:
        """Configure the bot simulator and start/stop its background loop."""
        self._stop_background_task()

        self._enabled = bool(enabled)
        self._count = max(0, min(self.MAX_BOTS, int(count)))
        self._rate_per_sec = max(0.0, float(rate_per_sec))
        self._unranked = bool(unranked)

        if self._enabled and self._count > 0 and self._rate_per_sec > 0.0:
            self._stop_event = asyncio.Event()
            self._task = asyncio.create_task(
                self._run_loop(self._stop_event),
                name="bot-simulator",
            )

        return self.status()

    def inject_bots(self, count: int) -> list[NormalizedChatEvent]:
        """Immediately generate and ingest `count` (clamped 0..200) bot events."""
        clamped = max(0, min(self.MAX_BOTS, int(count)))
        pool_size = max(1, self._count, clamped)
        events: list[NormalizedChatEvent] = []
        for _ in range(clamped):
            event = self._build_next_event(pool_size=pool_size)
            accepted, _ = self._hub.ingest(event)
            if accepted:
                self._emitted_count += 1
                events.append(event)
        return events

    def status(self) -> dict[str, Any]:
        """Return current simulator configuration and runtime state."""
        return {
            "enabled": self._enabled,
            "count": self._count,
            "rate_per_sec": self._rate_per_sec,
            "unranked": self._unranked,
            "running": self._task is not None and not self._task.done(),
            "emitted_count": self._emitted_count,
        }

    def stop(self) -> None:
        """Stop the bot simulator cleanly."""
        self._enabled = False
        self._stop_background_task()

    def _stop_background_task(self) -> None:
        if self._stop_event is not None:
            self._stop_event.set()
            self._stop_event = None
        if self._task is not None and not self._task.done():
            self._task.cancel()
        self._task = None

    async def _run_loop(self, stop_event: asyncio.Event) -> None:
        interval = 1.0 / max(0.1, self._rate_per_sec)
        try:
            while not stop_event.is_set() and self._enabled:
                event = self._build_next_event()
                accepted, _ = self._hub.ingest(event)
                if accepted:
                    self._emitted_count += 1
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=interval)
                    break
                except asyncio.TimeoutError:
                    continue
        except asyncio.CancelledError:
            return

    def _build_next_event(self, *, pool_size: int | None = None) -> NormalizedChatEvent:
        effective_pool = max(1, pool_size if pool_size is not None else self._count)
        bot_idx = (self._bot_cursor % effective_pool) + 1
        self._bot_cursor += 1

        text = self._sample_text_for_phase()
        return NormalizedChatEvent(
            event_id=f"bot-{uuid4().hex}",
            platform="bot",
            platform_user_id=f"bot-{bot_idx}",
            username=f"Bot_{bot_idx}",
            avatar_url=None,
            text=text,
            timestamp=datetime.now(timezone.utc),
        )

    def _sample_text_for_phase(self) -> str:
        ctx = self._context_provider()
        if isinstance(ctx, dict):
            phase = str(ctx.get("phase", "INTERMISSION")).upper()
            commands = ctx.get("commands") or []
        else:
            phase = str(getattr(ctx, "phase", "INTERMISSION")).upper()
            commands = getattr(ctx, "commands", None) or []

        if phase == "INTERMISSION":
            return "!ready"
        if phase == "TIEBREAKER":
            return "!hype"
        if phase == "PLAYING":
            if isinstance(ctx, dict) and ctx.get("bot_choices"):
                return random.choice(ctx["bot_choices"])
            if commands:
                cmd = commands[self._cmd_cursor % len(commands)]
                self._cmd_cursor += 1
                return self._format_command_sample(cmd)
            return "!play"
        return "gg"

    @staticmethod
    def _format_command_sample(cmd: Any) -> str:
        if isinstance(cmd, CommandSpec):
            prefix = cmd.prefix
            name = cmd.name
            pattern = cmd.pattern
        elif isinstance(cmd, dict):
            prefix = str(cmd.get("prefix", "!"))
            name = str(cmd.get("name", "play"))
            pattern = cmd.get("pattern")
        else:
            prefix = str(getattr(cmd, "prefix", "!"))
            name = str(getattr(cmd, "name", "play"))
            pattern = getattr(cmd, "pattern", None)

        if pattern and "\\d" in str(pattern):
            return "42"
        return f"{prefix}{name}"
