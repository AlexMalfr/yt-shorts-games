import asyncio
import json
import pytest
from httpx import ASGITransport, AsyncClient
from starlette.testclient import TestClient

from app.main import app
from app.services.stream_manager import stream_manager


@pytest.fixture(autouse=True)
async def cleanup_streams():
    await stream_manager.stop_all()
    stream_manager.active_streams.clear()
    yield
    await stream_manager.stop_all()
    stream_manager.active_streams.clear()


@pytest.mark.asyncio
async def test_rest_api_lifecycle():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        # 1. Start mock stream
        resp = await ac.post(
            "/api/streams",
            json={"platform": "mock", "channel": "MockTestChannel", "interval_seconds": 0.3},
        )
        assert resp.status_code == 200
        data = resp.json()
        stream_id = data["stream_id"]
        assert data["platform"] == "mock"
        assert data["status"] in ("connecting", "live")

        # 2. Wait a brief moment for messages to generate
        await asyncio.sleep(0.7)

        # 3. Check messages endpoint
        msg_resp = await ac.get(f"/api/streams/{stream_id}/messages")
        assert msg_resp.status_code == 200
        msgs = msg_resp.json()
        assert len(msgs) >= 1
        assert msgs[0]["stream_id"] == stream_id
        assert msgs[0]["platform"] == "mock"

        # 4. Stop stream
        del_resp = await ac.delete(f"/api/streams/{stream_id}")
        assert del_resp.status_code == 200
        assert del_resp.json()["status"] == "stopped"


def test_websocket_feed_and_commands():
    client = TestClient(app)
    with client.websocket_connect("/ws") as ws:
        # First event is stream_list
        init_event = ws.receive_json()
        assert init_event["event"] == "stream_list"

        # Send ping command
        ws.send_json({"action": "ping"})

        # Collect events until we get pong
        pong_received = False
        for _ in range(5):
            evt = ws.receive_json()
            if evt["event"] == "pong":
                pong_received = True
                break
        assert pong_received, "Expected pong event"

        # Subscribe to a new mock stream via WebSocket
        ws.send_json({
            "action": "subscribe",
            "platform": "mock",
            "channel": "WSTestChannel",
        })

        # Wait for messages over WebSocket
        received_types = []
        for _ in range(5):
            evt = ws.receive_json()
            received_types.append(evt["event"])
            if evt["event"] == "message":
                msg = evt["data"]
                assert msg["platform"] == "mock"
                assert "content" in msg
                assert "author" in msg

        assert "stream_status" in received_types or "message" in received_types
