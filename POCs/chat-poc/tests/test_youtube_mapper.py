import pytest
from app.models import AuthorRole, MessageType
from app.providers.youtube_mapper import normalize_youtube_message
from app.providers.youtube_proto import stream_list_pb2


def test_normalize_text_message():
    item = stream_list_pb2.LiveChatMessage(
        id="yt-msg-001",
        author_details=stream_list_pb2.LiveChatMessageAuthorDetails(
            channel_id="UC1234567890",
            display_name="AwesomeViewer",
            profile_image_url="https://example.com/avatar.jpg",
            is_chat_owner=False,
            is_chat_moderator=True,
            is_chat_sponsor=True,
            is_verified=False,
        ),
        snippet=stream_list_pb2.LiveChatMessageSnippet(
            type=stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.TEXT_MESSAGE_EVENT,
            author_channel_id="UC1234567890",
            published_at="2026-11-04T10:15:30Z",
            text_message_details=stream_list_pb2.LiveChatTextMessageDetails(
                message_text="This is an awesome unified chat!",
            ),
        ),
    )

    unified = normalize_youtube_message(
        item=item,
        stream_id="stream-test-1",
        channel_identifier="@CoolChannel",
    )

    assert unified.id == "yt-msg-001"
    assert unified.platform == "youtube"
    assert unified.stream_id == "stream-test-1"
    assert unified.channel_identifier == "@CoolChannel"
    assert unified.message_type == MessageType.TEXT
    assert unified.content == "This is an awesome unified chat!"
    assert unified.author.id == "UC1234567890"
    assert unified.author.display_name == "AwesomeViewer"
    assert unified.author.avatar_url == "https://example.com/avatar.jpg"
    assert AuthorRole.MODERATOR in unified.author.roles
    assert AuthorRole.MEMBER in unified.author.roles
    assert unified.monetary is None
    assert "id" in unified.raw_payload


def test_normalize_super_chat_message():
    item = stream_list_pb2.LiveChatMessage(
        id="yt-superchat-002",
        author_details=stream_list_pb2.LiveChatMessageAuthorDetails(
            channel_id="UC987654321",
            display_name="GenerousFan",
            is_chat_sponsor=True,
        ),
        snippet=stream_list_pb2.LiveChatMessageSnippet(
            type=stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.SUPER_CHAT_EVENT,
            author_channel_id="UC987654321",
            published_at="2026-11-04T10:16:00Z",
            super_chat_details=stream_list_pb2.LiveChatSuperChatDetails(
                amount_micros=25_000_000,
                currency="EUR",
                amount_display_string="€25.00",
                user_comment="Keep up the great stream!",
                tier=3,
            ),
        ),
    )

    unified = normalize_youtube_message(
        item=item,
        stream_id="stream-test-1",
        channel_identifier="@CoolChannel",
    )

    assert unified.id == "yt-superchat-002"
    assert unified.message_type == MessageType.MONETARY
    assert unified.content == "Keep up the great stream!"
    assert unified.monetary is not None
    assert unified.monetary.amount == 25.0
    assert unified.monetary.amount_micros == 25_000_000
    assert unified.monetary.currency == "EUR"
    assert unified.monetary.formatted_amount == "€25.00"
    assert unified.monetary.tier == 3
