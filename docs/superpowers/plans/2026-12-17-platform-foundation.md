# Platform Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the complete automated vertical-live game platform foundation — SQLite WAL/Alembic persistence, Python & TypeScript Game SDK, 10 Hz `SessionOrchestrator`, multi-chat `ChatIngestionHub` + bot simulator, REST/Admin/WebSocket APIs, Hyper Arcade `/stream` 1080×1920 Canvas, `/play`, unified `/admin`, `/leaderboard`, and `/profile/:id` — validated end-to-end by two demo games (`tug_of_war` team mode and `quick_guess` solo mode).

**Architecture:** Modular FastAPI `asyncio` monolith (`--workers 1`) running a 10 Hz session state machine with in-memory match state and single-transaction SQLite WAL persistence at `RESULTS`, connected via WebSockets (`/ws/stream`, `/ws/play`) to a strict TypeScript React 19 SPA sharing a 1080×1080 Canvas 2D game renderer across `/stream` and `/play`. Existing RTMP administration (`backend/app/stream_admin.py`) and capture contract (`streamer/src/capture.ts`) are preserved untouched.

**Tech Stack:** Python 3.12+ (FastAPI, Pydantic v2, SQLAlchemy 2.0, Alembic, SQLite WAL, pytest, pytest-asyncio, httpx), React 19, Vite 8, TypeScript strict, oxlint (`--deny-warnings`), `react-router-dom`, CSS Modules, `@phosphor-icons/react`, `@fontsource/titan-one`, `@fontsource/outfit`, `qrcode`.

**Specs:**
- `PRODUCT.md`
- `DESIGN.md`
- `GAME_SDK.md`

## Global Constraints

- **Specs are authoritative**: `PRODUCT.md`, `DESIGN.md`, `GAME_SDK.md` at repo root.
- **Preserve `streamer/` capture contract**: `/stream` MUST immediately mount `<canvas data-stream-canvas width="1080" height="1920">` on first render (never behind a loading spinner) and listen for `window` `broadcastaudio` CustomEvent (`detail: { context, destination }`).
- **Preserve RTMP stream admin**: `backend/app/stream_admin.py` (`/api/admin/streams*`, `/internal/streamer/*`), `StreamDestination` model, and `backend/tests/test_stream_admin.py` MUST stay 100% passing.
- **Security**: Constant-time `secrets.compare_digest` Bearer auth (`ADMIN_TOKEN`, HTTP 503 if unset), `Cache-Control: no-store` on admin endpoints, no `dangerouslySetInnerHTML`, usernames ≤ 24 chars & chat ≤ 200 chars sanitized, remove legacy unauthenticated `POST /api/commands`.
- **Bots never in DB**: `platform == "bot"` players are strictly in-memory; never inserted into `players` or `match_participants`. Matches with simulator active default to `unranked=True` (no global points/wins added to humans).
- **Frontend strictness**: `tsconfig.app.json` (`strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`, `erasableSyntaxOnly`) and `.oxlintrc.json` (`oxlint --deny-warnings`, `no-explicit-any`, `no-non-null-assertion`, `import/no-unassigned-import` — use explicit `registerAllGames()` instead of bare side-effect imports).
- **Hyper Arcade Design System**: Tokens in `frontend/src/styles/theme.css` matching `DESIGN.md` §9.3 (`#0A1016`, `#112430`, `#FFFDF5`, `#C6FF00`, `#FF29B8`, `#00EFFF`, `#2D5BFF`, `#FFE600`, `#FF7900`, `#FF405D`), local WOFF2 fonts via `@fontsource/titan-one` and `@fontsource/outfit` with `document.fonts.ready` before Canvas text redraw, `prefers-reduced-motion`, mobile safe zones (~200 px bottom, right margin) on `/stream`.
- **Python environment**: Always run backend commands with `backend/.venv/bin/python` (e.g. `backend/.venv/bin/python -m pytest`).

## Review Focus

1. **LIST → ALPHA_SPLIT mid-match (Task 3)**: When the 21st player joins mid-match, the 20 already-assigned players MUST keep their current teams; only newly joining players use the median alphabetical pivot rule.
2. **Bot & unranked isolation (Task 3)**: `platform == "bot"` players never enter `players` or `match_participants`; when `unranked=True`, `RESULTS` still shows the podium/summary, and a `Match` row may be recorded or flagged unranked, while human `total_points`, `games_played`, `games_won` MUST NOT increase.
3. **GameModule exception isolation (Task 5)**: Exceptions raised in `setup()`, `on_tick()`, or `@command` handlers are caught and logged without crashing `SessionOrchestrator` or freezing `/stream`.
4. **`/ws/play` resilience & session continuity (Task 6)**: Malformed JSON, messages sent before `hello`, or texts > 200 chars return a clean feedback/error without crashing; reconnecting with the same `session_id` restores the player's team and match score.
5. **Immediate `<canvas data-stream-canvas>` mount on `/stream` (Task 9)**: `<canvas data-stream-canvas width={1080} height={1920}>` is rendered on the very first paint (never gated on WS connection or `document.fonts.ready`).

---

### Task 1: SQLite WAL, Alembic & ORM Models

**Files:**
- Modify: `backend/requirements.txt`, `backend/requirements-dev.txt`, `backend/pytest.ini`, `backend/app/config.py`, `backend/app/database.py`, `backend/app/models.py`
- Create: `backend/alembic.ini`, `backend/alembic/env.py`, `backend/alembic/script.py.mako`, `backend/alembic/versions/0001_platform_foundation.py`
- Test: `backend/tests/test_models_and_migrations.py`

