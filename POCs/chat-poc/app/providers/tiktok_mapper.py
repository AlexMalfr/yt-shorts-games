from datetime import datetime, timezone
import logging
from typing import Any

from TikTokLive.events import (
    CommentEvent,
    GiftEvent,
    SubNotifyEvent,
    EmoteChatEvent,
)
from app.models import (
    AuthorRole,
    MessageType,
    MonetaryDetails,
    PlatformType,
    UnifiedAuthor,
    UnifiedChatMessage,
)

logger = logging.getLogger(__name__)


def extract_user_avatar(user: Any) -> str | None:
    if not user:
        return None
    for attr in ("avatar_thumb", "avatar_medium", "avatar_large"):
        img = getattr(user, attr, None)
        if img and getattr(img, "url_list", None) and len(img.url_list) > 0:
            return img.url_list[0]
    return None


def extract_user_roles_and_badges(user: Any, is_super_fan: bool = False) -> tuple[list[AuthorRole], list[str]]:
    roles: list[AuthorRole] = []
    badges: list[str] = []

    if not user:
        return [AuthorRole.USER], []

    # Check moderator
    if getattr(user, "is_moderator", False) or getattr(user, "user_role", None) in (1, 2, 3):
        roles.append(AuthorRole.MODERATOR)
        badges.append("MODERATOR")

    # Check subscriber / super fan / member
    if getattr(user, "is_subscribe", False) or is_super_fan:
        roles.append(AuthorRole.MEMBER)
        badges.append("SUBSCRIBER" if not is_super_fan else "SUPER_FAN")

    # Check verified
    if getattr(user, "verified", False):
        roles.append(AuthorRole.VERIFIED)
        badges.append("VERIFIED")

    if not roles:
        roles.append(AuthorRole.USER)

    return roles, badges


def normalize_tiktok_comment(
    event: CommentEvent,
    stream_id: str,
    channel_identifier: str,
) -> UnifiedChatMessage:
    user = event.user
    user_id = str(getattr(user, "id", "unknown")) if user else "unknown"
    display_name = (
        getattr(user, "nickname", None)
        or getattr(user, "unique_id", None)
        or getattr(user, "username", None)
        or "Anonymous"
    )
    avatar_url = extract_user_avatar(user)
    roles, badges = extract_user_roles_and_badges(user, is_super_fan=getattr(event, "user_is_super_fan", False))

    author = UnifiedAuthor(
        id=user_id,
        display_name=display_name,
        avatar_url=avatar_url,
        roles=roles,
        badges=badges,
    )

    try:
        raw_dict = event.to_dict()
    except Exception:
        raw_dict = {"comment": event.comment}

    msg_id = f"tt-comment-{getattr(event.common, 'msg_id', id(event))}"

    content_text = getattr(event, "comment", None) or getattr(event, "content", "") or ""

    return UnifiedChatMessage(
        id=msg_id,
        platform=PlatformType.TIKTOK,
        stream_id=stream_id,
        channel_identifier=channel_identifier,
        timestamp=datetime.now(timezone.utc),
        message_type=MessageType.TEXT,
        content=content_text,
        author=author,
        monetary=None,
        raw_payload=raw_dict,
    )


