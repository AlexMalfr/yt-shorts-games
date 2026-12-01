from datetime import datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field


class PlatformType(StrEnum):
    YOUTUBE = "youtube"
    TIKTOK = "tiktok"
    MOCK = "mock"
    TWITCH = "twitch"
    KICK = "kick"


class MessageType(StrEnum):
    TEXT = "text"
    MONETARY = "monetary"
    MEMBERSHIP = "membership"
    MEMBERSHIP_GIFT = "membership_gift"
    POLL = "poll"
    SYSTEM = "system"
    UNKNOWN = "unknown"


class AuthorRole(StrEnum):
    OWNER = "owner"
    MODERATOR = "moderator"
    MEMBER = "member"
    VERIFIED = "verified"
    USER = "user"


class UnifiedAuthor(BaseModel):
    id: str
    display_name: str
    avatar_url: str | None = None
    roles: list[AuthorRole] = Field(default_factory=list)
    badges: list[str] = Field(default_factory=list)


class MonetaryDetails(BaseModel):
    amount: float
    amount_micros: int | None = None
    currency: str
    formatted_amount: str
    tier: int | None = None


class UnifiedChatMessage(BaseModel):
    id: str
    platform: PlatformType
    stream_id: str
    channel_identifier: str
    timestamp: datetime
    message_type: MessageType
    content: str
    author: UnifiedAuthor
    monetary: MonetaryDetails | None = None
    raw_payload: dict[str, Any] | None = None


class StreamStatus(StrEnum):
    CONNECTING = "connecting"
    LIVE = "live"
    ENDED = "ended"
    ERROR = "error"


class StreamCreateRequest(BaseModel):
    platform: PlatformType = PlatformType.YOUTUBE
    channel: str | None = None  # Channel handle (e.g., @handle) or channel ID (UC...)
    video_id: str | None = None  # Direct YouTube video ID (optional shortcut)
    live_chat_id: str | None = None  # Direct liveChatId (optional shortcut)
    interval_seconds: float = 1.5  # For mock streams


class StreamInfo(BaseModel):
    stream_id: str
    platform: PlatformType
    channel_identifier: str
    video_id: str | None = None
    live_chat_id: str | None = None
    status: StreamStatus = StreamStatus.CONNECTING
    error_message: str | None = None
    started_at: datetime
    message_count: int = 0


class WebSocketCommand(BaseModel):
    action: str  # subscribe, unsubscribe, stop_stream, list_streams, ping
    stream_id: str | None = None
    platform: PlatformType | None = None
    channel: str | None = None
    video_id: str | None = None
    live_chat_id: str | None = None


class WebSocketEvent(BaseModel):
    event: str  # message, history, stream_status, stream_list, error, pong
    stream_id: str | None = None
    data: Any = None