**Interfaces:**
- Produces:
  - `backend/app/config.py`: `Settings` with `public_base_url: str = "http://localhost:5173"`, `team_list_threshold: int = 20`, `chat_rate_limit_sec: float = 1.0`, `intermission_duration_sec: float = 10.0`, `results_duration_sec: float = 10.0`, `tiebreaker_duration_sec: float = 12.0`, `tick_rate_hz: int = 10`, `target_player_count: int = 0`, `youtube_api_key: SecretStr | None = None` (keeping all existing fields `database_url`, `cors_origins`, `admin_token`, `streamer_token`, `stream_credential_key`).
  - `backend/app/database.py`: `configure_sqlite_pragmas(db_engine)` + event listener setting `PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=5000`, `PRAGMA foreign_keys=ON` for SQLite engines; keeps `engine`, `SessionLocal`, `Base`, `get_db`.
  - `backend/app/models.py`: ORM models `Player`, `Match`, `MatchParticipant` matching `DESIGN.md` §5 (`players`: `id`, `platform`, `platform_user_id`, `username`, `avatar_url`, `total_points`, `games_played`, `games_won`, `is_banned`, `created_at`, `last_seen_at`, `UNIQUE(platform, platform_user_id)`, index on `total_points DESC`; `matches`: `id`, `game_id`, `mode`, `winner_label`, `had_tiebreaker`, `player_count`, `unranked`, `started_at`, `ended_at`, `summary_json`; `match_participants`: `id`, `match_id` FK `matches.id`, `player_id` FK `players.id`, `team`, `game_score`, `points_awarded`, `is_winner`, index on `(player_id, match_id)`) AND preserves `StreamDestination` untouched.

- [ ] **Step 1: Update dependencies & pytest config**
  Add `alembic>=1.14` and `httpx>=0.28` to `backend/requirements.txt`, add `pytest-asyncio>=0.24` to `backend/requirements-dev.txt`, and set `asyncio_mode = auto` in `backend/pytest.ini`. Install via `backend/.venv/bin/python -m pip install -r backend/requirements.txt -r backend/requirements-dev.txt`.
- [ ] **Step 2: Write failing tests in `backend/tests/test_models_and_migrations.py`**
  Test:
  - `test_sqlite_wal_and_foreign_keys`: creates a temp SQLite file engine using `configure_sqlite_pragmas`, queries `PRAGMA journal_mode` (`"wal"`) and `PRAGMA foreign_keys` (`1`).
  - `test_alembic_upgrade_creates_tables`: runs `alembic upgrade head` against a temp SQLite URL and verifies tables `players`, `matches`, `match_participants`, `stream_destinations` exist.
  - `test_player_unique_platform_user_id`: inserting duplicate `(platform, platform_user_id)` raises `IntegrityError`.
  - `test_match_participant_fk_enforced`: inserting `MatchParticipant` with non-existent `match_id` raises `IntegrityError`.
- [ ] **Step 3: Run tests to verify failure**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_models_and_migrations.py -v`
  Expected: FAIL (models/alembic not yet implemented).
- [ ] **Step 4: Implement `config.py`, `database.py`, `models.py`, and Alembic setup**
  Configure `backend/alembic.ini` (`script_location = alembic`), `backend/alembic/env.py` (`render_as_batch=True`, uses `settings.database_url` and `Base.metadata`), and initial migration `0001_platform_foundation.py`.
- [ ] **Step 5: Run tests to verify pass (including existing `test_stream_admin.py`)**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_models_and_migrations.py backend/tests/test_stream_admin.py -v`
  Expected: PASS (all tests green).
- [ ] **Step 6: Commit**
  `git add backend/ && git commit -m "feat(backend): add platform ORM models, SQLite WAL pragmas and Alembic setup"`

---

### Task 2: Backend Game SDK, `CommandRouter`, `GameRegistry` & 2 Demo Games

**Files:**
- Create: `backend/app/games/__init__.py`, `backend/app/games/sdk.py`, `backend/app/games/base.py`, `backend/app/games/router.py`, `backend/app/games/registry.py`, `backend/app/games/demo/__init__.py`, `backend/app/games/demo/tug_of_war.py`, `backend/app/games/demo/quick_guess.py`
- Test: `backend/tests/test_game_sdk.py`

**Interfaces:**
- Produces:
  - `backend/app/games/sdk.py` (re-exported by `backend/app/games/base.py`): `Platform`, `TeamId`, `GameMode`, `ActivePlayer`, `TeamDefinition`, `TeamsConfig`, `CommandSpec`, `ActionFeedback`, `TeamView`, `GameContext`, `SetupContext`, `CommandContext`, `GameResult`, `GameModule`, `GreedyStr` (`Annotated[str, ...]`), `command(...)`, `fallback_handler(...)` matching `GAME_SDK.md` §§2–3 verbatim.
  - `backend/app/games/router.py`: `CommandRouter(module: GameModule, clock: Callable[[], float] = monotonic)` with:
    - `dispatch(player: ActivePlayer, game_ctx: GameContext, raw_text: str) -> tuple[ActionFeedback, CommandSpec | None]`
    - `remaining_cooldowns_ms(player_key: str) -> dict[str, int]`
  - `backend/app/games/registry.py`: `GameRegistry`, global `default_registry`, `@register_game` decorator, `list_games() -> list[dict[str, Any]]`, `create(game_id: str) -> GameModule`, `next_game_id() -> str`, `set_pool(game_ids: list[str])`, `set_queue(game_ids: list[str])`, `get_state() -> dict[str, Any]`.
  - Demo games registered via `@register_game`: `TugOfWarGame` (`game_id="tug_of_war"`, `mode="team"`, `duration_sec=45`, `GAME_SDK.md` §5) and `QuickGuessGame` (`game_id="quick_guess"`, `mode="solo"`, `duration_sec=45`, target secret word/number or quick math prompt with `@fallback_handler` + `get_player_state`).

