import asyncio
from datetime import datetime, timezone
from typing import Any, AsyncIterator

import pytest

from app.chat.base import AdapterRuntimeStatus, ChatAdapter, NormalizedChatEvent
from app.chat.hub import ChatIngestionHub
from app.chat.tiktok import TikTokChatAdapter
from app.chat.web import WebChatAdapter
from app.chat.youtube import YouTubeChatAdapter


def _make_event(
    *,
    event_id: str = "evt-1",
    platform: str = "web",
    platform_user_id: str = "user-1",
    username: str = "Alice",
    text: str = "hello",
) -> NormalizedChatEvent:
    return NormalizedChatEvent(
        event_id=event_id,
        platform=platform,  # type: ignore[arg-type]
        platform_user_id=platform_user_id,
        username=username,
        avatar_url=None,
        text=text,
        timestamp=datetime.now(timezone.utc),
    )


def test_sanitizes_html_control_chars_and_truncates():
    hub = ChatIngestionHub(rate_limit_sec=0.0)
    long_name = "<b>" + ("A" * 30) + "</b>\x00\n"
    long_text = "<script>alert(1)</script>" + ("x" * 250) + "\x07\r\n"

    accepted, reason = hub.ingest(
        _make_event(event_id="e1", username=long_name, text=long_text)
    )
    assert accepted is True
    assert reason is None

    queued = hub.queue.get_nowait()
    assert len(queued.username) == 24
    assert "<" not in queued.username
    assert "\x00" not in queued.username
    assert len(queued.text) == 200
    assert "<script>" not in queued.text
    assert "\x07" not in queued.text
    assert "\r" not in queued.text


def test_web_chat_adapter_produces_sanitized_event_and_ingests():
    hub = ChatIngestionHub(rate_limit_sec=0.0)
    web = WebChatAdapter(hub=hub)

    event = web.submit_message(
        player_id="p-42",
        username="  <i>Bob_Very_Long_Username_12345</i>  ",
        avatar_url="https://example.com/a.png",
        text="  <b>!join</b>\x00  ",
    )

    assert event.platform == "web"
    assert event.platform_user_id == "p-42"
    assert event.username == "Bob_Very_Long_Username_1"
    assert len(event.username) <= 24
    assert event.text == "!join"
    assert hub.queue.qsize() == 1


def test_deduplicates_identical_event_id_within_sliding_window():
    hub = ChatIngestionHub(rate_limit_sec=0.0, dedup_max=3)

    assert hub.ingest(_make_event(event_id="e1")) == (True, None)
    assert hub.ingest(_make_event(event_id="e1")) == (False, "duplicate")

    # Push 3 more distinct IDs so "e1" falls out of the window of size 3
    assert hub.ingest(_make_event(event_id="e2")) == (True, None)
    assert hub.ingest(_make_event(event_id="e3")) == (True, None)
    assert hub.ingest(_make_event(event_id="e4")) == (True, None)

    assert hub.ingest(_make_event(event_id="e1")) == (True, None)


def test_rate_limits_per_platform_and_user():
    now = [100.0]
    hub = ChatIngestionHub(rate_limit_sec=1.0, clock=lambda: now[0])

    assert hub.ingest(_make_event(event_id="e1", platform="youtube", platform_user_id="u1")) == (
        True,
        None,
    )
    # Same user within 1.0s -> rate limited
    now[0] = 100.5
    assert hub.ingest(_make_event(event_id="e2", platform="youtube", platform_user_id="u1")) == (
        False,
        "rate_limited",
    )
    # Different platform or user -> allowed
    assert hub.ingest(_make_event(event_id="e3", platform="tiktok", platform_user_id="u1")) == (
        True,
        None,
    )
    # After 1.0s -> allowed again
    now[0] = 101.1
    assert hub.ingest(_make_event(event_id="e4", platform="youtube", platform_user_id="u1")) == (
        True,
        None,
    )


def test_banlist_blocks_and_unban_restores():
    hub = ChatIngestionHub(rate_limit_sec=0.0)
    hub.set_banned("youtube", "bad-user", True)

    assert hub.ingest(
        _make_event(event_id="b1", platform="youtube", platform_user_id="bad-user")
    ) == (False, "banned")
    # Same user ID on another platform is not banned
    assert hub.ingest(
        _make_event(event_id="b2", platform="web", platform_user_id="bad-user")
    ) == (True, None)

    hub.set_banned("youtube", "bad-user", False)
    assert hub.ingest(
        _make_event(event_id="b3", platform="youtube", platform_user_id="bad-user")
    ) == (True, None)

    hub.load_bans([("tiktok", "spammer")])
    assert hub.ingest(
        _make_event(event_id="b4", platform="tiktok", platform_user_id="spammer")
    ) == (False, "banned")


class _FlakyMockAdapter(ChatAdapter):
    platform = "youtube"

    def __init__(self) -> None:
        self.calls = 0
        self.seen_configs: list[dict[str, Any]] = []

    async def listen(
        self, config: dict[str, Any], stop_event: asyncio.Event
    ) -> AsyncIterator[NormalizedChatEvent]:
        self.calls += 1
        self.seen_configs.append(dict(config))
        if config.get("fail_once") and self.calls == 1:
            raise ConnectionError("transient network failure")
        yield _make_event(
            event_id=f"mock-{self.calls}-{config.get('video_id', 'v')}",
            platform="youtube",
            platform_user_id="yt-1",
            username="StreamerFan",
            text=f"hi {config.get('video_id', 'v')}",
        )
        await stop_event.wait()


