from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.chat.base import NormalizedChatEvent
from app.chat.hub import ChatIngestionHub
from app.chat.simulator import BotSimulator
from app.database import Base
from app.engine.broadcaster import Broadcaster
from app.engine.orchestrator import SessionOrchestrator
from app.engine.scoring import ScoringService
from app.games.registry import GameRegistry
from app.games.sdk import (
    ActionFeedback,
    CommandContext,
    GameContext,
    GameModule,
    GameResult,
    SetupContext,
    command,
)
from app.models import Match, MatchParticipant, Player


def _make_session_factory():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, autoflush=False, autocommit=False)


def _chat_event(
    event_id: str,
    user_id: str,
    username: str,
    text: str,
    platform: str = "youtube",
) -> NormalizedChatEvent:
    return NormalizedChatEvent(
        event_id=event_id,
        platform=platform,  # type: ignore[arg-type]
        platform_user_id=user_id,
        username=username,
        avatar_url=None,
        text=text,
        timestamp=datetime.now(timezone.utc),
    )


class _DummyTapGame(GameModule):
    game_id = "dummy_tap"
    display_name = "Dummy Tap"
    mode = "team"
    duration_sec = 5

    def __init__(self) -> None:
        self.setup_called = False
        self.started_called = False
        self.joined_players: list[str] = []
        self.scores: dict[str, int] = {}
        self.force_tie = False

    async def setup(self, ctx: SetupContext) -> None:
        db = ctx.get_db_session()
        assert db is not None
        self.setup_called = True

    def on_start(self, ctx: GameContext) -> None:
        self.ctx = ctx
        self.started_called = True

    def on_player_join(self, player) -> None:
        self.joined_players.append(player.player_key)

    @command("tap", cooldown_sec=0.0)
    def handle_tap(self, ctx: CommandContext) -> ActionFeedback:
        self.scores[ctx.player.player_key] = self.scores.get(ctx.player.player_key, 0) + 1
        return ActionFeedback(accepted=True, sfx_id="tap_sfx")

    @command("secret", hide_from_feed=True)
    def handle_secret(self, ctx: CommandContext) -> ActionFeedback:
        self.scores[ctx.player.player_key] = self.scores.get(ctx.player.player_key, 0) + 2
        return ActionFeedback(accepted=True)

    def on_tick(self, dt: float, elapsed: float) -> bool:
        return False

    def get_public_state(self) -> dict[str, Any]:
        return {"scores": dict(self.scores)}

    def get_player_state(self, player_key: str) -> dict[str, Any] | None:
        return {"my_taps": self.scores.get(player_key, 0)}

    def get_results(self) -> GameResult:
        if self.force_tie:
            return GameResult(is_tie=True, scores_by_player=dict(self.scores))
        return GameResult(
            is_tie=False,
            winner_team="team_a",
            scores_by_player=dict(self.scores),
            summary={"top": "team_a"},
        )


class _QuickGuessStub(GameModule):
    game_id = "quick_guess"
    display_name = "Quick Guess"
    mode = "solo"
    duration_sec = 10

    def on_start(self, ctx: GameContext) -> None:
        self.ctx = ctx

    def on_tick(self, dt: float, elapsed: float) -> bool:
        return False

    def get_public_state(self) -> dict[str, Any]:
        return {"round": 1}

    def get_results(self) -> GameResult:
        return GameResult(is_tie=False, winner_player_keys=[], scores_by_player={})


class _BrokenSetupGame(_DummyTapGame):
    game_id = "broken_setup"

    async def setup(self, ctx: SetupContext) -> None:
        raise RuntimeError("boom in setup")


class _BrokenTickAndCommandGame(_DummyTapGame):
    game_id = "broken_runtime"

    def on_tick(self, dt: float, elapsed: float) -> bool:
        raise RuntimeError("boom in tick")

    @command("boom")
    def handle_boom(self, ctx: CommandContext) -> ActionFeedback:
        raise RuntimeError("boom in command")