- [ ] **Step 1: Write failing tests in `backend/tests/test_game_sdk.py`**
  Cover:
  - `TugOfWarGame.get_commands()` and `QuickGuessGame.get_commands()` return expected `CommandSpec` lists.
  - Routing priority: named `@command` (`!pull 2`, case-insensitive `!PULL`, alias `!p 3`) > `@command(pattern=...)` (declaration order) > `@fallback_handler`.
  - Team guard: `@command(..., team="team_a")` rejects `team_b` player with `ActionFeedback(accepted=False, reason="wrong_team")`.
  - Cooldown guard: second call within `cooldown_sec` returns `accepted=False, reason="cooldown"`, and `remaining_cooldowns_ms(player_key)` returns positive ms; if handler returns `accepted=False` or args fail validation (`reason="invalid_args"`), cooldown is NOT consumed.
  - Typed argument parsing via `pydantic.TypeAdapter`: `int`, `float`, `Literal`, default optional parameters, and `GreedyStr` capturing remaining words.
  - `TugOfWarGame` unit test (moves `position`, triggers early end on `abs(position) >= 100`, returns `GameResult(winner_team=...)`).
  - `QuickGuessGame` unit test (free-text `@fallback_handler` scores correct guesses, updates `get_player_state`, returns `GameResult(winner_player_keys=..., scores_by_player=...)`).
  - `GameRegistry` rotation: `set_pool`, `set_queue` overrides next pick, `next_game_id()` cycles cleanly.
- [ ] **Step 2: Run tests to verify failure**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_game_sdk.py -v`
  Expected: FAIL.
- [ ] **Step 3: Implement SDK, router, registry, and both demo games**
  Note: Ensure `backend/app/games/demo/__init__.py` imports `tug_of_war` and `quick_guess`, and `registry.py` provides `discover_builtin_games()` (or imports `demo`) so both games are always registered.
- [ ] **Step 4: Run tests to verify pass**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_game_sdk.py -v`
  Expected: PASS.
- [ ] **Step 5: Commit**
  `git add backend/app/games/ backend/tests/test_game_sdk.py && git commit -m "feat(backend): implement Game SDK, CommandRouter, GameRegistry and demo games"`

---

### Task 3: `TeamManager`, `TieBreaker` & `ScoringService`

**Files:**
- Create: `backend/app/engine/__init__.py`, `backend/app/engine/teams.py`, `backend/app/engine/tiebreaker.py`, `backend/app/engine/scoring.py`
- Test: `backend/tests/test_teams.py`, `backend/tests/test_tiebreaker.py`, `backend/tests/test_scoring.py`

**Interfaces:**
- Consumes: `ActivePlayer`, `TeamId`, `TeamsConfig`, `GameMode`, `GameResult` (Task 2); `Player`, `Match`, `MatchParticipant`, `SessionLocal` (Task 1).
- Produces:
  - `backend/app/engine/teams.py`: `TeamManager(config: TeamsConfig, threshold: int = 20, allow_manual: bool = True)` implementing `TeamView` (`get_team`, `get_members`, `count`) plus:
    - `assign_player(player: ActivePlayer) -> TeamId`
    - `try_switch(player: ActivePlayer, target_team: TeamId) -> tuple[bool, str | None]`
    - `try_handle_team_command(player: ActivePlayer, raw_text: str) -> tuple[bool, TeamId | None, str | None]` (handles `!team1`, `!team2`, and `config.team_a.aliases` / `config.team_b.aliases`)
    - `to_payload() -> dict[str, Any]` (matches `TeamsPayload` in `GAME_SDK.md` §4: `strategy: "LIST" | "ALPHA_SPLIT"`, `team_a`, `team_b`, `members_preview` populated in `LIST` mode and empty in `ALPHA_SPLIT`).
  - `backend/app/engine/tiebreaker.py`: `TieBreaker(mode: GameMode, contenders: list[str], duration_sec: float = 12.0)` with `register_action(player: ActivePlayer) -> bool`, `tick(dt: float) -> bool`, `resolve() -> GameResult`, `get_public_state() -> dict[str, Any]`.
  - `backend/app/engine/scoring.py`: `ScoringService(session_factory=SessionLocal)` with:
    - `compute_awards(mode: GameMode, result: GameResult, players: dict[str, ActivePlayer], active_action_keys: set[str]) -> dict[str, tuple[int, bool]]` (`player_key -> (points_awarded, is_winner)`)
    - `commit_match(game_id: str, mode: GameMode, result: GameResult, players: dict[str, ActivePlayer], active_action_keys: set[str], started_at: datetime, ended_at: datetime, had_tiebreaker: bool, unranked: bool) -> dict[str, Any]`

- [ ] **Step 1: Write failing tests (`test_teams.py`, `test_tiebreaker.py`, `test_scoring.py`)**
  - `test_teams.py`:
    - Balanced round-robin assignment for ≤ 20 players (`LIST` mode, `members_preview` populated).
    - **Review Focus #1**: When 21st player arrives mid-match, strategy switches to `ALPHA_SPLIT` with median pivot letter (`rule` like `"0–M"`/`"A–M"` and `"N–Z"`), **all 20 previously assigned players retain their exact teams**, and 22nd+ players are assigned by the pivot rule.
    - Manual switch (`!team1`/`!team2`/custom alias) succeeds when balanced and fails when team diff exceeds `max(2, int(total * 0.2))` or `allow_manual=False`.
  - `test_tiebreaker.py`:
    - Team Hype Rush counts actions for `team_a` vs `team_b`, finishes on timer, declares winner.
    - Solo Hype Rush only counts actions from `contenders` (ignores non-tied players), deterministic winner on tie (0-0 picks first contender or declared tiebreaker resolution).
  - `test_scoring.py`:
    - Team win: active participants `+10` + `+50` if on winning team (`+25` on `is_tie=True`).
    - Solo podium: `+10` active + `+100` (1st), `+70` (2nd), `+50` (3rd), `+30` (top 25% outside top 3).
    - **Review Focus #2**: Players with `platform == "bot"` are NEVER inserted into `players` or `match_participants` tables. When `unranked=True`, human `total_points`, `games_played`, `games_won` are NOT incremented (even if a `Match` summary row is created with `unranked=True`).
