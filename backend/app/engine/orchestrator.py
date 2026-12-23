from __future__ import annotations

import asyncio
import logging
import time
from collections import Counter, deque
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import sessionmaker

from app.chat.base import NormalizedChatEvent, sanitize_text, sanitize_username
from app.chat.hub import ChatIngestionHub
from app.chat.simulator import BotSimulator
from app.config import settings
from app.database import SessionLocal
from app.engine.broadcaster import Broadcaster
from app.engine.scoring import ScoringService
from app.engine.teams import TeamManager
from app.engine.tiebreaker import TieBreaker
from app.games.registry import GameRegistry
from app.games.router import CommandRouter
from app.games.sdk import (
    ActionFeedback,
    ActivePlayer,
    GameModule,
    GameResult,
    TeamId,
    TeamView,
)
from app.schemas.protocol import (
    CommandMeta,
    FeedItem,
    GamePayload,
    MeState,
    Phase,
    StateUpdatePayload,
)

logger = logging.getLogger(__name__)

_MAX_FEED_ITEMS = 20
_TOAST_TTL_SEC = 5.0


class _SetupContextImpl:
    """SetupContext providing managed SQLAlchemy sessions closed after setup()."""

    def __init__(self, session_factory: sessionmaker) -> None:
        self._session_factory = session_factory
        self._sessions: list[Any] = []

    def get_db_session(self) -> Any:
        db = self._session_factory()
        self._sessions.append(db)
        return db

    def close_all(self) -> None:
        for db in self._sessions:
            try:
                db.close()
            except Exception:
                pass
        self._sessions.clear()


class _GameContextImpl:
    """GameContext exposed to the active GameModule."""

    def __init__(self, orchestrator: SessionOrchestrator, duration_sec: int) -> None:
        self._orchestrator = orchestrator
        self._duration_sec = duration_sec
        self.pending_commands: deque[FeedItem] = deque(maxlen=_MAX_FEED_ITEMS)

    def reveal_commands(self) -> None:
        # Immediate commands (e.g. ready) may have arrived after these votes.
        commands = self._orchestrator._commands
        merged = sorted((*commands, *self.pending_commands), key=lambda item: item.seq)
        commands.clear()
        commands.extend(merged)
        self.pending_commands.clear()

    @property
    def players(self) -> dict[str, ActivePlayer]:
        return self._orchestrator._players

    @property
    def teams(self) -> TeamView | None:
        return self._orchestrator._team_manager

    @property
    def elapsed_sec(self) -> float:
        return self._orchestrator._elapsed_sec

    @property
    def duration_sec(self) -> int:
        return self._duration_sec

    def emit_sfx(self, sfx_id: str) -> None:
        self._orchestrator._sfx_events.append(sfx_id)

    def emit_toast(self, message: str, team: TeamId | None = None) -> None:
        self._orchestrator._add_toast(message, team=team, kind="game")


