import asyncio
from collections import OrderedDict
from datetime import datetime, timezone
import logging
from typing import Any, AsyncIterator
import grpc
import httpx

from app.config import settings
from app.models import PlatformType, StreamCreateRequest, UnifiedChatMessage
from app.providers.base import BaseChatProvider
from app.providers.youtube_mapper import normalize_youtube_message
from app.providers.youtube_proto import stream_list_pb2, stream_list_pb2_grpc

logger = logging.getLogger(__name__)

YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3"


class YouTubeChatProvider(BaseChatProvider):
    platform: PlatformType = PlatformType.YOUTUBE

    def __init__(self, api_key: str | None = None, grpc_target: str | None = None):
        self.api_key = api_key or settings.youtube_api_key
        self.grpc_target = grpc_target or settings.youtube_grpc_target

    async def resolve_stream(self, request: StreamCreateRequest) -> dict[str, Any]:
        """Resolves channel handle, channel ID, video ID, or direct live_chat_id into activeLiveChatId."""
        if not self.api_key and not request.live_chat_id:
            raise ValueError(
                "YOUTUBE_API_KEY environment variable is required to resolve YouTube channels or videos."
            )

        # 1. Direct live_chat_id supplied
        if request.live_chat_id:
            return {
                "channel_identifier": request.channel or "youtube-stream",
                "live_chat_id": request.live_chat_id,
                "video_id": request.video_id,
            }

        async with httpx.AsyncClient(timeout=10.0) as client:
            video_id = request.video_id

            # 2. If video_id not supplied, resolve from channel
            if not video_id:
                channel = request.channel
                if not channel:
                    raise ValueError(
                        "Must provide channel (e.g. @handle or UC...), video_id, or live_chat_id."
                    )

                channel_id = channel
                # If channel is a handle (starts with '@') or not a UC... ID, resolve via channels.list
                if channel.startswith("@") or not channel.startswith("UC"):
                    handle = channel.lstrip("@")
                    url = f"{YOUTUBE_API_BASE}/channels?part=id,snippet&forHandle={handle}&key={self.api_key}"
                    resp = await client.get(url)
                    if resp.status_code != 200:
                        raise ValueError(f"YouTube channels.list failed: {resp.text}")
                    data = resp.json()
                    items = data.get("items", [])
                    if not items:
                        raise ValueError(f"YouTube channel handle @{handle} not found.")
                    channel_id = items[0]["id"]

                # Now search for active live broadcast on this channel (costs 100 quota units)
                search_url = (
                    f"{YOUTUBE_API_BASE}/search?part=id&channelId={channel_id}"
                    f"&eventType=live&type=video&key={self.api_key}"
                )
                search_resp = await client.get(search_url)
                if search_resp.status_code != 200:
                    raise ValueError(f"YouTube search.list failed: {search_resp.text}")
                search_data = search_resp.json()
                items = search_data.get("items", [])
                if not items:
                    raise ValueError(f"No active live broadcast found for channel {channel}.")
                video_id = items[0]["id"]["videoId"]

            # 3. Resolve activeLiveChatId from video_id via videos.list (costs 1 quota unit)
            video_url = (
                f"{YOUTUBE_API_BASE}/videos?part=liveStreamingDetails,snippet&id={video_id}&key={self.api_key}"
            )
            v_resp = await client.get(video_url)
            if v_resp.status_code != 200:
                raise ValueError(f"YouTube videos.list failed: {v_resp.text}")
            v_data = v_resp.json()
            v_items = v_data.get("items", [])
            if not v_items:
                raise ValueError(f"YouTube video {video_id} not found.")

            video_item = v_items[0]
            streaming_details = video_item.get("liveStreamingDetails", {})
            active_chat_id = streaming_details.get("activeLiveChatId")
            if not active_chat_id:
                raise ValueError(
                    f"Video {video_id} has no active live chat (broadcast may not be live or chat is disabled)."
                )

            channel_title = video_item.get("snippet", {}).get("channelTitle", request.channel or video_id)
            return {
                "channel_identifier": channel_title,
                "video_id": video_id,
                "live_chat_id": active_chat_id,
            }

    async def listen(
        self,
        stream_id: str,
        resolved_meta: dict[str, Any],
        stop_event: asyncio.Event,
    ) -> AsyncIterator[UnifiedChatMessage]:
        live_chat_id = resolved_meta["live_chat_id"]
        channel_identifier = resolved_meta.get("channel_identifier", "youtube")
        api_key = self.api_key

        if not api_key:
            raise ValueError("YOUTUBE_API_KEY is required to establish gRPC streamList connection.")

        creds = grpc.ssl_channel_credentials()
        metadata = (("x-goog-api-key", api_key),)
        next_page_token: str | None = None

        # LRU deduplication cache for message IDs (up to 5000 IDs)
        seen_message_ids: OrderedDict[str, bool] = OrderedDict()

        logger.info(f"Opening YouTube gRPC stream connection to {self.grpc_target} for chat {live_chat_id}")

        async with grpc.aio.secure_channel(self.grpc_target, creds) as channel:
            stub = stream_list_pb2_grpc.V3DataLiveChatMessageServiceStub(channel)

            while not stop_event.is_set():
                request = stream_list_pb2.LiveChatMessageListRequest(
                    part=["id", "snippet", "authorDetails"],
                    live_chat_id=live_chat_id,
                    max_results=50,
                    page_token=next_page_token,
                )

                try:
                    call = stub.StreamList(request, metadata=metadata)

                    # Iterate over streamed responses as they arrive
                    async for response in call:
                        if stop_event.is_set():
                            break

                        # Process chat items in response
                        for item in response.items:
                            msg_id = item.id
                            if msg_id and msg_id in seen_message_ids:
                                continue
                            if msg_id:
                                seen_message_ids[msg_id] = True
                                if len(seen_message_ids) > 5000:
                                    seen_message_ids.popitem(last=False)

                            unified_msg = normalize_youtube_message(
                                item=item,
                                stream_id=stream_id,
                                channel_identifier=channel_identifier,
                            )
                            yield unified_msg

                        if response.next_page_token:
                            next_page_token = response.next_page_token

                    # If stream finishes normally (Google cycles streaming RPCs periodically),
                    # loop around and re-open using next_page_token
                    if stop_event.is_set():
                        break

                    # Short pause before restarting stream cycle if completed
                    await asyncio.sleep(0.5)

                except grpc.aio.AioRpcError as rpc_error:
                    if stop_event.is_set():
                        break
                    code = rpc_error.code()
                    details = rpc_error.details()
                    logger.warning(f"YouTube gRPC stream error ({code}): {details}. Retrying in 2s...")
                    # Respect cancellation
                    try:
                        await asyncio.wait_for(stop_event.wait(), timeout=2.0)
                        break
                    except asyncio.TimeoutError:
                        continue
                except Exception as ex:
                    if stop_event.is_set():
                        break
                    logger.error(f"Unexpected error in YouTube stream: {ex}", exc_info=True)
                    try:
                        await asyncio.wait_for(stop_event.wait(), timeout=3.0)
                        break
                    except asyncio.TimeoutError:
                        continue