def normalize_tiktok_gift(
    event: GiftEvent,
    stream_id: str,
    channel_identifier: str,
) -> UnifiedChatMessage:
    user = event.user
    user_id = str(getattr(user, "id", "unknown")) if user else "unknown"
    display_name = (
        getattr(user, "nickname", None)
        or getattr(user, "unique_id", None)
        or getattr(user, "username", None)
        or "Anonymous"
    )
    avatar_url = extract_user_avatar(user)
    roles, badges = extract_user_roles_and_badges(user, is_super_fan=getattr(event, "user_is_super_fan", False))

    author = UnifiedAuthor(
        id=user_id,
        display_name=display_name,
        avatar_url=avatar_url,
        roles=roles,
        badges=badges,
    )

    gift = event.gift
    gift_name = getattr(gift, "name", "Gift") or "Gift"
    diamonds = getattr(gift, "diamond_count", 0) or 0
    repeat_count = getattr(event, "repeat_count", 1) or 1
    total_diamonds = diamonds * repeat_count

    # Diamonds can be represented as in-app currency / monetary details
    monetary = MonetaryDetails(
        amount=float(total_diamonds),
        amount_micros=total_diamonds * 1_000_000,
        currency="DIAMONDS",
        formatted_amount=f"{total_diamonds} 💎 ({gift_name} x{repeat_count})",
        tier=None,
    )

    try:
        raw_dict = event.to_dict()
    except Exception:
        raw_dict = {"gift_name": gift_name, "diamonds": total_diamonds}

    msg_id = f"tt-gift-{getattr(event.common, 'msg_id', id(event))}"

    return UnifiedChatMessage(
        id=msg_id,
        platform=PlatformType.TIKTOK,
        stream_id=stream_id,
        channel_identifier=channel_identifier,
        timestamp=datetime.now(timezone.utc),
        message_type=MessageType.MONETARY,
        content=f"Sent {gift_name} x{repeat_count}",
        author=author,
        monetary=monetary,
        raw_payload=raw_dict,
    )


def normalize_tiktok_subscription(
    event: SubNotifyEvent,
    stream_id: str,
    channel_identifier: str,
) -> UnifiedChatMessage:
    user = getattr(event, "user", None)
    user_id = str(getattr(user, "id", "unknown")) if user else "unknown"
    display_name = (
        getattr(user, "nickname", None)
        or getattr(user, "unique_id", None)
        or getattr(user, "username", None)
        or "Subscriber"
    )
    avatar_url = extract_user_avatar(user)
    roles, badges = extract_user_roles_and_badges(user)
    if AuthorRole.MEMBER not in roles:
        roles.append(AuthorRole.MEMBER)
    if "SUBSCRIBER" not in badges:
        badges.append("SUBSCRIBER")

    author = UnifiedAuthor(
        id=user_id,
        display_name=display_name,
        avatar_url=avatar_url,
        roles=roles,
        badges=badges,
    )

    try:
        raw_dict = event.to_dict()
    except Exception:
        raw_dict = {"event": "subscription"}

    msg_id = f"tt-sub-{getattr(event.common, 'msg_id', id(event))}"

    return UnifiedChatMessage(
        id=msg_id,
        platform=PlatformType.TIKTOK,
        stream_id=stream_id,
        channel_identifier=channel_identifier,
        timestamp=datetime.now(timezone.utc),
        message_type=MessageType.MEMBERSHIP,
        content=f"{display_name} subscribed to the channel! 🎉",
        author=author,
        monetary=None,
        raw_payload=raw_dict,
    )


def normalize_tiktok_emote(
    event: EmoteChatEvent,
    stream_id: str,
    channel_identifier: str,
) -> UnifiedChatMessage:
    user = getattr(event, "user", None)
    user_id = str(getattr(user, "id", "unknown")) if user else "unknown"
    display_name = (
        getattr(user, "nickname", None)
        or getattr(user, "unique_id", None)
        or getattr(user, "username", None)
        or "Anonymous"
    )
    avatar_url = extract_user_avatar(user)
    roles, badges = extract_user_roles_and_badges(user)

    author = UnifiedAuthor(
        id=user_id,
        display_name=display_name,
        avatar_url=avatar_url,
        roles=roles,
        badges=badges,
    )

    try:
        raw_dict = event.to_dict()
    except Exception:
        raw_dict = {"event": "emote"}

    msg_id = f"tt-emote-{getattr(event.common, 'msg_id', id(event))}"

    return UnifiedChatMessage(
        id=msg_id,
        platform=PlatformType.TIKTOK,
        stream_id=stream_id,
        channel_identifier=channel_identifier,
        timestamp=datetime.now(timezone.utc),
        message_type=MessageType.TEXT,
        content="[Emote]",
        author=author,
        monetary=None,
        raw_payload=raw_dict,
    )