def _build_orchestrator(
    *game_classes: type[GameModule],
    intermission_sec: float = 2.0,
    results_sec: float = 1.0,
    tiebreaker_sec: float = 1.0,
    target_player_count: int = 0,
):
    session_factory = _make_session_factory()
    registry = GameRegistry()
    for cls in game_classes:
        registry.register(cls)
    hub = ChatIngestionHub(rate_limit_sec=0.0)
    simulator = BotSimulator(hub)
    scoring = ScoringService(session_factory=session_factory)
    broadcaster = Broadcaster()
    orch = SessionOrchestrator(
        registry=registry,
        hub=hub,
        simulator=simulator,
        scoring=scoring,
        broadcaster=broadcaster,
        session_factory=session_factory,
        intermission_duration_sec=intermission_sec,
        results_duration_sec=results_sec,
        tiebreaker_duration_sec=tiebreaker_sec,
        target_player_count=target_player_count,
    )
    return orch, session_factory, hub, simulator, broadcaster


async def test_intermission_ready_hype_autofill_and_transition_to_playing():
    orch, _, hub, _, _ = _build_orchestrator(
        _DummyTapGame,
        intermission_sec=1.0,
        target_player_count=4,
    )

    fb = orch.process_event(_chat_event("e1", "u1", "Alice", "ready"))
    assert fb is not None and fb.accepted is True

    snap = orch.build_snapshot()
    assert snap["phase"] == "INTERMISSION"
    assert snap["active_players_count"] == 1
    assert snap["intermission"]["hype"] > 0

    await orch.step(1.1)

    snap = orch.build_snapshot()
    assert snap["phase"] == "PLAYING"
    assert snap["game"]["id"] == "dummy_tap"
    assert snap["active_players_count"] == 4
    assert orch._active_game.setup_called is True
    assert orch._active_game.started_called is True


async def test_playing_dropin_and_hide_from_feed():
    orch, _, _, _, _ = _build_orchestrator(_DummyTapGame, intermission_sec=0.5)
    await orch.force_next_game("dummy_tap")

    # Drop-in with valid command
    fb1 = orch.process_event(_chat_event("e1", "u1", "Alice", "tap"))
    assert fb1 is not None and fb1.accepted is True
    assert "youtube:u1" in orch._active_game.joined_players

    # Command with hide_from_feed=True should not appear in recent_feed
    fb2 = orch.process_event(_chat_event("e2", "u1", "Alice", "secret"))
    assert fb2 is not None and fb2.accepted is True

    snap = orch.build_snapshot(player_key="youtube:u1")
    assert snap["phase"] == "PLAYING"
    assert [item["text"] for item in snap["recent_feed"] if item["is_command"]] == ["tap"]
    assert snap["me"]["player_key"] == "youtube:u1"
    assert snap["me"]["game_state"] == {"my_taps": 3}


async def test_tiebreaker_and_results_commit_and_rotate():
    orch, session_factory, _, _, _ = _build_orchestrator(
        _DummyTapGame,
        _QuickGuessStub,
        intermission_sec=0.5,
        tiebreaker_sec=0.5,
        results_sec=0.5,
    )
    # Start first game via natural rotation (INTERMISSION -> PLAYING)
    await orch.step(0.6)
    assert orch.build_snapshot()["phase"] == "PLAYING"
    assert orch.build_snapshot()["game"]["id"] == "dummy_tap"
    orch._active_game.force_tie = True

    orch.process_event(_chat_event("e1", "u1", "Alice", "tap"))
    orch.process_event(_chat_event("e2", "u2", "Bob", "tap"))

    # Expire PLAYING (duration_sec=5)
    await orch.step(5.1)
    assert orch.build_snapshot()["phase"] == "TIEBREAKER"

    assert orch.build_snapshot()["tiebreaker"]["type"] == "rematch"
    assert orch.process_event(_chat_event("e3", "u1", "Alice", "hype")) is None
    assert not orch.build_snapshot()["recent_feed"][-1]["is_command"]
    await orch.step(0.6)
    assert orch.build_snapshot()["phase"] == "PLAYING"
    assert orch.build_snapshot()["game"]["id"] == "dummy_tap"
    assert orch.process_event(_chat_event("e4", "u1", "Alice", "tap")).accepted
    await orch.step(5.1)
    snap = orch.build_snapshot()
    assert snap["phase"] == "RESULTS"
    assert snap["results"] is not None

    with session_factory() as db:
        matches = db.scalars(select(Match)).all()
        players = db.scalars(select(Player)).all()
        participants = db.scalars(select(MatchParticipant)).all()
        assert len(matches) == 1
        assert matches[0].had_tiebreaker is True
        assert len(players) == 2
        assert len(participants) == 2

    # Expire RESULTS -> INTERMISSION, then PLAYING next game
    await orch.step(0.6)
    assert orch.build_snapshot()["phase"] == "INTERMISSION"
    await orch.step(0.6)
    assert orch.build_snapshot()["phase"] == "PLAYING"
    assert orch.build_snapshot()["game"]["id"] == "quick_guess"


