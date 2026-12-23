import asyncio

import grpc
import httpx
import pytest

from app.chat.hub import ChatIngestionHub
from app.chat.youtube import YouTubeChatAdapter
from app.chat.youtube_proto import stream_list_pb2, stream_list_pb2_grpc


class _FakeAsyncStream:
    def __init__(self, responses):
        self._responses = responses

    def __aiter__(self):
        return self._iter()

    async def _iter(self):
        for response in self._responses:
            yield response


class _FakeStub:
    def __init__(self, responses):
        self._responses = responses
        self.requests = []
        self.metadata = []

    def StreamList(self, request, metadata=None):
        self.requests.append(request)
        self.metadata.append(metadata)
        return _FakeAsyncStream(self._responses)


class _FakeChannel:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None


async def test_resolve_live_chat_id_from_video_id(monkeypatch):
    class _MockAsyncClient:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def get(self, url, params=None):
            if url.endswith("/videos") and params and params.get("id") == "video999":
                return httpx.Response(
                    200,
                    json={
                        "items": [
                            {
                                "id": "video999",
                                "liveStreamingDetails": {
                                    "activeLiveChatId": "resolved-chat-id-999"
                                },
                            }
                        ]
                    },
                )
            return httpx.Response(404, text="Not Found")

    monkeypatch.setattr(httpx, "AsyncClient", _MockAsyncClient)
    adapter = YouTubeChatAdapter()
    chat_id = await adapter._resolve_live_chat_id(
        httpx=httpx, api_key="test-key", video_id="video999", channel=None
    )
    assert chat_id == "resolved-chat-id-999"


async def test_resolve_live_chat_id_from_handle(monkeypatch):
    class _MockAsyncClient:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def get(self, url, params=None):
            if url.endswith("/channels") and params and params.get("forHandle") == "TestHandle":
                return httpx.Response(200, json={"items": [{"id": "UC_TEST_CHANNEL"}]})
            if url.endswith("/search") and params and params.get("channelId") == "UC_TEST_CHANNEL":
                return httpx.Response(
                    200, json={"items": [{"id": {"videoId": "vid-live-123"}}]}
                )
            if url.endswith("/videos") and params and params.get("id") == "vid-live-123":
                return httpx.Response(
                    200,
                    json={
                        "items": [
                            {
                                "id": "vid-live-123",
                                "liveStreamingDetails": {
                                    "activeLiveChatId": "resolved-live-chat-abc"
                                },
                            }
                        ]
                    },
                )
            return httpx.Response(404, text="Not Found")

    monkeypatch.setattr(httpx, "AsyncClient", _MockAsyncClient)
    adapter = YouTubeChatAdapter()
    chat_id = await adapter._resolve_live_chat_id(
        httpx=httpx, api_key="test-key", video_id=None, channel="@TestHandle"
    )
    assert chat_id == "resolved-live-chat-abc"


async def test_listen_requires_api_key(monkeypatch):
    monkeypatch.setattr("app.chat.youtube.settings.youtube_api_key", None)
    adapter = YouTubeChatAdapter()
    stop_event = asyncio.Event()

    with pytest.raises(ValueError, match="YOUTUBE_API_KEY"):
        async for _ in adapter.listen({"live_chat_id": "chat-1"}, stop_event):
            pass


async def test_listen_requires_target_identifier():
    adapter = YouTubeChatAdapter()
    stop_event = asyncio.Event()

    with pytest.raises(ValueError, match="live_chat_id"):
        async for _ in adapter.listen({"api_key": "fake-key"}, stop_event):
            pass


