import pytest
import httpx
from app.models import StreamCreateRequest
from app.providers.youtube import YouTubeChatProvider


@pytest.mark.asyncio
async def test_resolve_direct_live_chat_id():
    provider = YouTubeChatProvider(api_key="test-key")
    req = StreamCreateRequest(
        platform="youtube",
        channel="@AnyChannel",
        live_chat_id="direct-chat-id-12345",
    )
    res = await provider.resolve_stream(req)
    assert res["live_chat_id"] == "direct-chat-id-12345"
    assert res["channel_identifier"] == "@AnyChannel"


@pytest.mark.asyncio
async def test_resolve_from_video_id(monkeypatch):
    provider = YouTubeChatProvider(api_key="test-key")

    class MockAsyncClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def get(self, url: str):
            if "videos" in url and "id=video999" in url:
                return httpx.Response(
                    200,
                    json={
                        "items": [
                            {
                                "id": "video999",
                                "snippet": {"channelTitle": "Mock Channel Title"},
                                "liveStreamingDetails": {
                                    "activeLiveChatId": "resolved-chat-id-999"
                                },
                            }
                        ]
                    },
                )
            return httpx.Response(404, text="Not Found")

    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: MockAsyncClient())

    req = StreamCreateRequest(platform="youtube", video_id="video999")
    res = await provider.resolve_stream(req)
    assert res["live_chat_id"] == "resolved-chat-id-999"
    assert res["video_id"] == "video999"
    assert res["channel_identifier"] == "Mock Channel Title"


@pytest.mark.asyncio
async def test_resolve_from_handle(monkeypatch):
    provider = YouTubeChatProvider(api_key="test-key")

    class MockAsyncClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def get(self, url: str):
            if "channels" in url and "forHandle=TestHandle" in url:
                return httpx.Response(200, json={"items": [{"id": "UC_TEST_CHANNEL"}]})
            if "search" in url and "channelId=UC_TEST_CHANNEL" in url:
                return httpx.Response(200, json={"items": [{"id": {"videoId": "vid-live-123"}}]})
            if "videos" in url and "id=vid-live-123" in url:
                return httpx.Response(
                    200,
                    json={
                        "items": [
                            {
                                "id": "vid-live-123",
                                "snippet": {"channelTitle": "Test Streamer"},
                                "liveStreamingDetails": {
                                    "activeLiveChatId": "resolved-live-chat-abc"
                                },
                            }
                        ]
                    },
                )
            return httpx.Response(404, text="Not Found")

    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: MockAsyncClient())

    req = StreamCreateRequest(platform="youtube", channel="@TestHandle")
    res = await provider.resolve_stream(req)
    assert res["live_chat_id"] == "resolved-live-chat-abc"
    assert res["video_id"] == "vid-live-123"
    assert res["channel_identifier"] == "Test Streamer"
