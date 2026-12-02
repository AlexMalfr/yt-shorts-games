from contextlib import asynccontextmanager
import json
import logging
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.models import (
    StreamCreateRequest,
    StreamInfo,
    UnifiedChatMessage,
    WebSocketCommand,
    WebSocketEvent,
)
from app.services.stream_manager import stream_manager

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting Chat Aggregator PoC service...")
    yield
    logger.info("Shutting down Chat Aggregator PoC service, stopping active streams...")
    await stream_manager.stop_all()


app = FastAPI(
    title="Unified Live Stream Chat Aggregator",
    description="Ingest and unify live stream chats from YouTube and mock streams in real time.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

STATIC_DIR = Path(__file__).resolve().parent / "static"
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/", response_class=FileResponse)
async def serve_dashboard():
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Dashboard UI not found.")
    return FileResponse(index_path)


@app.get("/api/streams", response_model=list[StreamInfo])
async def list_streams():
    """List all currently managed live stream connections and their statuses."""
    return stream_manager.list_streams()


@app.post("/api/streams", response_model=StreamInfo)
async def create_stream(request: StreamCreateRequest):
    """Start listening to a live stream (e.g. YouTube channel handle, video ID, or mock)."""
    try:
        info = await stream_manager.start_stream(request)
        return info
    except Exception as ex:
        logger.error(f"Failed to start stream: {ex}")
        raise HTTPException(status_code=400, detail=str(ex))


@app.delete("/api/streams/{stream_id}")
async def stop_stream(stream_id: str):
    """Stop listening to an active stream and mark it ended."""
    stopped = await stream_manager.stop_stream(stream_id)
    if not stopped:
        raise HTTPException(status_code=404, detail=f"Stream '{stream_id}' not found.")
    return {"status": "stopped", "stream_id": stream_id}


@app.get("/api/streams/{stream_id}/messages", response_model=list[UnifiedChatMessage])
async def get_stream_messages(stream_id: str, limit: int = 100):
    """Fetch recent messages from the in-memory ring buffer for a given stream."""
    managed = stream_manager.get_stream(stream_id)
    if not managed:
        raise HTTPException(status_code=404, detail=f"Stream '{stream_id}' not found.")
    return stream_manager.get_messages(stream_id, limit=limit)


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    """WebSocket feed for real-time unified chat messages and bidirectional stream controls."""
    await websocket.accept()
    stream_manager.add_subscriber(websocket, stream_ids={"*"})

    try:
        # Send initial list of all active streams and their recent ring buffer messages
        active_streams = stream_manager.list_streams()
        await websocket.send_text(
            WebSocketEvent(
                event="stream_list",
                data=[s.model_dump(mode="json") for s in active_streams],
            ).model_dump_json()
        )

        for s in active_streams:
            recent_msgs = stream_manager.get_messages(s.stream_id, limit=settings.ring_buffer_size)
            if recent_msgs:
                await websocket.send_text(
                    WebSocketEvent(
                        event="history",
                        stream_id=s.stream_id,
                        data=[m.model_dump(mode="json") for m in recent_msgs],
                    ).model_dump_json()
                )

        while True:
            text = await websocket.receive_text()
            try:
                raw_cmd = json.loads(text)
                cmd = WebSocketCommand(**raw_cmd)
            except Exception as e:
                await websocket.send_text(
                    WebSocketEvent(event="error", data={"message": f"Invalid command payload: {e}"}).model_dump_json()
                )
                continue

            if cmd.action == "ping":
                await websocket.send_text(WebSocketEvent(event="pong", data={"time": "ok"}).model_dump_json())

            elif cmd.action == "list_streams":
                streams = stream_manager.list_streams()
                await websocket.send_text(
                    WebSocketEvent(
                        event="stream_list",
                        data=[s.model_dump(mode="json") for s in streams],
                    ).model_dump_json()
                )

            elif cmd.action == "subscribe":
                # If command provides platform or stream_id, handle subscription
                if cmd.stream_id:
                    # Update client subscriptions
                    current_subs = stream_manager.subscribers.get(websocket, set())
                    current_subs.discard("*")
                    current_subs.add(cmd.stream_id)
                    stream_manager.update_subscriptions(websocket, current_subs)

                    # Send recent history for this stream
                    msgs = stream_manager.get_messages(cmd.stream_id)
                    await websocket.send_text(
                        WebSocketEvent(
                            event="history",
                            stream_id=cmd.stream_id,
                            data=[m.model_dump(mode="json") for m in msgs],
                        ).model_dump_json()
                    )
                elif cmd.platform:
                    # Start a new stream and subscribe to it
                    req = StreamCreateRequest(
                        platform=cmd.platform,
                        channel=cmd.channel,
                        video_id=cmd.video_id,
                        live_chat_id=cmd.live_chat_id,
                    )
                    info = await stream_manager.start_stream(req)
                    current_subs = stream_manager.subscribers.get(websocket, set())
                    current_subs.add(info.stream_id)
                    stream_manager.update_subscriptions(websocket, current_subs)

            elif cmd.action == "unsubscribe":
                if cmd.stream_id:
                    current_subs = stream_manager.subscribers.get(websocket, set())
                    current_subs.discard(cmd.stream_id)
                    stream_manager.update_subscriptions(websocket, current_subs)

            elif cmd.action == "stop_stream":
                if cmd.stream_id:
                    await stream_manager.stop_stream(cmd.stream_id)

    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected.")
    finally:
        stream_manager.remove_subscriber(websocket)