- [ ] **Step 2: Run tests to verify failure**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_teams.py backend/tests/test_tiebreaker.py backend/tests/test_scoring.py -v`
  Expected: FAIL.
- [ ] **Step 3: Implement `teams.py`, `tiebreaker.py`, and `scoring.py`**
- [ ] **Step 4: Run tests to verify pass**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_teams.py backend/tests/test_tiebreaker.py backend/tests/test_scoring.py -v`
  Expected: PASS.
- [ ] **Step 5: Commit**
  `git add backend/app/engine/ backend/tests/test_teams.py backend/tests/test_tiebreaker.py backend/tests/test_scoring.py && git commit -m "feat(backend): add hybrid TeamManager, Hype Rush TieBreaker and ScoringService"`

---

### Task 4: `ChatIngestionHub`, `WebChatAdapter`, `BotSimulator` & YouTube/TikTok Adapters

**Files:**
- Create: `backend/app/chat/__init__.py`, `backend/app/chat/base.py`, `backend/app/chat/hub.py`, `backend/app/chat/web.py`, `backend/app/chat/simulator.py`, `backend/app/chat/youtube.py`, `backend/app/chat/tiktok.py`
- Test: `backend/tests/test_chat_hub.py`, `backend/tests/test_bot_simulator.py`

**Interfaces:**
- Consumes: `Platform`, `CommandSpec` (Task 2); `Player` (Task 1); `settings` (Task 1).
- Produces:
  - `backend/app/chat/base.py`: `NormalizedChatEvent` (`event_id`, `platform`, `platform_user_id`, `username`, `avatar_url`, `text`, `timestamp`), `AdapterState` (`"stopped" | "connecting" | "connected" | "reconnecting" | "error"`), `AdapterRuntimeStatus`, `ChatAdapter` ABC (`platform`, `listen(config, stop_event) -> AsyncIterator[NormalizedChatEvent]`).
  - `backend/app/chat/hub.py`: `ChatIngestionHub(rate_limit_sec=1.0, dedup_max=2000)` with `queue: asyncio.Queue[NormalizedChatEvent]`, `ingest(event) -> tuple[bool, str | None]`, `register_adapter(platform, adapter)`, `configure_adapter(platform, config) -> AdapterRuntimeStatus`, `stop_adapter(platform) -> AdapterRuntimeStatus`, `set_banned(platform, platform_user_id, banned)`, `load_bans(pairs)`, `get_statuses() -> dict[str, AdapterRuntimeStatus]`, `stop_all()`.
  - `backend/app/chat/web.py`: `WebChatAdapter` helper producing sanitized `NormalizedChatEvent` for `/ws/play` (`submit_message(player_id, username, avatar_url, text)`).
  - `backend/app/chat/simulator.py`: `BotSimulator(hub, context_provider)` with `configure(enabled: bool, count: int, rate_per_sec: float, unranked: bool)`, `inject_bots(count: int) -> list[NormalizedChatEvent]`, `status() -> dict[str, Any]`, `stop()`.
  - `backend/app/chat/youtube.py` & `tiktok.py`: adapted from `POCs/chat-poc/app/providers/` with lazy imports of `grpc`/`TikTokLive` so missing optional deps or missing API keys report clean adapter error status without crashing the server.

- [ ] **Step 1: Write failing tests in `test_chat_hub.py` and `test_bot_simulator.py`**
  - `test_chat_hub.py`:
    - Sanitizes HTML/control chars and truncates `username` (24 chars) and `text` (200 chars).
    - Deduplicates identical `event_id` within sliding window.
    - Rate-limits per `(platform, platform_user_id)` returning `(False, "rate_limited")`.
    - Enforces banlist (`set_banned(..., True)` drops events with `"banned"`, unbanning restores).
    - Supervises a failing mock `ChatAdapter` with backoff (`reconnecting` status) and supports hot-swap `configure_adapter` / `stop_adapter`.
  - `test_bot_simulator.py`:
    - Clamps `count` to `0..200`, generates `platform="bot"` events matching phase (`!ready` in `INTERMISSION`, valid command samples in `PLAYING`), respects `unranked` flag, stops cleanly.
- [ ] **Step 2: Run tests to verify failure**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_chat_hub.py backend/tests/test_bot_simulator.py -v`
  Expected: FAIL.
- [ ] **Step 3: Implement `base.py`, `hub.py`, `web.py`, `simulator.py`, `youtube.py`, `tiktok.py`**
- [ ] **Step 4: Run tests to verify pass**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_chat_hub.py backend/tests/test_bot_simulator.py -v`
  Expected: PASS.
- [ ] **Step 5: Commit**
  `git add backend/app/chat/ backend/tests/test_chat_hub.py backend/tests/test_bot_simulator.py && git commit -m "feat(backend): add ChatIngestionHub, BotSimulator and hot-swappable chat adapters"`

---

### Task 5: `Broadcaster` & `SessionOrchestrator` (10 Hz State Machine)

**Files:**
- Create: `backend/app/schemas/__init__.py`, `backend/app/schemas/protocol.py`, `backend/app/engine/broadcaster.py`, `backend/app/engine/orchestrator.py`
- Test: `backend/tests/test_orchestrator.py`