async def test_bots_never_persisted_and_simulator_unranked_respected():
    orch, session_factory, _, simulator, _ = _build_orchestrator(
        _DummyTapGame,
        intermission_sec=0.5,
        results_sec=0.5,
        target_player_count=3,
    )
    simulator.configure(enabled=True, count=2, rate_per_sec=0.0, unranked=True)

    orch.process_event(_chat_event("e1", "u1", "Alice", "ready", platform="youtube"))
    await orch.step(0.6)  # -> PLAYING with 1 human + 2 auto bots
    assert orch.build_snapshot()["phase"] == "PLAYING"

    orch.process_event(_chat_event("e2", "u1", "Alice", "tap", platform="youtube"))
    await orch.step(5.1)  # -> RESULTS

    assert orch.build_snapshot()["phase"] == "RESULTS"
    with session_factory() as db:
        players = db.scalars(select(Player)).all()
        matches = db.scalars(select(Match)).all()
        assert len(players) == 1
        assert players[0].platform == "youtube"
        assert players[0].total_points == 0
        assert len(matches) == 1
        assert matches[0].unranked is True


async def test_exception_isolation_setup_tick_and_command():
    # 1. Broken setup() recovers cleanly without raising
    orch1, _, _, _, _ = _build_orchestrator(_BrokenSetupGame)
    await orch1.force_next_game("broken_setup")
    assert orch1.build_snapshot()["phase"] == "INTERMISSION"

    # 2. Broken on_tick() and @command do not crash orchestrator
    orch2, _, _, _, _ = _build_orchestrator(_BrokenTickAndCommandGame)
    await orch2.force_next_game("broken_runtime")
    assert orch2.build_snapshot()["phase"] == "PLAYING"

    fb = orch2.process_event(_chat_event("e1", "u1", "Alice", "boom"))
    assert fb is not None and fb.accepted is False

    await orch2.step(0.1)
    assert orch2.build_snapshot()["phase"] == "PLAYING"


async def test_admin_actions_and_web_player_reconnect():
    orch, _, _, _, _ = _build_orchestrator(_DummyTapGame, _QuickGuessStub)

    p1 = orch.register_web_player("sess-1", "Julien", "seed-1")
    assert p1.player_key == "web:sess-1"

    # trigger_tiebreaker() is a no-op outside PLAYING
    assert orch.trigger_tiebreaker() is False
    assert orch.build_snapshot()["phase"] == "INTERMISSION"
    assert "me" not in orch.build_snapshot()

    await orch.force_next_game("quick_guess")
    assert orch.build_snapshot()["game"]["id"] == "quick_guess"

    orch.announce("Hello")
    snap = orch.build_snapshot()
    assert any(t["message"] == "Hello" for t in snap["toasts"])

    assert orch.trigger_tiebreaker() is True
    assert orch.build_snapshot()["phase"] == "TIEBREAKER"

    rot = orch.set_rotation(pool=["quick_guess", "dummy_tap"], queue=["dummy_tap"], target_player_count=2)
    assert rot["target_player_count"] == 2
    assert rot["queue"] == ["dummy_tap"]
    assert orch.get_admin_status()["phase"] == "TIEBREAKER"
    assert orch.get_simulator_context()["phase"] == "TIEBREAKER"


