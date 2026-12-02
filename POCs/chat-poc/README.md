# Unified Live Stream Chat Aggregator PoC

A Python and FastAPI Proof of Concept (PoC) that aggregates live stream chat messages across multiple streaming platforms, normalizes them into a single unified JSON schema, and delivers them with low latency to clients via WebSockets and REST.

The PoC implements:
- **YouTube Live Chat Provider**:
  - Automatically resolves channel handles (`@handle`), Channel IDs (`UC...`), or Video IDs via YouTube Data API v3 (`channels.list`, `search.list`, `videos.list`).
  - Supports direct `live_chat_id` override to avoid API quota usage.
  - Ingests chat messages in real time using the official low-latency gRPC streaming method (`youtube.api.v3.V3DataLiveChatMessageService/StreamList`).
  - Handles reconnection tokens (`next_page_token`) and message deduplication.
  - Normalizes text messages, SuperChats, SuperStickers, memberships, milestones, and author badges.
- **TikTok Live Provider (`TikTokLive`)**:
  - Connects to TikTok live streams using [isaackogan/TikTokLive](https://github.com/isaackogan/TikTokLive) by username or unique ID (e.g. `@username`).
  - Ingests real-time Webcast events: comments, gifts/diamonds, memberships/subscriptions, and emotes.
  - Normalizes gifts into `MonetaryDetails` with diamond counts and repeat quantities.
  - Extracts author avatars and badges (moderators, subscribers, verified users).
- **Mock Simulator Provider**:
  - Emulates realistic live chat activity, SuperChats/donations, memberships, and role badges.
  - Enables full end-to-end testing and frontend development offline or without an API key.
- **In-Memory Ring Buffer**:
  - Retains the last $N$ (default: 100) messages per stream so newly connected WebSocket clients receive recent context immediately upon connection.
- **Real-Time Web Dashboard**:
  - Single-page application served at `GET /` featuring dark mode, stream controls, live message feed, and a live Unified JSON inspector.

---

## Unified Chat Schema

Every message from any platform is normalized to the following `UnifiedChatMessage` schema:

```json
{
  "id": "yt-msg-12345",
  "platform": "youtube",
  "stream_id": "youtube-a1b2c3d4",
  "channel_identifier": "@LofiGirl",
  "timestamp": "2026-11-04T10:15:30.000Z",
  "message_type": "monetary",
  "content": "Love the stream! ☕",
  "author": {
    "id": "UC1234567890",
    "display_name": "GenerousViewer",
    "avatar_url": "https://...",
    "roles": ["member", "moderator"],
    "badges": ["MODERATOR", "MEMBER"]
  },
  "monetary": {
    "amount": 25.0,
    "amount_micros": 25000000,
    "currency": "EUR",
    "formatted_amount": "€25.00",
    "tier": 3
  },
  "raw_payload": { ... }
}
```

---

## Setup & Running

### 1. Requirements
- Python 3.11+
- Virtual environment (`.venv`)

### 2. Configuration
Copy the example environment configuration:
```bash
cp .env.example .env
```

If connecting to real YouTube live streams, set your Google Cloud API key:
```env
YOUTUBE_API_KEY=AIzaSy...
```

### 3. Run the Server
```bash
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

Open `http://localhost:8000` in your browser to access the live dashboard.

---

## API & WebSocket Reference

### REST Endpoints
- `GET /`: Web UI Dashboard
- `GET /api/streams`: List active streams and their status
- `POST /api/streams`: Start listening to a stream
  ```json
  // Option A: Start a mock stream (no API key needed)
  {
    "platform": "mock",
    "channel": "MyMockStream",
    "interval_seconds": 1.2
  }

  // Option B: YouTube with Channel Handle
  {
    "platform": "youtube",
    "channel": "@LofiGirl"
  }

  // Option C: YouTube with Video ID (saves search.list quota)
  {
    "platform": "youtube",
    "video_id": "jfKfPfyJRdk"
  }

  // Option D: YouTube direct live_chat_id
  {
    "platform": "youtube",
    "live_chat_id": "Cg0KC2pmS2ZQZnlKUmRr..."
  },

  // Option E: TikTok Live with Username/Handle
  {
    "platform": "tiktok",
    "channel": "@username"
  }
  ```
- `DELETE /api/streams/{stream_id}`: Stop listening to a stream
- `GET /api/streams/{stream_id}/messages`: Retrieve ring-buffered messages

### WebSocket Feed (`/ws`)
Connect via `ws://localhost:8000/ws`.

**Client Commands (Bidirectional):**
- Subscribe: `{"action": "subscribe", "stream_id": "..."}` or `{"action": "subscribe", "platform": "mock", "channel": "Demo"}`
- Unsubscribe: `{"action": "unsubscribe", "stream_id": "..."}`
- Stop stream: `{"action": "stop_stream", "stream_id": "..."}`
- List streams: `{"action": "list_streams"}`
- Ping: `{"action": "ping"}`

**Server Events:**
- `{"event": "stream_list", "data": [...]}`
- `{"event": "stream_status", "stream_id": "...", "data": {...}}`
- `{"event": "history", "stream_id": "...", "data": [...]}`
- `{"event": "message", "stream_id": "...", "data": { UnifiedChatMessage }}`

---

## Running Automated Tests

Run the full pytest suite:
```bash
.venv/bin/pytest -v
```