**Interfaces:**
- Consumes: `GameRegistry`, `CommandRouter`, `GameModule`, `ActivePlayer` (Task 2); `TeamManager`, `TieBreaker`, `ScoringService` (Task 3); `ChatIngestionHub`, `BotSimulator`, `NormalizedChatEvent` (Task 4); `settings` (Task 1).
- Produces:
  - `backend/app/schemas/protocol.py`: Pydantic models `CommandMeta`, `PlayerSummary`, `TeamSnapshot`, `TeamsPayload`, `FeedItem`, `GamePayload`, `MeState`, `StateUpdatePayload`, `ActionFeedbackPayload` matching `GAME_SDK.md` §4 and `DESIGN.md` §4.1.
  - `backend/app/engine/broadcaster.py`: `Broadcaster` managing `stream_clients: set[WebSocket]` and `play_clients: dict[WebSocket, str]` (`player_key`), `connect_stream`, `disconnect_stream`, `connect_play`, `disconnect_play`, `send_feedback(player_key, payload)`, `broadcast(base_payload_dict, me_builder)`.
  - `backend/app/engine/orchestrator.py`: `SessionOrchestrator(registry, hub, simulator, scoring, broadcaster, ...)` with:
    - `start()`, `stop()`, `step(dt: float)` (synchronous/async-safe deterministic step usable in tests!)
    - `process_event(event: NormalizedChatEvent) -> ActionFeedback | None`
    - `force_next_game(game_id: str | None = None)`, `set_rotation(pool: list[str] | None, queue: list[str] | None, target_player_count: int | None)`, `trigger_tiebreaker()`, `announce(message: str)`
    - `build_snapshot(player_key: str | None = None) -> dict[str, Any]`, `get_admin_status() -> dict[str, Any]`, `get_simulator_context() -> dict[str, Any]`
    - `register_web_player(session_id: str, username: str, avatar_seed: str) -> ActivePlayer` (looks up or restores active match membership on reconnect).

- [ ] **Step 1: Write failing tests in `backend/tests/test_orchestrator.py`**
  Cover:
  - `INTERMISSION`: `!ready` adds player to lobby, increments hype gauge, auto-fills bots up to `target_player_count` when timer expires, transitions to `PLAYING`.
  - `PLAYING`: runs `await setup()`, `on_start()`, drop-in player joining via valid command, `hide_from_feed=True` excludes command from `recent_feed`.
  - `TIEBREAKER`: triggered when `get_results().is_tie` is `True`, resolves into `RESULTS`.
  - `RESULTS`: commits match via `ScoringService`, exposes results summary for `results_duration_sec`, then rotates to next game.
  - **Review Focus #3**: A `GameModule` raising `RuntimeError` inside `setup()`, `on_tick()`, or `@command` is caught cleanly; the orchestrator does not raise and recovers cleanly.
  - Admin actions: `force_next_game("quick_guess")`, `trigger_tiebreaker()`, `announce("Hello")` appear in snapshot/toasts.
- [ ] **Step 2: Run tests to verify failure**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_orchestrator.py -v`
  Expected: FAIL.
- [ ] **Step 3: Implement `schemas/protocol.py`, `engine/broadcaster.py`, `engine/orchestrator.py`**
- [ ] **Step 4: Run tests to verify pass**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_orchestrator.py -v`
  Expected: PASS.
- [ ] **Step 5: Commit**
  `git add backend/app/schemas/ backend/app/engine/ backend/tests/test_orchestrator.py && git commit -m "feat(backend): implement SessionOrchestrator state machine and WebSocket Broadcaster"`

---

### Task 6: API REST, Admin, WebSockets (`/ws/stream`, `/ws/play`) & `main.py` Wiring

**Files:**
- Create: `backend/app/auth.py`, `backend/app/schemas/api.py`, `backend/app/api/__init__.py`, `backend/app/api/rest.py`, `backend/app/api/admin.py`, `backend/app/api/ws.py`
- Modify: `backend/app/stream_admin.py` (import `require_admin`, `require_worker`, `admin_bearer`, `worker_bearer` from `app.auth` while keeping all existing routes and OpenAPI schemas intact), `backend/app/main.py`
- Delete: `backend/app/api.py`, `backend/app/persistence.py`, `backend/app/game/__init__.py`, `backend/app/game/catalog.py`, `backend/app/game/commands.py`, `backend/app/game/director.py`, `backend/app/game/engine.py`, `backend/app/game/service.py`, `backend/tests/test_commands.py`, `backend/tests/test_engine.py`
- Test: `backend/tests/test_api_rest_admin_ws.py`

**Interfaces:**
- REST Public (`backend/app/api/rest.py`):
  - `GET /api/health` → `{ status, db_ok, adapters, phase, active_game }`
  - `GET /api/leaderboard?period=all|daily|weekly&limit=50&offset=0&q=` → `{ total, items: [...] }`
  - `GET /api/players/{player_id}` → profile + `rank` + computed `badges: list[dict]` + `recent_matches` (up to 20)
  - `GET /api/matches?limit=20` → list of recent matches
- REST Admin (`backend/app/api/admin.py`, `dependencies=[Depends(require_admin)]`, `Cache-Control: no-store`):
  - `GET /api/admin/status`
  - `POST /api/admin/next-game` (`{ game_id?: str }`)
  - `PUT /api/admin/rotation` (`{ pool?: list[str], queue?: list[str], target_player_count?: int }`)
  - `POST /api/admin/tiebreaker`
  - `POST /api/admin/announce` (`{ message: str }`)
  - `PUT /api/admin/adapters/{platform}` (`{ enabled: bool, video_id?: str, live_chat_id?: str, handle?: str, unique_id?: str }`)
  - `POST /api/admin/simulator` (`{ enabled: bool, count: int, rate_per_sec: float, unranked: bool }`)
  - `POST /api/admin/ban` (`{ platform: str, platform_user_id: str, banned: bool }`)
  - `GET /api/admin/bans`
- WebSockets (`backend/app/api/ws.py`):
  - `WS /ws/stream` (read-only; pushes initial `state_update` on connect)
  - `WS /ws/play` (handles `hello`, `chat`, `ready`, `update_profile`; sends `state_update` with `me` and `action_feedback`)

