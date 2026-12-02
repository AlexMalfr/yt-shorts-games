import asyncio
import pytest
import grpc
from app.models import MessageType
from app.providers.youtube import YouTubeChatProvider
from app.providers.youtube_proto import stream_list_pb2, stream_list_pb2_grpc


class FakeAsyncStream:
    def __init__(self, responses):
        self.responses = responses

    def __aiter__(self):
        return self._iter()

    async def _iter(self):
        for r in self.responses:
            yield r


class FakeStub:
    def __init__(self, responses):
        self.responses = responses

    def StreamList(self, request, metadata=None):
        return FakeAsyncStream(self.responses)


class FakeChannel:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass


@pytest.mark.asyncio
async def test_youtube_grpc_stream_listener(monkeypatch):
    # Construct mock proto response
    msg_item = stream_list_pb2.LiveChatMessage(
        id="stream-item-1",
        author_details=stream_list_pb2.LiveChatMessageAuthorDetails(
            channel_id="UC111",
            display_name="LiveViewer",
        ),
        snippet=stream_list_pb2.LiveChatMessageSnippet(
            type=stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.TEXT_MESSAGE_EVENT,
            published_at="2026-11-04T10:00:00Z",
            text_message_details=stream_list_pb2.LiveChatTextMessageDetails(
                message_text="gRPC streaming works!",
            ),
        ),
    )

    proto_response = stream_list_pb2.LiveChatMessageListResponse(
        items=[msg_item],
        next_page_token="token_page_2",
    )

    # Patch grpc.aio.secure_channel
    monkeypatch.setattr(grpc.aio, "secure_channel", lambda target, creds: FakeChannel())
    monkeypatch.setattr(
        stream_list_pb2_grpc,
        "V3DataLiveChatMessageServiceStub",
        lambda chan: FakeStub([proto_response]),
    )

    provider = YouTubeChatProvider(api_key="fake-key")
    stop_event = asyncio.Event()

    messages = []
    async for msg in provider.listen(
        stream_id="test-stream-id",
        resolved_meta={"live_chat_id": "test-chat-1", "channel_identifier": "TestChannel"},
        stop_event=stop_event,
    ):
        messages.append(msg)
        if len(messages) >= 1:
            stop_event.set()

    assert len(messages) == 1
    assert messages[0].id == "stream-item-1"
    assert messages[0].content == "gRPC streaming works!"
    assert messages[0].message_type == MessageType.TEXT
    assert messages[0].author.display_name == "LiveViewer"