class SessionOrchestrator:
    """Central 10 Hz session state machine coordinating games, teams, chat, and WS broadcast."""

    def __init__(
        self,
        registry: GameRegistry,
        hub: ChatIngestionHub,
        simulator: BotSimulator,
        scoring: ScoringService,
        broadcaster: Broadcaster,
        *,
        session_factory: sessionmaker = SessionLocal,
        tick_rate_hz: int | None = None,
        intermission_duration_sec: float | None = None,
        results_duration_sec: float | None = None,
        tiebreaker_duration_sec: float | None = None,
        team_list_threshold: int | None = None,
        target_player_count: int | None = None,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self._registry = registry
        self._hub = hub
        self._simulator = simulator
        self._scoring = scoring
        self._broadcaster = broadcaster
        self._session_factory = session_factory

        self._tick_rate_hz = max(
            1, tick_rate_hz if tick_rate_hz is not None else settings.tick_rate_hz
        )
        self._intermission_duration_sec = float(
            intermission_duration_sec
            if intermission_duration_sec is not None
            else settings.intermission_duration_sec
        )
        self._results_duration_sec = float(
            results_duration_sec
            if results_duration_sec is not None
            else settings.results_duration_sec
        )
        self._tiebreaker_duration_sec = float(
            tiebreaker_duration_sec
            if tiebreaker_duration_sec is not None
            else settings.tiebreaker_duration_sec
        )
        self._team_list_threshold = int(
            team_list_threshold
            if team_list_threshold is not None
            else settings.team_list_threshold
        )
        self._target_player_count = max(
            0,
            int(
                target_player_count
                if target_player_count is not None
                else settings.target_player_count
            ),
        )
        self._clock = clock or time.monotonic

        self._phase: Phase = "INTERMISSION"
        self._time_left: float = self._intermission_duration_sec
        self._elapsed_sec: float = 0.0
        self._hype: int = 0
        self._used_fillers = False

        self._lobby_players: dict[str, ActivePlayer] = {}
        self._players: dict[str, ActivePlayer] = {}
        self._web_players: dict[str, ActivePlayer] = {}
        self._active_action_keys: set[str] = set()
        self._player_scores: dict[str, int] = {}
        self._global_scores: dict[str, int] = {}

        self._active_game: GameModule | None = None
        self._router: CommandRouter | None = None
        self._game_ctx: _GameContextImpl | None = None
        self._team_manager: TeamManager | None = None
        self._lobby_game: type[GameModule] | None = None
        self._tiebreaker: TieBreaker | None = None
        self._last_game_result: GameResult | None = None
        self._results_summary: dict[str, Any] | None = None
        self._started_at: datetime = datetime.now(timezone.utc)
        self._had_tiebreaker: bool = False

        # A burst of votes must not evict the last few conversations.
        self._joins: deque[FeedItem] = deque(maxlen=_MAX_FEED_ITEMS)
        self._messages: deque[FeedItem] = deque(maxlen=_MAX_FEED_ITEMS)
        self._commands: deque[FeedItem] = deque(maxlen=_MAX_FEED_ITEMS)
        self._feed_seq = 0
        self._sfx_events: list[str] = []
        self._toasts: list[dict[str, Any]] = []

        self._loop_task: asyncio.Task[None] | None = None
        self._stop_event: asyncio.Event | None = None

    async def start(self) -> None:
        if self._loop_task is not None and not self._loop_task.done():
            return
        self._stop_event = asyncio.Event()
        self._loop_task = asyncio.create_task(
            self._run_loop(self._stop_event),
            name="session-orchestrator",
        )

    async def stop(self) -> None:
        if self._stop_event is not None:
            self._stop_event.set()
        if self._loop_task is not None and not self._loop_task.done():
            self._loop_task.cancel()
            try:
                await self._loop_task
            except asyncio.CancelledError:
                pass
        self._loop_task = None
        self._stop_event = None

    async def _run_loop(self, stop_event: asyncio.Event) -> None:
        dt = 1.0 / self._tick_rate_hz
        while not stop_event.is_set():
            tick_start = self._clock()
            try:
                await self.step(dt)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Unexpected error in SessionOrchestrator tick")
            elapsed = self._clock() - tick_start
            sleep_for = max(0.005, dt - elapsed)
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=sleep_for)
                break
            except asyncio.TimeoutError:
                continue

    async def step(self, dt: float) -> None:
        dt = max(0.0, float(dt))
        self._drain_hub_queue()

        if self._phase == "INTERMISSION":
            self._time_left = max(0.0, self._time_left - dt)
            if self._time_left <= 4.0 and len(self._lobby_players) < self._target_player_count:
                self._sync_lobby()
                self._balance_fillers(self._lobby_players)
            if self._time_left <= 0.0:
                await self._start_game(None)

        elif self._phase == "PLAYING":
            ended = False
            if self._active_game is not None:
                try:
                    ended = bool(self._active_game.on_tick(dt, self._elapsed_sec))
                except Exception:
                    logger.exception(
                        "GameModule.on_tick raised in %s",
                        getattr(self._active_game, "game_id", "unknown"),
                    )
                    ended = False
            self._elapsed_sec += dt
            self._time_left = (
                self._active_game.time_remaining(self._elapsed_sec)
                if self._active_game else 0.0
            )
            if ended or self._time_left <= 0.0:
                self._finish_playing()

        elif self._phase == "TIEBREAKER":
            if self._tiebreaker is not None:
                finished = self._tiebreaker.tick(dt)
                self._time_left = max(
                    0.0,
                    self._tiebreaker.get_public_state().get("time_left", 0.0),
                )
                if finished:
                    resolved = self._tiebreaker.resolve()
                    if (
                        self._last_game_result is not None
                        and self._last_game_result.scores_by_player
                        and not resolved.scores_by_player
                    ):
                        resolved = resolved.model_copy(
                            update={
                                "scores_by_player": dict(
                                    self._last_game_result.scores_by_player
                                )
                            }
                        )
                    self._enter_results(resolved)

        elif self._phase == "RESULTS":
            self._time_left = max(0.0, self._time_left - dt)
            if self._time_left <= 0.0:
                self._enter_intermission()

        if self._broadcaster.stream_clients or self._broadcaster.play_clients:
            base_payload = self.build_snapshot(player_key=None)
            await self._broadcaster.broadcast(
                base_payload,
                me_builder=self._build_me_dict,
            )
        self._sfx_events.clear()

    def _drain_hub_queue(self) -> None:
        while True:
            try:
                event = self._hub.queue.get_nowait()
            except asyncio.QueueEmpty:
                break
            self.process_event(event)

    def _sync_lobby(self) -> None:
        """Assign ready players before the countdown ends without consuming the queue."""
        upcoming = self._registry.upcoming()
        if self._lobby_game is not upcoming:
            self._lobby_game = upcoming
            self._team_manager = None
            if upcoming and upcoming.mode == "team":
                self._team_manager = TeamManager(
                    config=upcoming.teams_config,
                    threshold=self._team_list_threshold,
                    allow_manual=upcoming.allow_manual_team,
                )
        for player in self._lobby_players.values():
            if self._team_manager:
                self._team_manager.assign_player(player)
            else:
                player.team = None

    def _balance_fillers(self, roster: dict[str, ActivePlayer], *, live: bool = False) -> None:
        """Only automatic bots yield slots. Never evict users or simulator clients."""
        game = self._active_game if live else None
        if game and not game.accepts_join():
            return  # An individual race locks its scoring field at the first finish.
        manager = self._team_manager
        if len(roster) > self._target_player_count:
            slots: dict[TeamId | None, list[ActivePlayer]] = {}
            totals: Counter = Counter()
            for player in roster.values():
                totals[player.team] += 1
                if player.is_filler:
                    slots.setdefault(player.team, []).append(player)
            while slots and len(roster) > self._target_player_count:
                side = max(slots, key=lambda s: (totals[s], len(slots[s])))
                bot = slots[side].pop()
                if not slots[side]:
                    del slots[side]
                totals[side] -= 1
                del roster[bot.player_key]
                if game:
                    game.on_filler_removed(bot)
                if manager:
                    manager.remove_player(bot.player_key)

        idx = 0
        while len(roster) < self._target_player_count:
            idx += 1
            key = f"bot:auto-{idx}"
            if key in roster:
                continue
            bot = ActivePlayer(
                player_key=key,
                platform="bot",
                platform_user_id=f"auto-{idx}",
                username=f"Bot_{idx}",
                is_bot=True,
                joined_at=datetime.now(timezone.utc),
            )
            roster[key] = bot
            if manager:
                manager.assign_player(bot)
            if game:
                self._used_fillers = True
                self._safe_on_player_join(bot)

    def _join_match(self, player: ActivePlayer) -> None:
        self._players[player.player_key] = player
        self._announce_join(player)
        self._safe_on_player_join(player)
        self._balance_fillers(self._players, live=True)

    async def _start_game(self, game_id: str | None) -> None:
        target_id = game_id if game_id is not None else self._registry.next_game_id()
        module = self._registry.create(target_id)

        setup_ctx = _SetupContextImpl(self._session_factory)
        try:
            await module.setup(setup_ctx)
        except Exception:
            logger.exception("GameModule.setup failed for %s", target_id)
            self._add_toast(f"Game '{target_id}' failed to initialize.", kind="error")
            self._enter_intermission()
            return
        finally:
            setup_ctx.close_all()

        self._players = dict(self._lobby_players)
        self._lobby_players.clear()
        self._active_action_keys.clear()
        self._player_scores.clear()
        self._last_game_result = None
        self._results_summary = None
        self._tiebreaker = None
        self._had_tiebreaker = False

        if module.mode == "team":
            if self._lobby_game is not type(module) or self._team_manager is None:
                self._team_manager = TeamManager(
                    config=module.teams_config,
                    threshold=self._team_list_threshold,
                    allow_manual=module.allow_manual_team,
                )
            for player in self._players.values():
                self._team_manager.assign_player(player)
        else:
            self._team_manager = None
            for player in self._players.values():
                player.team = None

        self._balance_fillers(self._players)
        self._used_fillers = any(p.is_filler for p in self._players.values())
        self._lobby_game = None
        self._active_game = module
        self._router = CommandRouter(module, clock=self._clock)
        self._game_ctx = _GameContextImpl(self, duration_sec=module.duration_sec)

        self._phase = "PLAYING"
        self._started_at = datetime.now(timezone.utc)
        self._elapsed_sec = 0.0
        self._time_left = float(module.duration_sec)

        try:
            module.on_start(self._game_ctx)
            self._time_left = module.time_remaining(0.0)
        except Exception:
            logger.exception("GameModule.on_start failed for %s", target_id)
            self._add_toast(f"Game '{target_id}' failed to start.", kind="error")
            self._enter_intermission()

    def _finish_playing(self) -> None:
        result = GameResult(is_tie=False)
        if self._active_game is not None:
            try:
                result = self._active_game.get_results()
            except Exception:
                logger.exception(
                    "GameModule.get_results failed for %s",
                    getattr(self._active_game, "game_id", "unknown"),
                )
                result = GameResult(is_tie=False)

        self._last_game_result = result
        self._player_scores.update(result.scores_by_player)

        if result.is_tie and self._active_game and self._active_game.auto_tiebreaker:
            self._enter_tiebreaker(result)
        else:
            self._enter_results(result)

    def _enter_tiebreaker(self, result: GameResult | None = None) -> None:
        mode = self._active_game.mode if self._active_game is not None else "team"
        if mode == "team":
            contenders = ["team_a", "team_b"]
        elif result is not None and result.winner_player_keys:
            contenders = list(result.winner_player_keys)
        else:
            contenders = list(self._players.keys())

        self._phase = "TIEBREAKER"
        self._had_tiebreaker = True
        self._tiebreaker = TieBreaker(
            mode=mode,
            contenders=contenders,
            duration_sec=self._tiebreaker_duration_sec,
        )
        self._time_left = self._tiebreaker_duration_sec

    def _enter_results(self, result: GameResult) -> None:
        self._phase = "RESULTS"
        self._time_left = self._results_duration_sec
        self._player_scores.update(result.scores_by_player)

        sim_status = self._simulator.status()
        has_bots = any(p.platform == "bot" or p.is_bot for p in self._players.values())
        unranked = self._used_fillers or (
            bool(sim_status.get("unranked", True))
            if sim_status.get("enabled")
            else has_bots
        )

        game_id = self._active_game.game_id if self._active_game is not None else "unknown"
        mode = (
            self._active_game.mode
            if self._active_game is not None
            else (self._tiebreaker._mode if self._tiebreaker is not None else "team")
        )

        commit_summary = self._scoring.commit_match(
            game_id=game_id,
            mode=mode,
            result=result,
            players=self._players,
            active_action_keys=self._active_action_keys,
            started_at=self._started_at,
            ended_at=datetime.now(timezone.utc),
            had_tiebreaker=self._had_tiebreaker,
            unranked=unranked,
        )
        self._global_scores.update(commit_summary.get("player_totals", {}))
        self._results_summary = {
            **commit_summary,
            "summary": dict(result.summary),
        }

    def _enter_intermission(self) -> None:
        self._phase = "INTERMISSION"
        self._time_left = self._intermission_duration_sec
        self._elapsed_sec = 0.0
        self._hype = 0
        self._active_game = None
        self._router = None
        self._game_ctx = None
        self._team_manager = None
        self._lobby_game = None
        self._tiebreaker = None
        self._last_game_result = None
        self._results_summary = None
        self._players.clear()
        self._active_action_keys.clear()
        self._player_scores.clear()

    def process_event(self, event: NormalizedChatEvent) -> ActionFeedback | None:
        player_key = f"{event.platform}:{event.platform_user_id}"
        clean_username = sanitize_username(event.username, max_len=24)
        web = self._web_players.get(player_key)

        token = event.text.strip().lower()
        if not token:
            return ActionFeedback(accepted=False, reason="unmatched")
        if token.startswith(("!", "/")):
            self._append_feed(event, is_command=False)
            return ActionFeedback(accepted=False, reason="unmatched")

        if self._phase == "INTERMISSION":
            if token == "ready":
                if player_key in self._lobby_players:
                    player = self._lobby_players[player_key]
                    player.username = clean_username
                    player.avatar_url = event.avatar_url or player.avatar_url
                    return ActionFeedback(accepted=True)
                self._lobby_players[player_key] = ActivePlayer(
                    player_key=player_key,
                    platform=event.platform,
                    platform_user_id=event.platform_user_id,
                    username=clean_username,
                    avatar_url=event.avatar_url,
                    avatar_seed=web.avatar_seed if web else None,
                    team=None,
                    is_bot=(event.platform == "bot"),
                    joined_at=event.timestamp,
                )
                self._sync_lobby()
                self._announce_join(self._lobby_players[player_key])
                if len(self._lobby_players) > self._target_player_count:
                    self._balance_fillers(self._lobby_players)
                self._hype = min(100, self._hype + 10)
                return ActionFeedback(accepted=True)
            self._append_feed(event, is_command=False)
            return None

        if self._phase == "PLAYING":
            if (
                self._active_game is None
                or self._router is None
                or self._game_ctx is None
            ):
                return ActionFeedback(accepted=False, reason="no_active_game")

            existing = self._players.get(player_key)
            is_new = existing is None
            player = existing or ActivePlayer(
                player_key=player_key,
                platform=event.platform,
                platform_user_id=event.platform_user_id,
                username=clean_username,
                avatar_url=event.avatar_url,
                avatar_seed=web.avatar_seed if web else None,
                team=None,
                is_bot=(event.platform == "bot"),
                joined_at=event.timestamp,
            )

            if is_new and not self._active_game.accepts_join():
                recognized = token == "ready" or self._router.matches_command(event.text)
                self._append_feed(event, is_command=recognized)
                return ActionFeedback(accepted=False, reason="race_closed" if recognized else "unmatched")

            # 1. Manual team switch / join command
            if self._active_game.mode == "team" and self._team_manager is not None:
                old_team = player.team
                handled, new_team, err = self._team_manager.try_handle_team_command(
                    player, event.text
                )
                if handled:
                    if new_team is not None:
                        if is_new:
                            self._join_match(player)
                        elif old_team is not None and old_team != new_team:
                            self._safe_on_player_team_change(player, old_team, new_team)
                        self._active_action_keys.add(player_key)
                        self._append_feed(event, is_command=True)
                        return ActionFeedback(accepted=True)
                    return ActionFeedback(accepted=False, reason=err)

                if is_new:
                    self._team_manager.assign_player(player)

            if token == "ready":
                if is_new:
                    self._join_match(player)
                return ActionFeedback(accepted=True)

            # 2. Dispatch to GameModule via CommandRouter
            try:
                feedback, spec = self._router.dispatch(player, self._game_ctx, event.text)
            except Exception:
                logger.exception(
                    "CommandRouter.dispatch raised in %s",
                    getattr(self._active_game, "game_id", "unknown"),
                )
                if is_new and self._team_manager is not None:
                    self._team_manager.remove_player(player_key)
                return ActionFeedback(accepted=False, reason="internal_error")

            if not feedback.accepted:
                if spec is None and feedback.reason == "unmatched" and not feedback.hide_from_feed:
                    self._append_feed(event, is_command=False)
                if is_new and self._team_manager is not None:
                    self._team_manager.remove_player(player_key)
                return feedback

            if is_new:
                self._join_match(player)

            self._active_action_keys.add(player_key)
            if feedback.sfx_id:
                self._sfx_events.append(feedback.sfx_id)

            hide = (
                feedback.hide_from_feed
                if feedback.hide_from_feed is not None
                else (spec.hide_from_feed if spec is not None else False)
            )
            if feedback.defer_feed:
                self._append_feed(event, is_command=True, pending=self._game_ctx.pending_commands)
            elif not hide:
                self._append_feed(event, is_command=True)
            return feedback

        if self._phase == "TIEBREAKER":
            if token != "hype":
                self._append_feed(event, is_command=token == "ready")
                return ActionFeedback(accepted=False, reason="unmatched")
            if self._tiebreaker is None:
                return ActionFeedback(accepted=False, reason="no_tiebreaker")
            player = self._players.get(player_key)
            if player is None:
                return ActionFeedback(accepted=False, reason="not_in_match")
            accepted = self._tiebreaker.register_action(player)
            if accepted:
                self._active_action_keys.add(player_key)
                self._append_feed(event, is_command=True)
                return ActionFeedback(accepted=True)
            return ActionFeedback(accepted=False, reason="not_contender")

        self._append_feed(event, is_command=token == "ready")
        return None

    def _safe_on_player_join(self, player: ActivePlayer) -> None:
        if self._active_game is None:
            return
        try:
            self._active_game.on_player_join(player)
        except Exception:
            logger.exception(
                "GameModule.on_player_join raised in %s",
                getattr(self._active_game, "game_id", "unknown"),
            )

    def _safe_on_player_team_change(
        self, player: ActivePlayer, old_team: TeamId, new_team: TeamId
    ) -> None:
        if self._active_game is None:
            return
        try:
            self._active_game.on_player_team_change(player, old_team, new_team)
        except Exception:
            logger.exception(
                "GameModule.on_player_team_change raised in %s",
                getattr(self._active_game, "game_id", "unknown"),
            )

    def _announce_join(self, player: ActivePlayer) -> None:
        # A first move can be a secret ballot. Never echo it in the arrival notice.
        if player.is_bot:
            return
        self._feed_seq += 1
        self._joins.append(
            FeedItem(
                seq=self._feed_seq,
                is_command=False,
                is_join=True,
                username=player.username,
                avatar_url=player.avatar_url,
                avatar_seed=player.avatar_seed,
                platform=player.platform,
                text="a rejoint la partie",
            )
        )

    def _append_feed(
        self,
        event: NormalizedChatEvent,
        *,
        is_command: bool,
        pending: deque[FeedItem] | None = None,
    ) -> None:
        if event.platform == "bot":
            return
        text = sanitize_text(event.text)
        if not text:
            return
        self._feed_seq += 1
        web = self._web_players.get(f"{event.platform}:{event.platform_user_id}")
        target = self._commands if is_command else self._messages
        if pending is not None:
            target = pending
        target.append(
            FeedItem(
                seq=self._feed_seq,
                is_command=is_command,
                username=sanitize_username(event.username),
                avatar_seed=web.avatar_seed if web else None,
                avatar_url=event.avatar_url,
                platform=event.platform,
                text=text,
            )
        )

    def _add_toast(
        self,
        message: str,
        team: TeamId | None = None,
        kind: str = "info",
    ) -> None:
        self._toasts.append(
            {
                "message": message,
                "team": team,
                "kind": kind,
                "expires_at": self._clock() + _TOAST_TTL_SEC,
            }
        )

    def _active_toasts(self) -> list[dict[str, Any]]:
        now = self._clock()
        self._toasts = [t for t in self._toasts if t["expires_at"] > now]
        return [
            {"message": t["message"], "team": t["team"], "kind": t["kind"]}
            for t in self._toasts
        ]

    async def force_next_game(self, game_id: str | None = None) -> None:
        if game_id is not None:
            # Validate existence before transitioning
            self._registry.create(game_id)
        await self._start_game(game_id)

    def set_rotation(
        self,
        pool: list[str] | None = None,
        queue: list[str] | None = None,
        target_player_count: int | None = None,
    ) -> dict[str, Any]:
        if pool is not None:
            self._registry.set_pool(pool)
        if queue is not None:
            self._registry.set_queue(queue)
        if target_player_count is not None:
            self._target_player_count = max(0, int(target_player_count))
        if self._phase == "INTERMISSION":
            self._sync_lobby()
            if self._time_left <= 4.0 or len(self._lobby_players) > self._target_player_count:
                self._balance_fillers(self._lobby_players)
        elif self._phase == "PLAYING" and target_player_count is not None:
            self._balance_fillers(self._players, live=True)
        return {
            **self._registry.get_state(),
            "target_player_count": self._target_player_count,
        }

    def trigger_tiebreaker(self) -> bool:
        if self._phase != "PLAYING" or self._active_game is None:
            return False
        self._enter_tiebreaker(self._last_game_result)
        return True

    def announce(self, message: str) -> None:
        cleaned = message.strip()
        if cleaned:
            self._add_toast(cleaned, team=None, kind="announcement")

    def register_web_player(
        self, session_id: str, username: str, avatar_seed: str
    ) -> ActivePlayer:
        player_key = f"web:{session_id}"
        clean_username = sanitize_username(username, max_len=24)

        existing = self._players.get(player_key) or self._lobby_players.get(player_key)
        if existing is not None:
            existing.username = clean_username
            existing.avatar_seed = avatar_seed
            self._web_players[player_key] = existing
            return existing

        player = ActivePlayer(
            player_key=player_key,
            platform="web",
            platform_user_id=session_id,
            avatar_seed=avatar_seed,
            username=clean_username,
            avatar_url=None,
            team=None,
            is_bot=False,
            joined_at=datetime.now(timezone.utc),
        )
        self._web_players[player_key] = player
        return player

    def _build_me_dict(self, player_key: str) -> dict[str, Any] | None:
        player = (
            self._players.get(player_key)
            or self._lobby_players.get(player_key)
            or self._web_players.get(player_key)
        )
        if player is None:
            return None

        game_state: dict[str, Any] | None = None
        if self._active_game is not None and self._phase in ("PLAYING", "TIEBREAKER"):
            try:
                game_state = self._active_game.get_player_state(player_key)
            except Exception:
                logger.exception(
                    "GameModule.get_player_state raised in %s",
                    getattr(self._active_game, "game_id", "unknown"),
                )
                game_state = None

        cooldowns = (
            self._router.remaining_cooldowns_ms(player_key)
            if self._router is not None
            else {}
        )

        rate_limit = self._hub.remaining_ms(player.platform, player.platform_user_id)
        if rate_limit:
            cooldowns["__chat__"] = rate_limit

        me = MeState(
            player_key=player.player_key,
            username=player.username,
            team=(
                player.team
                if player_key in self._players or player_key in self._lobby_players
                else None
            ),
            pawn_id=player.pawn_id,
            avatar_seed=player.avatar_seed,
            score_in_match=self._player_scores.get(player_key, (game_state or {}).get("score", 0)),
            global_score=self._global_scores.get(player_key, 0),
            cooldowns_ms=cooldowns,
            game_state=game_state,
        )
        return me.model_dump()

    def build_snapshot(self, player_key: str | None = None) -> dict[str, Any]:
        if self._phase == "INTERMISSION" and self._lobby_game is not self._registry.upcoming():
            self._sync_lobby()
        game_payload: GamePayload | None = None
        if self._active_game is not None and self._phase in ("PLAYING", "TIEBREAKER"):
            try:
                public_state = self._active_game.get_public_state()
            except Exception:
                logger.exception(
                    "GameModule.get_public_state raised in %s",
                    getattr(self._active_game, "game_id", "unknown"),
                )
                public_state = {}

            commands = [
                CommandMeta(
                    name=spec.name,
                    aliases=spec.aliases,
                    prefix=spec.prefix,
                    pattern=spec.pattern,
                    team=spec.team,
                    cooldown_sec=spec.cooldown_sec,
                    description=spec.description,
                    usage=spec.usage,
                )
                for spec in self._active_game.get_commands()
            ]
            game_payload = GamePayload(
                id=self._active_game.game_id,
                name=self._active_game.display_name,
                mode=self._active_game.mode,
                commands=commands,
                state=public_state,
            )

        teams_payload = (
            self._team_manager.to_payload(full_roster=True)
            if self._team_manager is not None
            else None
        )

        active_count = (
            len(self._lobby_players)
            if self._phase == "INTERMISSION"
            else len(self._players)
        )

        intermission_info = (
            {
                "hype": self._hype,
                "ready_count": len(self._lobby_players),
                "next_game": self._registry.preview(),
            }
            if self._phase == "INTERMISSION"
            else None
        )

        tiebreaker_info = (
            self._tiebreaker.get_public_state()
            if self._tiebreaker is not None and self._phase == "TIEBREAKER"
            else None
        )

        results_info = self._results_summary if self._phase == "RESULTS" else None

        me_dict = self._build_me_dict(player_key) if player_key is not None else None

        payload = StateUpdatePayload(
            server_ts=time.time(),
            phase=self._phase,
            time_left=round(self._time_left, 3),
            active_players_count=active_count,
            game=game_payload,
            teams=teams_payload,  # type: ignore[arg-type]
            recent_feed=sorted(
                (*self._messages, *self._joins, *self._commands), key=lambda item: item.seq
            ),
            sfx_events=list(self._sfx_events),
            toasts=self._active_toasts(),
            intermission=intermission_info,
            tiebreaker=tiebreaker_info,
            results=results_info,
            me=MeState(**me_dict) if me_dict is not None else None,
        )
        data = payload.model_dump(exclude_none=False)
        if player_key is None:
            data.pop("me", None)
        return data

    def get_simulator_context(self) -> dict[str, Any]:
        commands = (
            [spec.model_dump() for spec in self._active_game.get_commands()]
            if self._active_game is not None
            else []
        )
        return {
            "phase": self._phase,
            "commands": commands,
            "bot_choices": self._active_game.bot_choices if self._active_game else "",
        }

    def get_admin_status(self) -> dict[str, Any]:
        roster = self._lobby_players if self._phase == "INTERMISSION" else self._players
        return {
            "human_count": sum(not p.is_bot for p in roster.values()),
            "filler_count": sum(p.is_filler for p in roster.values()),
            "phase": self._phase,
            "time_left": round(self._time_left, 3),
            "active_players_count": (
                len(self._lobby_players)
                if self._phase == "INTERMISSION"
                else len(self._players)
            ),
            "current_game_id": (
                self._active_game.game_id if self._active_game is not None else None
            ),
            "target_player_count": self._target_player_count,
            "rotation": self._registry.get_state(),
            "ws_clients": self._broadcaster.client_counts(),
            "simulator": self._simulator.status(),
            "adapters": {
                k: v.model_dump() for k, v in self._hub.get_statuses().items()
            },
        }


__all__ = ["SessionOrchestrator"]
