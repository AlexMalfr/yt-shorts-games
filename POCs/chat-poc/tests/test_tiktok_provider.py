import asyncio
import pytest
from app.models import PlatformType, StreamCreateRequest
from app.providers.tiktok import TikTokChatProvider
from TikTokLive.client.web.routes.fetch_room_id_live_html import FetchRoomIdLiveHTMLRoute


@pytest.mark.asyncio
async def test_tiktok_resolve_stream(monkeypatch):
    provider = TikTokChatProvider()

    # Mock FetchRoomIdLiveHTMLRoute.__call__
    async def mock_fetch_room(self, unique_id):
        return "73819283748291"

    monkeypatch.setattr(FetchRoomIdLiveHTMLRoute, "__call__", mock_fetch_room)

    req = StreamCreateRequest(platform=PlatformType.TIKTOK, channel="tiktoklive")
    meta = await provider.resolve_stream(req)

    assert meta["channel_identifier"] == "@tiktoklive"
    assert meta["unique_id"] == "tiktoklive"
    assert meta["live_chat_id"] == "73819283748291"
