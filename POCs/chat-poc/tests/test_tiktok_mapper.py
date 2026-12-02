import pytest
from app.models import AuthorRole, MessageType, PlatformType
from app.providers.tiktok_mapper import (
    normalize_tiktok_comment,
    normalize_tiktok_gift,
    normalize_tiktok_subscription,
    normalize_tiktok_emote,
)
from TikTokLive.events import (
    CommentEvent,
    GiftEvent,
    SubNotifyEvent,
    EmoteChatEvent,
)
from TikTokLive.proto.custom_proto import ExtendedUser, ExtendedGift
from TikTokLiveProto.v3.webcast.model.base import ImageModel


def test_normalize_tiktok_comment():
    avatar_img = ImageModel(url_list=["https://tiktok.com/avatar123.jpg"])
    user = ExtendedUser(
        id=999888,
        nickname="TikTokStar",
        display_id="tiktok_star",
        user_role=1,
        is_subscribe=True,
        avatar_thumb=avatar_img,
    )
    event = CommentEvent(
        user=user,
        content="Hello from TikTok live!",
    )

    unified = normalize_tiktok_comment(
        event=event,
        stream_id="stream-tt-1",
        channel_identifier="@streamer",
    )

    assert unified.platform == PlatformType.TIKTOK
    assert unified.stream_id == "stream-tt-1"
    assert unified.channel_identifier == "@streamer"
    assert unified.message_type == MessageType.TEXT
    assert unified.content == "Hello from TikTok live!"
    assert unified.author.id == "999888"
    assert unified.author.display_name == "TikTokStar"
    assert unified.author.avatar_url == "https://tiktok.com/avatar123.jpg"
    assert AuthorRole.MODERATOR in unified.author.roles
    assert AuthorRole.MEMBER in unified.author.roles
    assert unified.monetary is None


def test_normalize_tiktok_gift():
    gift_img = ImageModel(url_list=["https://tiktok.com/rose.png"])
    user = ExtendedUser(
        id=111222,
        nickname="GiftGiver",
        display_id="gift_giver",
    )
    gift = ExtendedGift(
        id=5655,
        name="Rose",
        diamond_count=5,
        image=gift_img,
    )
    event = GiftEvent(
        user=user,
        gift=gift,
        repeat_count=10,
    )

    unified = normalize_tiktok_gift(
        event=event,
        stream_id="stream-tt-1",
        channel_identifier="@streamer",
    )

    assert unified.platform == PlatformType.TIKTOK
    assert unified.message_type == MessageType.MONETARY
    assert unified.content == "Sent Rose x10"
    assert unified.monetary is not None
    assert unified.monetary.amount == 50.0  # 5 diamonds * 10 repeat
    assert unified.monetary.currency == "DIAMONDS"
    assert "50 💎" in unified.monetary.formatted_amount
    assert "Rose x10" in unified.monetary.formatted_amount


def test_normalize_tiktok_subscription():
    user = ExtendedUser(
        id=333444,
        nickname="NewSub",
    )
    event = SubNotifyEvent(user=user)

    unified = normalize_tiktok_subscription(
        event=event,
        stream_id="stream-tt-1",
        channel_identifier="@streamer",
    )

    assert unified.platform == PlatformType.TIKTOK
    assert unified.message_type == MessageType.MEMBERSHIP
    assert "subscribed to the channel" in unified.content
    assert AuthorRole.MEMBER in unified.author.roles
