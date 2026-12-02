from datetime import datetime, timezone
import logging
from typing import Any
from google.protobuf.json_format import MessageToDict

from app.models import (
    AuthorRole,
    MessageType,
    MonetaryDetails,
    PlatformType,
    UnifiedAuthor,
    UnifiedChatMessage,
)
from app.providers.youtube_proto import stream_list_pb2

logger = logging.getLogger(__name__)

# Enum mapping from proto LiveChatMessageSnippet.TypeWrapper.Type to MessageType
TYPE_ENUM_MAP = {
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.TEXT_MESSAGE_EVENT: MessageType.TEXT,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.SUPER_CHAT_EVENT: MessageType.MONETARY,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.SUPER_STICKER_EVENT: MessageType.MONETARY,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.FAN_FUNDING_EVENT: MessageType.MONETARY,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.NEW_SPONSOR_EVENT: MessageType.MEMBERSHIP,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.MEMBER_MILESTONE_CHAT_EVENT: MessageType.MEMBERSHIP,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.MEMBERSHIP_GIFTING_EVENT: MessageType.MEMBERSHIP_GIFT,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.GIFT_MEMBERSHIP_RECEIVED_EVENT: MessageType.MEMBERSHIP_GIFT,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.POLL_EVENT: MessageType.POLL,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.CHAT_ENDED_EVENT: MessageType.SYSTEM,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.SPONSOR_ONLY_MODE_STARTED_EVENT: MessageType.SYSTEM,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.SPONSOR_ONLY_MODE_ENDED_EVENT: MessageType.SYSTEM,
    stream_list_pb2.LiveChatMessageSnippet.TypeWrapper.USER_BANNED_EVENT: MessageType.SYSTEM,
}


def parse_iso_datetime(dt_str: str | None) -> datetime:
    if not dt_str:
        return datetime.now(timezone.utc)
    try:
        # Replace trailing 'Z' with +00:00 for fromisoformat compatibility
        clean = dt_str.replace("Z", "+00:00")
        return datetime.fromisoformat(clean)
    except Exception:
        return datetime.now(timezone.utc)


def normalize_youtube_message(
    item: stream_list_pb2.LiveChatMessage,
    stream_id: str,
    channel_identifier: str,
) -> UnifiedChatMessage:
    snippet = item.snippet
    author_details = item.author_details

    # 1. Author Normalization
    roles: list[AuthorRole] = []
    badges: list[str] = []

    if author_details.is_chat_owner:
        roles.append(AuthorRole.OWNER)
        badges.append("OWNER")
    if author_details.is_chat_moderator:
        roles.append(AuthorRole.MODERATOR)
        badges.append("MODERATOR")
    if author_details.is_chat_sponsor:
        roles.append(AuthorRole.MEMBER)
        badges.append("MEMBER")
    if author_details.is_verified:
        roles.append(AuthorRole.VERIFIED)
        badges.append("VERIFIED")

    if not roles:
        roles.append(AuthorRole.USER)

    author = UnifiedAuthor(
        id=author_details.channel_id or snippet.author_channel_id or "unknown-channel",
        display_name=author_details.display_name or "Anonymous",
        avatar_url=author_details.profile_image_url or None,
        roles=roles,
        badges=badges,
    )

    # 2. Message Type and Content Extraction
    proto_type = snippet.type
    msg_type = TYPE_ENUM_MAP.get(proto_type, MessageType.UNKNOWN)
    content = ""
    monetary: MonetaryDetails | None = None

    if snippet.HasField("text_message_details"):
        content = snippet.text_message_details.message_text or ""
    elif snippet.HasField("super_chat_details"):
        sc = snippet.super_chat_details
        amount_micros = sc.amount_micros or 0
        amount = amount_micros / 1_000_000.0
        currency = sc.currency or "USD"
        formatted_amount = sc.amount_display_string or f"${amount:.2f}"
        content = sc.user_comment or ""
        monetary = MonetaryDetails(
            amount=amount,
            amount_micros=amount_micros,
            currency=currency,
            formatted_amount=formatted_amount,
            tier=sc.tier if sc.HasField("tier") else None,
        )
    elif snippet.HasField("super_sticker_details"):
        ss = snippet.super_sticker_details
        amount_micros = ss.amount_micros or 0
        amount = amount_micros / 1_000_000.0
        currency = ss.currency or "USD"
        formatted_amount = ss.amount_display_string or f"${amount:.2f}"
        content = "[Super Sticker]"
        monetary = MonetaryDetails(
            amount=amount,
            amount_micros=amount_micros,
            currency=currency,
            formatted_amount=formatted_amount,
            tier=ss.tier if ss.HasField("tier") else None,
        )
    elif snippet.HasField("new_sponsor_details"):
        ns = snippet.new_sponsor_details
        level = ns.member_level_name or "Member"
        content = f"New member: {level}"
    elif snippet.HasField("member_milestone_chat_details"):
        mm = snippet.member_milestone_chat_details
        months = mm.member_month or 0
        comment = mm.user_comment or ""
        content = f"Member milestone ({months} months): {comment}".strip()
    elif snippet.HasField("membership_gifting_details"):
        content = "Gifted memberships to the channel!"
    elif snippet.HasField("gift_membership_received_details"):
        content = "Received a gift membership!"
    elif snippet.HasField("poll_details"):
        content = "[Poll Update]"

    # Fallback to display_message if content is empty
    if not content and snippet.display_message:
        content = snippet.display_message

    # Convert to dict for raw_payload (useful for debugging and client inspection)
    try:
        raw_dict = MessageToDict(item, preserving_proto_field_name=True)
    except Exception:
        raw_dict = {"id": item.id}

    return UnifiedChatMessage(
        id=item.id or f"yt-{snippet.published_at}-{author.id}",
        platform=PlatformType.YOUTUBE,
        stream_id=stream_id,
        channel_identifier=channel_identifier,
        timestamp=parse_iso_datetime(snippet.published_at),
        message_type=msg_type,
        content=content,
        author=author,
        monetary=monetary,
        raw_payload=raw_dict,
    )
