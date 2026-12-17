from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from datetime import datetime, timezone
import logging
from typing import Any

from app.chat.base import (
    ChatAdapter,
    NormalizedChatEvent,
    sanitize_text,
    sanitize_username,
)
from app.games.sdk import Platform

logger = logging.getLogger(__name__)


class TikTokChatAdapter(ChatAdapter):
    """Best-effort TikTok Live chat adapter using lazy TikTokLive imports."""

    platform: Platform = "tiktok"

    async def listen(
        self,
        config: dict[str, Any],
        stop_event: asyncio.Event,
    ) -> AsyncIterator[NormalizedChatEvent]:
        try:
            from TikTokLive import TikTokLiveClient  # type: ignore[import-not-found]
            from TikTokLive.events import CommentEvent  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                f"Missing optional dependency for TikTokChatAdapter: {exc}"
            ) from exc

        raw_unique_id = config.get("unique_id") or config.get("channel")
        if not raw_unique_id:
            raise ValueError("TikTokChatAdapter requires 'unique_id' or 'channel'.")

        unique_id = TikTokLiveClient.parse_unique_id(str(raw_unique_id).strip())
        client = TikTokLiveClient(unique_id=unique_id)
        msg_queue: asyncio.Queue[NormalizedChatEvent | None] = asyncio.Queue()

        @client.on(CommentEvent)
        async def on_comment(event: Any) -> None:
            user = getattr(event, "user", None)
            user_id = str(getattr(user, "id", "unknown")) if user else "unknown"
            display_name = (
                getattr(user, "nickname", None)
                or getattr(user, "unique_id", None)
                or getattr(user, "username", None)
                or "Anonymous"
            )
            avatar_url = _extract_avatar(user)
            msg_id = f"tt-{getattr(getattr(event, 'common', None), 'msg_id', id(event))}"
            comment_text = getattr(event, "comment", None) or getattr(event, "content", "") or ""
            await msg_queue.put(
                NormalizedChatEvent(
                    event_id=msg_id,
                    platform="tiktok",
                    platform_user_id=user_id,
                    username=sanitize_username(str(display_name)),
                    avatar_url=avatar_url,
                    text=sanitize_text(str(comment_text)),
                    timestamp=datetime.now(timezone.utc),
                )
            )

        heartbeat_task = await client.start(fetch_live_check=True, fetch_gift_info=False)
        get_task: asyncio.Task[NormalizedChatEvent | None] | None = None
        stop_task: asyncio.Task[bool] | None = None

        try:
            while not stop_event.is_set():
                if get_task is None or get_task.done():
                    get_task = asyncio.create_task(msg_queue.get())
                if stop_task is None or stop_task.done():
                    stop_task = asyncio.create_task(stop_event.wait())

                done, _ = await asyncio.wait(
                    [get_task, stop_task, heartbeat_task],
                    return_when=asyncio.FIRST_COMPLETED,
                )

                if stop_event.is_set():
                    break
                if heartbeat_task in done:
                    exc = heartbeat_task.exception()
                    if exc:
                        raise exc
                    break
                if get_task in done:
                    item = get_task.result()
                    get_task = None
                    if item is None:
                        break
                    yield item
        finally:
            if get_task and not get_task.done():
                get_task.cancel()
            if stop_task and not stop_task.done():
                stop_task.cancel()
            if getattr(client, "connected", False):
                try:
                    await client.disconnect()
                except Exception as exc:
                    logger.debug("TikTok disconnect error: %s", exc)
            if heartbeat_task and not heartbeat_task.done():
                heartbeat_task.cancel()
                try:
                    await heartbeat_task
                except (asyncio.CancelledError, Exception):
                    pass


def _extract_avatar(user: Any) -> str | None:
    if not user:
        return None
    for attr in ("avatar_thumb", "avatar_medium", "avatar_large"):
        img = getattr(user, attr, None)
        url_list = getattr(img, "url_list", None) if img else None
        if url_list:
            return str(url_list[0])
    return None