- [ ] **Step 1: Write failing tests in `backend/tests/test_api_rest_admin_ws.py`**
  Cover:
  - `GET /api/health` returns 200.
  - `GET /api/leaderboard` supports `period=all|daily|weekly`, `limit`, `offset`, `q` search, and excludes bots.
  - `GET /api/players/{id}` returns 404 for missing ID, and returns rank, badges, and recent matches for persisted player.
  - `GET /api/matches` returns recent matches.
  - Admin endpoints enforce `ADMIN_TOKEN` (401 missing/bad, 503 unset, `Cache-Control: no-store`) and work for `status`, `next-game`, `rotation`, `simulator`, `ban`, `bans`, `announce`, `adapters/youtube`.
  - Legacy `POST /api/commands` returns 404.
  - `WS /ws/stream` immediately receives `state_update`.
  - **Review Focus #4**: `WS /ws/play` handles `hello` → `ready` → `chat` with `me` payload; handles malformed JSON, message before `hello`, and >200 char chat gracefully without dropping the server; reconnecting with the same `session_id` preserves `team` and `score_in_match`.
- [ ] **Step 2: Run tests to verify failure**
  Run: `backend/.venv/bin/python -m pytest backend/tests/test_api_rest_admin_ws.py -v`
  Expected: FAIL.
- [ ] **Step 3: Implement `auth.py`, `schemas/api.py`, `api/{rest,admin,ws}.py`, update `stream_admin.py` & `main.py`, and remove legacy files**
- [ ] **Step 4: Run entire backend test suite**
  Run: `backend/.venv/bin/python -m pytest -v`
  Expected: 100% PASS (including `test_stream_admin.py`).
- [ ] **Step 5: Commit**
  `git add -A backend/ && git commit -m "feat(backend): wire REST, Admin and WebSocket endpoints and retire legacy demo"`

---

### Task 7: Hyper Arcade Theme, Frontend Game SDK & 2 Demo Clients

**Files:**
- Modify: `frontend/package.json`, `frontend/index.html`, `frontend/src/index.css`, `frontend/src/main.tsx`
- Create: `frontend/src/styles/theme.css`, `frontend/src/sdk/types.ts`, `frontend/src/sdk/registry.ts`, `frontend/src/sdk/canvas.ts`, `frontend/src/components/sdk/PlayerAvatar.tsx`, `frontend/src/components/sdk/PlayerAvatar.module.css`, `frontend/src/games/tugOfWar/index.tsx`, `frontend/src/games/quickGuess/index.tsx`, `frontend/src/games/index.ts`

**Interfaces:**
- Produces:
  - `frontend/src/styles/theme.css`: CSS tokens matching `DESIGN.md` §9.3 + Titan One / Outfit font variables + `prefers-reduced-motion` rules.
  - `frontend/src/sdk/types.ts`: Strict TS interfaces matching `GAME_SDK.md` §4 (`STAGE_SIZE = 1080`, `Phase`, `Platform`, `TeamId`, `GameMode`, `CommandMeta`, `PlayerSummary`, `TeamSnapshot`, `TeamsPayload`, `FeedItem`, `GamePayload`, `MeState`, `StateUpdatePayload`, `GameRenderFrame`, `GameCanvasRenderer`, `GameControlsProps`, `GameClientDefinition`, `ActionFeedbackPayload`).
  - `frontend/src/sdk/registry.ts`: `registerGame<TState, TPlayerState>(gameId, definition)`, `getGameClient(gameId)` (no `any` — uses `unknown` internally).
  - `frontend/src/sdk/canvas.ts`: `HYPER_ARCADE_THEME` constants + `drawPlayerAvatar(ctx, player, x, y, radius)` with `HTMLImageElement` cache, deterministic color/initials fallback, and team ring.
  - `frontend/src/components/sdk/PlayerAvatar.tsx`: React SVG/DOM avatar with deterministic fallback and optional team ring.
  - `frontend/src/games/index.ts`: `registerAllGames()` registering `"tug_of_war"` and `"quick_guess"` (invoked in `main.tsx`).

- [ ] **Step 1: Install frontend packages**
  Run inside `frontend/`: `pnpm add react-router-dom @phosphor-icons/react @fontsource/titan-one @fontsource/outfit qrcode && pnpm add -D @types/qrcode`
- [ ] **Step 2: Create `theme.css`, update `index.html`, `index.css`, and `main.tsx`**
  Ensure `@fontsource/titan-one/400.css` and `@fontsource/outfit/{400,500,600,700,800}.css` are imported in `main.tsx` (allowed by `.oxlintrc.json` `import/no-unassigned-import` for `**/*.css`), and `registerAllGames()` is called explicitly.
- [ ] **Step 3: Implement `sdk/{types,registry,canvas}.ts` and `PlayerAvatar.tsx`**
- [ ] **Step 4: Implement `games/tugOfWar/index.tsx`, `games/quickGuess/index.tsx`, and `games/index.ts`**
  Both games must render crisp Hyper Arcade 1080×1080 Canvas graphics (`tug_of_war` rope/gauge + team counts; `quick_guess` prompt/hints/leaderboard) and export typed `Controls` components for `/play`.
- [ ] **Step 5: Verify strict TypeScript, lint & build**
  Run in `frontend/`: `./node_modules/.bin/tsc --noEmit -p tsconfig.app.json && ./node_modules/.bin/tsc --noEmit -p tsconfig.node.json && ./node_modules/.bin/oxlint --deny-warnings && ./node_modules/.bin/vite build`
  Expected: 0 errors, 0 warnings, clean build.
- [ ] **Step 6: Commit**
  `git add frontend/ && git commit -m "feat(frontend): add Hyper Arcade theme, Game SDK and demo game clients"`

---

### Task 8: `useGameSocket`, `usePlayerIdentity` & `GameCanvasStage`

**Files:**
- Create: `frontend/src/hooks/usePlayerIdentity.ts`, `frontend/src/hooks/useGameSocket.ts`, `frontend/src/components/sdk/GameCanvasStage.tsx`, `frontend/src/components/sdk/GameCanvasStage.module.css`

