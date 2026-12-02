import asyncio
import logging
from typing import Any, AsyncIterator

from TikTokLive import TikTokLiveClient
from TikTokLive.client.errors import UserOfflineError, UserNotFoundError
from TikTokLive.events import (
    CommentEvent,
    GiftEvent,
    SubNotifyEvent,
    EmoteChatEvent,
)

from app.models import PlatformType, StreamCreateRequest, UnifiedChatMessage
from app.providers.base import BaseChatProvider
from app.providers.tiktok_mapper import (
    normalize_tiktok_comment,
    normalize_tiktok_gift,
    normalize_tiktok_subscription,
    normalize_tiktok_emote,
)

logger = logging.getLogger(__name__)


class TikTokChatProvider(BaseChatProvider):
    platform: PlatformType = PlatformType.TIKTOK

    async def resolve_stream(self, request: StreamCreateRequest) -> dict[str, Any]:
        raw_unique_id = request.channel or request.video_id
        if not raw_unique_id:
            raise ValueError("Must provide TikTok unique_id / username (e.g. @username or username).")

        # TikTokLiveClient expects clean unique_id without leading '@'
        unique_id = TikTokLiveClient.parse_unique_id(raw_unique_id.strip())

        # Preliminary check if room_id can be obtained or validated
        client = TikTokLiveClient(unique_id=unique_id)
        room_id = None
        try:
            room_id = await client.web.fetch_room_id_from_html(unique_id)
        except Exception:
            try:
                room_id = await client.web.fetch_room_id_from_api(unique_id)
            except Exception as e:
                logger.warning(f"Failed to pre-fetch TikTok room_id for {unique_id}: {e}")

        return {
            "channel_identifier": f"@{unique_id}",
            "unique_id": unique_id,
            "live_chat_id": str(room_id) if room_id else None,
        }

    async def listen(
        self,
        stream_id: str,
        resolved_meta: dict[str, Any],
        stop_event: asyncio.Event,
    ) -> AsyncIterator[UnifiedChatMessage]:
        unique_id = resolved_meta["unique_id"]
        channel_identifier = resolved_meta.get("channel_identifier", f"@{unique_id}")
        room_id_str = resolved_meta.get("live_chat_id")
        room_id_int = int(room_id_str) if room_id_str and room_id_str.isdigit() else None

        client = TikTokLiveClient(unique_id=unique_id)
        msg_queue: asyncio.Queue[UnifiedChatMessage | None] = asyncio.Queue()

        # Register event handlers
        @client.on(CommentEvent)
        async def on_comment(event: CommentEvent):
            unified = normalize_tiktok_comment(event, stream_id, channel_identifier)
            await msg_queue.put(unified)

        @client.on(GiftEvent)
        async def on_gift(event: GiftEvent):
            unified = normalize_tiktok_gift(event, stream_id, channel_identifier)
            await msg_queue.put(unified)

        @client.on(SubNotifyEvent)
        async def on_sub(event: SubNotifyEvent):
            unified = normalize_tiktok_subscription(event, stream_id, channel_identifier)
            await msg_queue.put(unified)

        @client.on(EmoteChatEvent)
        async def on_emote(event: EmoteChatEvent):
            unified = normalize_tiktok_emote(event, stream_id, channel_identifier)
            await msg_queue.put(unified)

        # Start TikTok client using start() to avoid client.connect() blocking _clean_tasks() bug in uvloop
        heartbeat_task: asyncio.Task | None = None
        try:
            heartbeat_task = await client.start(
                room_id=room_id_int,
                fetch_live_check=True,
                fetch_gift_info=True,
            )
        except UserOfflineError:
            logger.warning(f"TikTok user @{unique_id} is currently offline.")
            raise ValueError(f"TikTok user @{unique_id} is currently offline.")
        except UserNotFoundError:
            logger.warning(f"TikTok user @{unique_id} not found.")
            raise ValueError(f"TikTok user @{unique_id} not found.")
        except Exception as e:
            logger.error(f"Error starting TikTokLive client for @{unique_id}: {e}", exc_info=True)
            raise

        try:
            get_task: asyncio.Task | None = None
            stop_task: asyncio.Task | None = None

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
            # Graceful async disconnection
            if client.connected:
                try:
                    await client.disconnect()
                except Exception as e:
                    logger.debug(f"Exception during TikTok client.disconnect: {e}")

            if heartbeat_task and not heartbeat_task.done():
                heartbeat_task.cancel()
                try:
                    await heartbeat_task
                except (asyncio.CancelledError, Exception):
                    pass