async def test_supervises_failing_adapter_with_backoff_and_hotswap():
    hub = ChatIngestionHub(rate_limit_sec=0.0, backoff_schedule=(0.02, 0.05))
    adapter = _FlakyMockAdapter()
    hub.register_adapter("youtube", adapter)

    status = await hub.configure_adapter("youtube", {"video_id": "v1", "fail_once": True})
    assert isinstance(status, AdapterRuntimeStatus)

    # First attempt fails -> enters reconnecting, then succeeds on retry
    await asyncio.sleep(0.01)
    reconnecting_or_connected = hub.get_statuses()["youtube"]
    assert reconnecting_or_connected.state in {"connecting", "reconnecting", "connected"}

    # Wait for retry to succeed and deliver event
    event = await asyncio.wait_for(hub.queue.get(), timeout=1.0)
    assert event.text == "hi v1"
    assert hub.get_statuses()["youtube"].state == "connected"

    # Hot-swap config without stopping the hub
    await hub.configure_adapter("youtube", {"video_id": "v2", "fail_once": False})
    event2 = await asyncio.wait_for(hub.queue.get(), timeout=1.0)
    assert event2.text == "hi v2"

    stopped = await hub.stop_adapter("youtube")
    assert stopped.state == "stopped"
    await hub.stop_all()


async def test_optional_youtube_and_tiktok_adapters_report_clean_error_without_crashing():
    hub = ChatIngestionHub(rate_limit_sec=0.0, backoff_schedule=(0.05,))
    hub.register_adapter("youtube", YouTubeChatAdapter())
    hub.register_adapter("tiktok", TikTokChatAdapter())

    await hub.configure_adapter("youtube", {"video_id": "abc123"})
    await hub.configure_adapter("tiktok", {"unique_id": "someuser"})

    await asyncio.sleep(0.03)
    statuses = hub.get_statuses()
    assert statuses["youtube"].state == "error"
    assert statuses["youtube"].error is not None
    assert statuses["tiktok"].state == "error"
    assert statuses["tiktok"].error is not None

    await hub.stop_all()


class _PermanentErrorAdapter(ChatAdapter):
    platform = "youtube"

    def __init__(self) -> None:
        self.calls = 0

    async def listen(
        self, config: dict[str, Any], stop_event: asyncio.Event
    ) -> AsyncIterator[NormalizedChatEvent]:
        self.calls += 1
        raise ValueError("missing API key")
        yield  # pragma: no cover


async def test_permanent_adapter_error_sets_error_state_without_retrying():
    hub = ChatIngestionHub(rate_limit_sec=0.0, backoff_schedule=(0.01,))
    adapter = _PermanentErrorAdapter()
    hub.register_adapter("youtube", adapter)

    await hub.configure_adapter("youtube", {"video_id": "v1"})
    await asyncio.sleep(0.05)

    status = hub.get_statuses()["youtube"]
    assert status.state == "error"
    assert status.error == "missing API key"
    assert adapter.calls == 1

    await hub.stop_all()


def test_forbidden_word_filter_blocks_text_and_handles_accents_and_leet():
    hub = ChatIngestionHub(
        rate_limit_sec=0.0,
        forbidden_words=("encule", "spamword"),
    )

    ok, reason = hub.ingest(_make_event(event_id="f1", text="sale enculé"))
    assert ok is False
    assert reason == "forbidden_content"

    ok, reason = hub.ingest(_make_event(event_id="f2", text="stop sp4mword now"))
    assert ok is False
    assert reason == "forbidden_content"

    # Word boundary prevents substring false positive
    ok, reason = hub.ingest(_make_event(event_id="f3", text="my spamwording is fine"))
    assert ok is True
    assert reason is None
    assert hub.queue.get_nowait().text == "my spamwording is fine"

    # Forbidden username is reset to Player instead of crashing
    ok, reason = hub.ingest(_make_event(event_id="f4", username="encule123", text="hello"))
    assert ok is True
    assert reason is None
    # Note: encule123 has digits attached so word boundary doesn't match; exact token does:
    ok, reason = hub.ingest(_make_event(event_id="f5", username="encule 42", text="hello again"))
    assert ok is True
    _ = hub.queue.get_nowait()
    assert hub.queue.get_nowait().username == "Player"


class _OutboundMockAdapter(ChatAdapter):
    platform = "youtube"

    def __init__(self) -> None:
        self.sent: list[tuple[str, dict[str, Any]]] = []

    async def listen(
        self, config: dict[str, Any], stop_event: asyncio.Event
    ) -> AsyncIterator[NormalizedChatEvent]:
        await stop_event.wait()
        if False:  # pragma: no cover
            yield

    async def send_message(
        self, text: str, config: dict[str, Any]
    ) -> tuple[bool, str | None]:
        self.sent.append((text, config))
        return True, "delivered"


async def test_send_to_platforms_routes_to_active_adapters_and_reports_unsupported():
    hub = ChatIngestionHub(rate_limit_sec=0.0)
    yt = _OutboundMockAdapter()
    tt = TikTokChatAdapter()
    hub.register_adapter("youtube", yt)
    hub.register_adapter("tiktok", tt)

    # Stopped adapters report adapter_stopped
    stopped_res = await hub.send_to_platforms("hi", platforms=["youtube"])
    assert stopped_res["youtube"] == (False, "adapter_stopped")

    await hub.configure_adapter("youtube", {"live_chat_id": "chat-123"})
    await hub.configure_adapter("tiktok", {"unique_id": "someuser"})
    await asyncio.sleep(0.02)

    results = await hub.send_to_platforms("<b>Hello chat!</b>", platforms=["youtube", "tiktok"])
    assert results["youtube"] == (True, "delivered")
    assert yt.sent == [("Hello chat!", {"live_chat_id": "chat-123"})]
    assert results["tiktok"][0] is False

    await hub.stop_all()