**Interfaces:**
- Consumes: `StateUpdatePayload`, `ActionFeedbackPayload`, `STAGE_SIZE`, `getGameClient` (Task 7).
- Produces:
  - `usePlayerIdentity()` → `{ identity: { sessionId, username, avatarSeed }, updateIdentity(username, avatarSeed), regenerate() }` persisted in `localStorage` (`ytsg_identity_v1`).
  - `useGameSocket(mode: "stream" | "play", identity?)` → `{ state: StateUpdatePayload | null, connected: boolean, lastFeedback: ActionFeedbackPayload | null, sendChat(text: string): void, sendReady(): void, sendProfileUpdate(username: string, avatarSeed: string): void }` with exponential backoff reconnect (500ms → 5s) and automatic `hello` message on `/ws/play` open.
  - `<GameCanvasStage state={state} onCommand={sendChat} />` rendering responsive 1080×1080 `<canvas>`, managing `GameCanvasRenderer` lifecycle (`onState`, `render` RAF loop with `dt ≤ 0.1`, `onPointerDown` coordinate conversion `0..1080`, `dispose()` on `game.id` change).

- [ ] **Step 1: Implement `usePlayerIdentity.ts` and `useGameSocket.ts`**
- [ ] **Step 2: Implement `GameCanvasStage.tsx` and `GameCanvasStage.module.css`**
- [ ] **Step 3: Verify strict TypeScript & lint**
  Run in `frontend/`: `./node_modules/.bin/tsc --noEmit -p tsconfig.app.json && ./node_modules/.bin/oxlint --deny-warnings`
  Expected: 0 errors, 0 warnings.
- [ ] **Step 4: Commit**
  `git add frontend/src/hooks/ frontend/src/components/sdk/GameCanvasStage* && git commit -m "feat(frontend): add WebSocket hooks, guest identity and shared GameCanvasStage"`

---

### Task 9: `/stream` (1080×1920 Hyper Arcade Canvas + HUD + Phases + QR + Audio)

**Files:**
- Create: `frontend/src/stream/StreamAudio.ts`, `frontend/src/stream/StreamHudRenderer.ts`, `frontend/src/pages/StreamPage.tsx`, `frontend/src/pages/StreamPage.module.css`

