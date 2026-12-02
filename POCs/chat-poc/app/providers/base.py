import asyncio
from abc import ABC, abstractmethod
from typing import Any, AsyncIterator

from app.models import PlatformType, StreamCreateRequest, UnifiedChatMessage


class BaseChatProvider(ABC):
    platform: PlatformType

    @abstractmethod
    async def resolve_stream(self, request: StreamCreateRequest) -> dict[str, Any]:
        """Validate and resolve target identifiers (e.g. handle -> live_chat_id) before listening."""
        pass

    @abstractmethod
    def listen(
        self,
        stream_id: str,
        resolved_meta: dict[str, Any],
        stop_event: asyncio.Event,
    ) -> AsyncIterator[UnifiedChatMessage]:
        """Yield normalized UnifiedChatMessage items until stop_event is set or stream terminates."""
        pass