async def test_listen_streams_dedups_sanitizes_and_falls_back_to_display_message(monkeypatch):
    text_item = stream_list_pb2.LiveChatMessage(
        id="stream-item-1",
        author_details=stream_list_pb2.LiveChatMessageAuthorDetails(
            channel_id="UC111",
            display_name="<b>LiveViewer</b>",
            profile_image_url="https://example.com/avatar.png",
        ),
        snippet=stream_list_pb2.LiveChatMessageSnippet(
            type=stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.TEXT_MESSAGE_EVENT,
            published_at="2026-11-04T10:00:00Z",
            text_message_details=stream_list_pb2.LiveChatTextMessageDetails(
                message_text="  <i>!join</i>\x00  ",
            ),
        ),
    )
    duplicate_item = stream_list_pb2.LiveChatMessage(
        id="stream-item-1",
        author_details=stream_list_pb2.LiveChatMessageAuthorDetails(
            channel_id="UC111",
            display_name="LiveViewer",
        ),
        snippet=stream_list_pb2.LiveChatMessageSnippet(
            type=stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.TEXT_MESSAGE_EVENT,
            published_at="2026-11-04T10:00:00Z",
            text_message_details=stream_list_pb2.LiveChatTextMessageDetails(
                message_text="duplicate",
            ),
        ),
    )
    super_chat_item = stream_list_pb2.LiveChatMessage(
        id="stream-item-2",
        author_details=stream_list_pb2.LiveChatMessageAuthorDetails(
            channel_id="UC222",
            display_name="Donor",
        ),
        snippet=stream_list_pb2.LiveChatMessageSnippet(
            type=stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.SUPER_CHAT_EVENT,
            published_at="2026-11-04T10:01:00Z",
            display_message="€5.00 from Donor",
            super_chat_details=stream_list_pb2.LiveChatSuperChatDetails(
                user_comment="",
            ),
        ),
    )

    proto_response = stream_list_pb2.LiveChatMessageListResponse(
        items=[text_item, duplicate_item, super_chat_item],
        next_page_token="token_page_2",
    )
    fake_stub = _FakeStub([proto_response])

    monkeypatch.setattr(grpc.aio, "secure_channel", lambda target, creds: _FakeChannel())
    monkeypatch.setattr(
        stream_list_pb2_grpc,
        "V3DataLiveChatMessageServiceStub",
        lambda chan: fake_stub,
    )

    adapter = YouTubeChatAdapter()
    stop_event = asyncio.Event()
    events = []

    async for event in adapter.listen(
        {"api_key": "fake-key", "live_chat_id": "test-chat-1"},
        stop_event,
    ):
        events.append(event)
        if len(events) >= 2:
            stop_event.set()

    assert len(events) == 2
    assert events[0].event_id == "stream-item-1"
    assert events[0].platform == "youtube"
    assert events[0].platform_user_id == "UC111"
    assert events[0].username == "LiveViewer"
    assert events[0].avatar_url == "https://example.com/avatar.png"
    assert events[0].text == "!join"

    assert events[1].event_id == "stream-item-2"
    assert events[1].username == "Donor"
    assert events[1].text == "€5.00 from Donor"

    assert fake_stub.requests[0].live_chat_id == "test-chat-1"
    assert fake_stub.metadata[0] == (("x-goog-api-key", "fake-key"),)


async def test_hub_supervises_youtube_adapter_and_ingests_events(monkeypatch):
    item = stream_list_pb2.LiveChatMessage(
        id="hub-yt-1",
        author_details=stream_list_pb2.LiveChatMessageAuthorDetails(
            channel_id="UC999",
            display_name="ChatPlayer",
        ),
        snippet=stream_list_pb2.LiveChatMessageSnippet(
            type=stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.TEXT_MESSAGE_EVENT,
            published_at="2026-11-04T10:02:00Z",
            text_message_details=stream_list_pb2.LiveChatTextMessageDetails(
                message_text="!pull 2",
            ),
        ),
    )
    proto_response = stream_list_pb2.LiveChatMessageListResponse(items=[item])

    monkeypatch.setattr(grpc.aio, "secure_channel", lambda target, creds: _FakeChannel())
    monkeypatch.setattr(
        stream_list_pb2_grpc,
        "V3DataLiveChatMessageServiceStub",
        lambda chan: _FakeStub([proto_response]),
    )

    hub = ChatIngestionHub(rate_limit_sec=0.0, backoff_schedule=(0.02,))
    hub.register_adapter("youtube", YouTubeChatAdapter())

    await hub.configure_adapter(
        "youtube",
        {"api_key": "secret-key", "live_chat_id": "chat-live-1"},
    )
    event = await asyncio.wait_for(hub.queue.get(), timeout=1.0)
    assert event.platform == "youtube"
    assert event.username == "ChatPlayer"
    assert event.text == "!pull 2"

    status = hub.get_statuses()["youtube"]
    assert status.state == "connected"
    assert status.config["api_key"] == "***"

    stopped = await hub.stop_adapter("youtube")
    assert stopped.state == "stopped"
