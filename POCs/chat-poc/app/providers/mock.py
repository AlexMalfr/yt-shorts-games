import asyncio
from datetime import datetime, timezone
import random
from typing import Any, AsyncIterator
import uuid

from app.models import (
    AuthorRole,
    MessageType,
    MonetaryDetails,
    PlatformType,
    StreamCreateRequest,
    UnifiedAuthor,
    UnifiedChatMessage,
)
from app.providers.base import BaseChatProvider


MOCK_USERS = [
    {
        "id": "mock-u1",
        "name": "PixelGamer",
        "avatar": "https://api.dicebear.com/7.x/bottts/svg?seed=PixelGamer",
        "roles": [AuthorRole.USER],
        "badges": [],
    },
    {
        "id": "mock-u2",
        "name": "SarahMod",
        "avatar": "https://api.dicebear.com/7.x/bottts/svg?seed=SarahMod",
        "roles": [AuthorRole.MODERATOR],
        "badges": ["MOD"],
    },
    {
        "id": "mock-u3",
        "name": "StreamSupporter99",
        "avatar": "https://api.dicebear.com/7.x/bottts/svg?seed=Supporter",
        "roles": [AuthorRole.MEMBER],
        "badges": ["MEMBER_6MO"],
    },
    {
        "id": "mock-u4",
        "name": "BroadcasterHost",
        "avatar": "https://api.dicebear.com/7.x/bottts/svg?seed=Host",
        "roles": [AuthorRole.OWNER, AuthorRole.VERIFIED],
        "badges": ["HOST", "VERIFIED"],
    },
]

MOCK_TEXT_MESSAGES = [
    "Hello everyone! Excited for the stream today 🚀",
    "Can you explain that last part again?",
    "W stream as always!",
    "Audio and video quality are crisp 👍",
    "GG! That was an incredible move.",
    "What keyboard switches are you using?",
    "Checking in from Tokyo! 🗼",
    "Awesome unified chat architecture!",
    "FastAPI + WebSockets are lightning fast ⚡",
]


class MockChatProvider(BaseChatProvider):
    platform: PlatformType = PlatformType.MOCK

    async def resolve_stream(self, request: StreamCreateRequest) -> dict[str, Any]:
        identifier = request.channel or "mock-live-channel"
        interval = max(0.2, float(request.interval_seconds or 1.5))
        return {
            "channel_identifier": identifier,
            "interval_seconds": interval,
            "live_chat_id": f"mock-chat-{uuid.uuid4().hex[:8]}",
        }

    async def listen(
        self,
        stream_id: str,
        resolved_meta: dict[str, Any],
        stop_event: asyncio.Event,
    ) -> AsyncIterator[UnifiedChatMessage]:
        channel_id = resolved_meta["channel_identifier"]
        interval = resolved_meta["interval_seconds"]

        # Initial greeting from host
        yield UnifiedChatMessage(
            id=f"mock-{uuid.uuid4().hex}",
            platform=self.platform,
            stream_id=stream_id,
            channel_identifier=channel_id,
            timestamp=datetime.now(timezone.utc),
            message_type=MessageType.TEXT,
            content="Welcome to the stream! Unified Chat Aggregator PoC is live.",
            author=UnifiedAuthor(
                id="mock-host",
                display_name=f"{channel_id} (Host)",
                avatar_url="https://api.dicebear.com/7.x/bottts/svg?seed=Host",
                roles=[AuthorRole.OWNER],
                badges=["HOST"],
            ),
            monetary=None,
            raw_payload={"mock": True, "event": "stream_start"},
        )

        while not stop_event.is_set():
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=interval)
                break
            except asyncio.TimeoutError:
                pass

            user = random.choice(MOCK_USERS)
            msg_dice = random.random()

            if msg_dice < 0.15:
                # SuperChat / Donation simulation
                amount = random.choice([5.00, 10.00, 20.00, 50.00, 100.00])
                msg_type = MessageType.MONETARY
                content = random.choice([
                    "Love the content, keep it up!",
                    "Here's a coffee for the amazing stream! ☕",
                    "SuperChat test for unified stream!",
                ])
                monetary = MonetaryDetails(
                    amount=amount,
                    amount_micros=int(amount * 1_000_000),
                    currency="USD",
                    formatted_amount=f"${amount:.2f}",
                    tier=random.choice([1, 2, 3]),
                )
            elif msg_dice < 0.25:
                # Membership milestone / join
                msg_type = MessageType.MEMBERSHIP
                content = "Welcome to Member tier! 🎉"
                monetary = None
            else:
                # Standard text message
                msg_type = MessageType.TEXT
                content = random.choice(MOCK_TEXT_MESSAGES)
                monetary = None

            yield UnifiedChatMessage(
                id=f"mock-{uuid.uuid4().hex}",
                platform=self.platform,
                stream_id=stream_id,
                channel_identifier=channel_id,
                timestamp=datetime.now(timezone.utc),
                message_type=msg_type,
                content=content,
                author=UnifiedAuthor(
                    id=user["id"],
                    display_name=user["name"],
                    avatar_url=user["avatar"],
                    roles=user["roles"],
                    badges=user["badges"],
                ),
                monetary=monetary,
                raw_payload={"mock": True, "dice": msg_dice},
            )