async def test_broadcaster_fanout_feedback_and_disconnects():
    class _FakeWS:
        def __init__(self, fail: bool = False) -> None:
            self.fail = fail
            self.sent: list[dict[str, Any]] = []

        async def send_json(self, data: dict[str, Any]) -> None:
            if self.fail:
                raise RuntimeError("socket closed")
            self.sent.append(data)

    broadcaster = Broadcaster()
    stream_ok = _FakeWS()
    stream_bad = _FakeWS(fail=True)
    play_ok = _FakeWS()
    play_bad = _FakeWS(fail=True)

    await broadcaster.connect_stream(stream_ok)  # type: ignore[arg-type]
    await broadcaster.connect_stream(stream_bad)  # type: ignore[arg-type]
    await broadcaster.connect_play(play_ok, "web:1")  # type: ignore[arg-type]
    await broadcaster.connect_play(play_bad, "web:2")  # type: ignore[arg-type]

    await broadcaster.broadcast(
        {"type": "state_update", "phase": "PLAYING"},
        me_builder=lambda pk: {"player_key": pk},
    )
    assert len(stream_ok.sent) == 1
    assert "me" not in stream_ok.sent[0]
    assert len(play_ok.sent) == 1
    assert play_ok.sent[0]["me"] == {"player_key": "web:1"}
    assert stream_bad not in broadcaster.stream_clients
    assert play_bad not in broadcaster.play_clients

    await broadcaster.send_feedback("web:1", {"type": "action_feedback", "accepted": True})
    assert len(play_ok.sent) == 2
    assert play_ok.sent[1]["accepted"] is True


async def test_autofilled_bots_force_unranked_even_after_simulator_disabled():
    orch, session_factory, _, simulator, _ = _build_orchestrator(
        _DummyTapGame,
        intermission_sec=0.5,
        results_sec=0.5,
        target_player_count=3,
    )
    # Previously configured with unranked=False, then disabled
    simulator.configure(enabled=True, count=2, rate_per_sec=0.0, unranked=False)
    simulator.configure(enabled=False, count=0, rate_per_sec=0.0, unranked=False)

    orch.process_event(_chat_event("e1", "u1", "Alice", "ready", platform="youtube"))
    await orch.step(0.6)  # -> PLAYING with 1 human + 2 auto-filled bots
    orch.process_event(_chat_event("e2", "u1", "Alice", "tap", platform="youtube"))
    await orch.step(5.1)  # -> RESULTS

    assert orch.build_snapshot()["phase"] == "RESULTS"
    with session_factory() as db:
        players = db.scalars(select(Player)).all()
        matches = db.scalars(select(Match)).all()
        assert len(players) == 1
        assert players[0].total_points == 0
        assert len(matches) == 1
        assert matches[0].unranked is True


async def test_rejected_21st_player_dropin_does_not_flip_alpha_split():
    orch, _, _, _, _ = _build_orchestrator(_DummyTapGame, intermission_sec=0.5)
    for i in range(20):
        fb = orch.process_event(_chat_event(f"r{i}", f"u{i}", f"User{i}", "ready"))
        assert fb is not None and fb.accepted is True

    await orch.force_next_game("dummy_tap")
    assert orch._team_manager is not None
    assert orch._team_manager.strategy == "LIST"
    assert orch._team_manager.pivot is None
    assert len(orch._team_manager.get_members("team_a")) + len(orch._team_manager.get_members("team_b")) == 20

    # 21st player sends a non-command message -> rejected, must NOT flip to ALPHA_SPLIT
    fb21 = orch.process_event(_chat_event("e21", "u20", "Zack", "hello everyone"))
    assert fb21 is not None and fb21.accepted is False
    assert orch._team_manager.strategy == "LIST"
    assert orch._team_manager.pivot is None
    assert orch._team_manager.get_team("youtube:u20") is None
    assert orch._team_manager.to_payload()["strategy"] == "LIST"
