import asyncio
from collections import deque
from datetime import datetime, timezone
import json
import logging
from typing import Any
import uuid

from fastapi import WebSocket
from starlette.websockets import WebSocketState

from app.config import settings
from app.models import (
    PlatformType,
    StreamCreateRequest,
    StreamInfo,
    StreamStatus,
    UnifiedChatMessage,
    WebSocketEvent,
)
from app.providers.base import BaseChatProvider
from app.providers.mock import MockChatProvider
from app.providers.tiktok import TikTokChatProvider
from app.providers.youtube import YouTubeChatProvider

logger = logging.getLogger(__name__)


class ManagedStream:
    def __init__(self, stream_id: str, info: StreamInfo, buffer_size: int = 100):
        self.stream_id = stream_id
        self.info = info
        self.buffer: deque[UnifiedChatMessage] = deque(maxlen=buffer_size)
        self.stop_event: asyncio.Event = asyncio.Event()
        self.task: asyncio.Task | None = None


class StreamManager:
    def __init__(self, buffer_size: int | None = None):
        self.buffer_size = buffer_size or settings.ring_buffer_size
        self.active_streams: dict[str, ManagedStream] = {}
        # Map websocket -> set of subscribed stream_ids ("*" means all)
        self.subscribers: dict[WebSocket, set[str]] = {}
        self._providers: dict[PlatformType, BaseChatProvider] = {
            PlatformType.MOCK: MockChatProvider(),
            PlatformType.YOUTUBE: YouTubeChatProvider(),
            PlatformType.TIKTOK: TikTokChatProvider(),
        }

    def register_provider(self, platform: PlatformType, provider: BaseChatProvider) -> None:
        self._providers[platform] = provider

    def list_streams(self) -> list[StreamInfo]:
        return [stream.info for stream in self.active_streams.values()]

    def get_stream(self, stream_id: str) -> ManagedStream | None:
        return self.active_streams.get(stream_id)

    def get_messages(self, stream_id: str, limit: int = 100) -> list[UnifiedChatMessage]:
        stream = self.active_streams.get(stream_id)
        if not stream:
            return []
        items = list(stream.buffer)
        return items[-limit:]

    async def start_stream(self, request: StreamCreateRequest) -> StreamInfo:
        provider = self._providers.get(request.platform)
        if not provider:
            raise ValueError(f"Unsupported platform: {request.platform}")

        stream_id = f"{request.platform.value}-{uuid.uuid4().hex[:8]}"

        # Initialize info record
        info = StreamInfo(
            stream_id=stream_id,
            platform=request.platform,
            channel_identifier=request.channel or request.video_id or "resolving...",
            video_id=request.video_id,
            live_chat_id=request.live_chat_id,
            status=StreamStatus.CONNECTING,
            started_at=datetime.now(timezone.utc),
            message_count=0,
        )

        managed = ManagedStream(stream_id, info, buffer_size=self.buffer_size)
        self.active_streams[stream_id] = managed

        # Launch ingestion task in background
        task = asyncio.create_task(self._run_stream_ingestion(managed, provider, request))
        managed.task = task

        # Notify active WebSockets of new stream status
        await self.broadcast_event(
            WebSocketEvent(event="stream_status", stream_id=stream_id, data=info.model_dump(mode="json"))
        )
        return info

    async def _run_stream_ingestion(
        self,
        managed: ManagedStream,
        provider: BaseChatProvider,
        request: StreamCreateRequest,
    ) -> None:
        stream_id = managed.stream_id
        try:
            # 1. Resolve stream parameters
            resolved_meta = await provider.resolve_stream(request)
            managed.info.channel_identifier = resolved_meta.get("channel_identifier", managed.info.channel_identifier)
            managed.info.video_id = resolved_meta.get("video_id", managed.info.video_id)
            managed.info.live_chat_id = resolved_meta.get("live_chat_id", managed.info.live_chat_id)
            managed.info.status = StreamStatus.LIVE

            await self.broadcast_event(
                WebSocketEvent(
                    event="stream_status",
                    stream_id=stream_id,
                    data=managed.info.model_dump(mode="json"),
                )
            )

            # 2. Ingest stream messages
            async for message in provider.listen(stream_id, resolved_meta, managed.stop_event):
                if managed.stop_event.is_set():
                    break

                managed.buffer.append(message)
                managed.info.message_count += 1

                # Broadcast to subscribed WebSocket clients
                msg_dict = message.model_dump(mode="json")
                event = WebSocketEvent(event="message", stream_id=stream_id, data=msg_dict)
                await self.broadcast_event(event, target_stream_id=stream_id)

            managed.info.status = StreamStatus.ENDED

        except asyncio.CancelledError:
            managed.info.status = StreamStatus.ENDED
        except Exception as ex:
            logger.error(f"Error in stream ingestion task {stream_id}: {ex}", exc_info=True)
            managed.info.status = StreamStatus.ERROR
            managed.info.error_message = str(ex)
        finally:
            await self.broadcast_event(
                WebSocketEvent(
                    event="stream_status",
                    stream_id=stream_id,
                    data=managed.info.model_dump(mode="json"),
                )
            )

    async def stop_stream(self, stream_id: str) -> bool:
        managed = self.active_streams.get(stream_id)
        if not managed:
            return False

        managed.stop_event.set()
        if managed.task and not managed.task.done():
            managed.task.cancel()
            try:
                await managed.task
            except asyncio.CancelledError:
                pass

        managed.info.status = StreamStatus.ENDED
        await self.broadcast_event(
            WebSocketEvent(
                event="stream_status",
                stream_id=stream_id,
                data=managed.info.model_dump(mode="json"),
            )
        )
        return True

    async def stop_all(self) -> None:
        tasks = [self.stop_stream(sid) for sid in list(self.active_streams.keys())]
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    # WebSocket Management
    def add_subscriber(self, ws: WebSocket, stream_ids: set[str] | None = None) -> None:
        self.subscribers[ws] = stream_ids if stream_ids is not None else {"*"}

    def remove_subscriber(self, ws: WebSocket) -> None:
        self.subscribers.pop(ws, None)

    def update_subscriptions(self, ws: WebSocket, stream_ids: set[str]) -> None:
        if ws in self.subscribers:
            self.subscribers[ws] = stream_ids

    async def broadcast_event(self, event: WebSocketEvent, target_stream_id: str | None = None) -> None:
        payload = event.model_dump_json()
        disconnected: list[WebSocket] = []

        for ws, sub_streams in list(self.subscribers.items()):
            if ws.client_state != WebSocketState.CONNECTED:
                disconnected.append(ws)
                continue

            # Check if client subscribed to this stream
            if target_stream_id is None or "*" in sub_streams or target_stream_id in sub_streams:
                try:
                    await ws.send_text(payload)
                except Exception:
                    disconnected.append(ws)

        for ws in disconnected:
            self.remove_subscriber(ws)


# Global singleton manager
stream_manager = StreamManager()
