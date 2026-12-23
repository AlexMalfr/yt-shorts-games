from __future__ import annotations

import asyncio
from collections import OrderedDict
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
from app.config import settings
from app.games.sdk import Platform

logger = logging.getLogger(__name__)

YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3"
DEFAULT_GRPC_TARGET = "youtube.googleapis.com:443"


class YouTubeChatAdapter(ChatAdapter):
    """YouTube Live Chat adapter using Data API v3 + gRPC StreamList with lazy imports."""

    platform: Platform = "youtube"

    def __init__(self, grpc_target: str = DEFAULT_GRPC_TARGET) -> None:
        self._default_grpc_target = grpc_target
        self._active_live_chat_id: str | None = None

    async def listen(
        self,
        config: dict[str, Any],
        stop_event: asyncio.Event,
    ) -> AsyncIterator[NormalizedChatEvent]:
        try:
            import grpc  # type: ignore[import-not-found]
            import httpx
        except ImportError as exc:
            raise RuntimeError(
                f"Missing optional dependency for YouTubeChatAdapter: {exc}"
            ) from exc

        api_key = config.get("api_key") or (
            settings.youtube_api_key.get_secret_value()
            if settings.youtube_api_key is not None
            else None
        )
        if not api_key:
            raise ValueError("YOUTUBE_API_KEY is required for YouTubeChatAdapter.")

        live_chat_id = config.get("live_chat_id")
        if not live_chat_id:
            live_chat_id = await self._resolve_live_chat_id(
                httpx=httpx,
                api_key=api_key,
                video_id=config.get("video_id"),
                channel=config.get("channel") or config.get("handle"),
            )
        self._active_live_chat_id = str(live_chat_id)

        try:
            from app.chat.youtube_proto import (  # type: ignore[import-not-found]
                stream_list_pb2,
                stream_list_pb2_grpc,
            )
        except ImportError as exc:
            raise RuntimeError(
                "YouTube gRPC proto stubs are not installed in app.chat.youtube_proto."
            ) from exc

        grpc_target = str(config.get("grpc_target") or self._default_grpc_target)
        creds = grpc.ssl_channel_credentials()
        metadata = (("x-goog-api-key", api_key),)
        next_page_token: str | None = None
        seen_ids: OrderedDict[str, None] = OrderedDict()

        async with grpc.aio.secure_channel(grpc_target, creds) as channel:
            stub = stream_list_pb2_grpc.V3DataLiveChatMessageServiceStub(channel)
            while not stop_event.is_set():
                request = stream_list_pb2.LiveChatMessageListRequest(
                    part=["id", "snippet", "authorDetails"],
                    live_chat_id=live_chat_id,
                    max_results=50,
                    page_token=next_page_token,
                )
                call = stub.StreamList(request, metadata=metadata)
                async for response in call:
                    if stop_event.is_set():
                        break
                    for item in response.items:
                        msg_id = item.id or ""
                        if msg_id and msg_id in seen_ids:
                            continue
                        if msg_id:
                            seen_ids[msg_id] = None
                            if len(seen_ids) > 5000:
                                seen_ids.popitem(last=False)

                        snippet = item.snippet
                        author = item.author_details
                        text = ""
                        if snippet.HasField("text_message_details"):
                            text = snippet.text_message_details.message_text or ""
                        elif snippet.HasField("super_chat_details"):
                            text = snippet.super_chat_details.user_comment or ""
                        if not text and snippet.display_message:
                            text = snippet.display_message

                        yield NormalizedChatEvent(
                            event_id=msg_id or f"yt-{snippet.published_at}-{author.channel_id}",
                            platform="youtube",
                            platform_user_id=author.channel_id
                            or snippet.author_channel_id
                            or "unknown",
                            username=sanitize_username(author.display_name or "Anonymous"),
                            avatar_url=author.profile_image_url or None,
                            text=sanitize_text(text),
                            timestamp=_parse_iso_datetime(snippet.published_at),
                        )

                    if response.next_page_token:
                        next_page_token = response.next_page_token

                if stop_event.is_set():
                    break
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=0.5)
                    break
                except asyncio.TimeoutError:
                    continue

    async def _resolve_live_chat_id(
        self,
        *,
        httpx: Any,
        api_key: str,
        video_id: str | None,
        channel: str | None,
    ) -> str:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resolved_video_id = video_id
            if not resolved_video_id:
                if not channel:
                    raise ValueError(
                        "YouTube adapter requires 'live_chat_id', 'video_id', or 'channel'."
                    )
                channel_id = channel
                if channel.startswith("@") or not channel.startswith("UC"):
                    handle = channel.lstrip("@")
                    resp = await client.get(
                        f"{YOUTUBE_API_BASE}/channels",
                        params={"part": "id", "forHandle": handle, "key": api_key},
                    )
                    if resp.status_code != 200:
                        raise ValueError(f"YouTube channels.list failed: {resp.text}")
                    items = resp.json().get("items", [])
                    if not items:
                        raise ValueError(f"YouTube channel @{handle} not found.")
                    channel_id = items[0]["id"]

                search_resp = await client.get(
                    f"{YOUTUBE_API_BASE}/search",
                    params={
                        "part": "id",
                        "channelId": channel_id,
                        "eventType": "live",
                        "type": "video",
                        "key": api_key,
                    },
                )
                if search_resp.status_code != 200:
                    raise ValueError(f"YouTube search.list failed: {search_resp.text}")
                items = search_resp.json().get("items", [])
                if not items:
                    raise ValueError(f"No active live broadcast found for {channel}.")
                resolved_video_id = items[0]["id"]["videoId"]

            v_resp = await client.get(
                f"{YOUTUBE_API_BASE}/videos",
                params={
                    "part": "liveStreamingDetails",
                    "id": resolved_video_id,
                    "key": api_key,
                },
            )
            if v_resp.status_code != 200:
                raise ValueError(f"YouTube videos.list failed: {v_resp.text}")
            v_items = v_resp.json().get("items", [])
            if not v_items:
                raise ValueError(f"YouTube video {resolved_video_id} not found.")
            active_chat_id = v_items[0].get("liveStreamingDetails", {}).get("activeLiveChatId")
            if not active_chat_id:
                raise ValueError(f"Video {resolved_video_id} has no active live chat.")
            return str(active_chat_id)

    async def send_message(
        self,
        text: str,
        config: dict[str, Any],
    ) -> tuple[bool, str | None]:
        """Post a text message to the active YouTube Live Chat via Data API v3."""
        access_token = config.get("oauth_access_token") or (
            settings.youtube_oauth_access_token.get_secret_value()
            if settings.youtube_oauth_access_token is not None
            else None
        )
        if not access_token:
            return (
                False,
                "YOUTUBE_OAUTH_ACCESS_TOKEN requis pour envoyer des messages dans le chat YouTube.",
            )

        live_chat_id = config.get("live_chat_id") or self._active_live_chat_id
        if not live_chat_id:
            return False, "Aucun live_chat_id YouTube actif."

        try:
            import httpx
        except ImportError as exc:
            return False, f"Dépendance manquante pour YouTube send_message: {exc}"

        payload = {
            "snippet": {
                "liveChatId": str(live_chat_id),
                "type": "textMessageEvent",
                "textMessageDetails": {
                    "messageText": sanitize_text(text, max_len=200),
                },
            }
        }
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                f"{YOUTUBE_API_BASE}/liveChat/messages",
                params={"part": "snippet"},
                headers={"Authorization": f"Bearer {access_token}"},
                json=payload,
            )
        if resp.status_code in (200, 201):
            return True, "Message envoyé sur YouTube Live."
        return False, f"YouTube liveChatMessages.insert ({resp.status_code}): {resp.text[:200]}"


def _parse_iso_datetime(dt_str: str | None) -> datetime:
    if not dt_str:
        return datetime.now(timezone.utc)
    try:
        return datetime.fromisoformat(dt_str.replace("Z", "+00:00"))
    except Exception:
        return datetime.now(timezone.utc)