**Interfaces:**
- Consumes: `useGameSocket("stream")` (Task 8); `getGameClient`, `drawPlayerAvatar`, `HYPER_ARCADE_THEME`, `STAGE_SIZE` (Task 7).
- Produces: `<StreamPage />` mounting `<canvas data-stream-canvas width={1080} height={1920} />` immediately on first render (**Review Focus #5**).

- [ ] **Step 1: Implement `StreamAudio.ts`**
  Listen for `window` `"broadcastaudio"` (`CustomEvent<{ context: AudioContext; destination: MediaStreamAudioDestinationNode }>`), provide Web Audio arcade synth SFX router (`playSfx(sfxId)`) routed to `destination` without errors when no broadcast context is attached.
- [ ] **Step 2: Implement `StreamHudRenderer.ts`**
  - Safe zones & layout (`PRODUCT.md` §7): top safe zone (0–80px), top HUD (80–360px: game name, countdown timer white→`#FF7900` under 15s, active player count, team bar `#00EFFF` vs `#FF29B8` with `LIST` previews or `ALPHA_SPLIT` labels), central `GameStage` (`y=360..1440`, translated & clipped to `1080×1080`), bottom HUD (`y=1440..1720`: commands help, `recent_feed`, locally generated QR code via `qrcode` pointing to `${window.location.origin}/play`), bottom mobile safe zone (`1720–1920px`) & right-edge margin (`120px`) kept clear.
  - Phase rendering for all 4 phases (`INTERMISSION` with hype gradient `#FF29B8 → #FF7900 → #FFE600` & ready players, `PLAYING` delegating to active `GameCanvasRenderer`, `TIEBREAKER` urgent orange/cobalt duel without dangerous strobe, `RESULTS` `#FFE600` podium + confetti) + admin announcement toast banner.
  - Non-blocking `document.fonts.ready` flag so text upgrades cleanly once bundled fonts load without ever hiding `<canvas data-stream-canvas>`.
- [ ] **Step 3: Implement `StreamPage.tsx` and `StreamPage.module.css`**
- [ ] **Step 4: Verify strict TypeScript, lint & build**
  Run in `frontend/`: `./node_modules/.bin/tsc --noEmit -p tsconfig.app.json && ./node_modules/.bin/oxlint --deny-warnings && ./node_modules/.bin/vite build`
  Expected: 0 errors, 0 warnings, clean build.
- [ ] **Step 5: Commit**
  `git add frontend/src/stream/ frontend/src/pages/StreamPage* && git commit -m "feat(frontend): implement 1080x1920 Hyper Arcade /stream canvas renderer and audio router"`

---

### Task 10: `/play` Interactive Companion Page

**Files:**
- Create: `frontend/src/components/play/IdentityModal.tsx`, `frontend/src/components/play/IdentityModal.module.css`, `frontend/src/components/play/CommandBar.tsx`, `frontend/src/components/play/CommandBar.module.css`, `frontend/src/pages/PlayPage.tsx`, `frontend/src/pages/PlayPage.module.css`

**Interfaces:**
- Consumes: `useGameSocket("play", identity)`, `usePlayerIdentity`, `GameCanvasStage` (Task 8); `getGameClient`, `PlayerAvatar` (Task 7).
- Produces: `<PlayPage />` (responsive mobile-first + 16:9 desktop split: shared `GameCanvasStage` 1:1 + controls/chat/status sidebar).

- [ ] **Step 1: Implement `IdentityModal.tsx`**
  Allow editing username (≤ 24 chars) and regenerating/picking `avatarSeed` with `<PlayerAvatar />` preview and calling `onSave(username, avatarSeed)`.
- [ ] **Step 2: Implement `CommandBar.tsx`**
  Free chat form (≤ 200 chars), auto-generated quick command buttons from `game.commands` (filtered by `me.team` when `cmd.team !== null`, showing remaining cooldown from `me.cooldowns_ms`), and transient feedback banner on `lastFeedback`.
- [ ] **Step 3: Implement `PlayPage.tsx` + `PlayPage.module.css`**
  Header bar with phase, timer, player identity chip (opens `IdentityModal`), team badge, match & global score; `INTERMISSION` Acid Lime `JE SUIS PRÊT !` CTA + hype meter; `PLAYING`/`TIEBREAKER` shared `GameCanvasStage` + game `Controls` + `CommandBar` + compact feed; `RESULTS` summary + link to `/leaderboard`.
- [ ] **Step 4: Verify strict TypeScript & lint**
  Run in `frontend/`: `./node_modules/.bin/tsc --noEmit -p tsconfig.app.json && ./node_modules/.bin/oxlint --deny-warnings`
  Expected: 0 errors, 0 warnings.
- [ ] **Step 5: Commit**
  `git add frontend/src/components/play/ frontend/src/pages/PlayPage* && git commit -m "feat(frontend): implement interactive /play companion page"`

---

### Task 11: Unified `/admin` Control Panel

**Files:**
- Create: `frontend/src/api/adminClient.ts`, `frontend/src/components/admin/SessionControls.tsx`, `frontend/src/components/admin/BotSimulatorPanel.tsx`, `frontend/src/components/admin/ChatAdaptersPanel.tsx`, `frontend/src/components/admin/ModerationPanel.tsx`, `frontend/src/pages/AdminPage.tsx`, `frontend/src/pages/AdminPage.module.css`
- Modify: `frontend/src/components/AdminStreams.tsx` (export `AdminStreamsSection({ token }: { token: string })` so `AdminPage` embeds RTMP stream config under the single admin login, keeping `AdminStreams` default export working too)

**Interfaces:**
- Consumes: `/api/admin/*` (Task 6) and `/api/admin/streams*` (`stream_admin.py`).
- Produces: `<AdminPage />` (single in-memory Bearer token login, polling `/api/admin/status` every 2s, clean Hyper Arcade operator aesthetic).

- [ ] **Step 1: Implement `frontend/src/api/adminClient.ts`**
  Typed REST wrappers with `Authorization: Bearer ${token}` and `cache: "no-store"`.
- [ ] **Step 2: Refactor `AdminStreams.tsx` to export `AdminStreamsSection`**
- [ ] **Step 3: Implement `SessionControls.tsx`, `BotSimulatorPanel.tsx`, `ChatAdaptersPanel.tsx`, `ModerationPanel.tsx`**
- [ ] **Step 4: Implement `AdminPage.tsx` + `AdminPage.module.css`**
- [ ] **Step 5: Verify strict TypeScript & lint**
  Run in `frontend/`: `./node_modules/.bin/tsc --noEmit -p tsconfig.app.json && ./node_modules/.bin/oxlint --deny-warnings`
  Expected: 0 errors, 0 warnings.
- [ ] **Step 6: Commit**
  `git add frontend/src/api/adminClient.ts frontend/src/components/AdminStreams.tsx frontend/src/components/admin/ frontend/src/pages/AdminPage* && git commit -m "feat(frontend): build unified /admin control panel integrating RTMP streams"`

---

### Task 12: `/leaderboard`, `/profile/:id`, `NavBar`, `App.tsx` Routing & Legacy Cleanup

**Files:**
- Create: `frontend/src/api/companionClient.ts`, `frontend/src/components/NavBar.tsx`, `frontend/src/components/NavBar.module.css`, `frontend/src/pages/LeaderboardPage.tsx`, `frontend/src/pages/LeaderboardPage.module.css`, `frontend/src/pages/ProfilePage.tsx`, `frontend/src/pages/ProfilePage.module.css`
- Modify: `frontend/src/App.tsx`, `frontend/.oxlintrc.json` (remove `"src/game/**"` from `ignorePatterns`)
- Delete: `frontend/src/components/StreamCanvas.tsx`, `frontend/src/components/ChatSimulator.tsx`, `frontend/src/game/connection.js`, `frontend/src/game/connection.d.ts`, `frontend/src/game/layout.js`, `frontend/src/game/layout.d.ts`, `frontend/src/game/renderer.js`, `frontend/src/game/renderer.d.ts`, `frontend/src/game/sprites.js`, `frontend/src/types/game.ts`, `frontend/src/App.css`

**Interfaces:**
- Consumes: `GET /api/leaderboard`, `GET /api/matches`, `GET /api/players/{id}` (Task 6); `PlayerAvatar` (Task 7).
- Produces: Complete `BrowserRouter` SPA (`/stream` without navbar, `/play`, `/leaderboard`, `/profile/:id`, `/admin`, `/` redirecting to `/play`, `/?clean` rendering `StreamPage`).

- [ ] **Step 1: Implement `companionClient.ts`, `NavBar.tsx`, `LeaderboardPage.tsx`, `ProfilePage.tsx`**
- [ ] **Step 2: Update `App.tsx`, `.oxlintrc.json`, and delete legacy demo files**
- [ ] **Step 3: Full-platform verification**
  - Backend: `backend/.venv/bin/python -m pytest -v`
  - Frontend: in `frontend/`, `./node_modules/.bin/tsc --noEmit -p tsconfig.app.json && ./node_modules/.bin/tsc --noEmit -p tsconfig.node.json && ./node_modules/.bin/oxlint --deny-warnings && ./node_modules/.bin/vite build`
  - Streamer: in `streamer/`, `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/oxlint --deny-warnings && ./node_modules/.bin/vite build` (or `tsc`)
- [ ] **Step 4: Commit**
  `git add -A frontend/ && git commit -m "feat(frontend): add /leaderboard, /profile/:id, routing and clean up legacy demo"`
