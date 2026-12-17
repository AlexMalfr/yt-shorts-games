from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Literal

import pytest

from app.games import base as games_base
from app.games.demo.quick_guess import QuickGuessGame
from app.games.demo.tug_of_war import TugOfWarGame
from app.games.registry import GameRegistry, default_registry
from app.games.router import CommandRouter
from app.games.sdk import (
    ActionFeedback,
    ActivePlayer,
    CommandContext,
    CommandSpec,
    GameContext,
    GameModule,
    GameResult,
    GreedyStr,
    TeamId,
    command,
    fallback_handler,
)


class FakeGameContext:
    def __init__(self, players: dict[str, ActivePlayer] | None = None) -> None:
        self._players = players or {}
        self.sfx_events: list[str] = []
        self.toasts: list[tuple[str, TeamId | None]] = []

    @property
    def players(self) -> dict[str, ActivePlayer]:
        return self._players

    @property
    def teams(self):
        return None

    @property
    def elapsed_sec(self) -> float:
        return 0.0

    @property
    def duration_sec(self) -> int:
        return 45

    def emit_sfx(self, sfx_id: str) -> None:
        self.sfx_events.append(sfx_id)

    def emit_toast(self, message: str, team: TeamId | None = None) -> None:
        self.toasts.append((message, team))


class FakeClock:
    def __init__(self, initial: float = 100.0) -> None:
        self.now = initial

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def make_player(
    key: str = "web:u1",
    username: str = "Alice",
    team: TeamId | None = "team_a",
) -> ActivePlayer:
    platform, uid = key.split(":", 1)
    return ActivePlayer(
        player_key=key,
        platform=platform,  # type: ignore[arg-type]
        platform_user_id=uid,
        username=username,
        team=team,
        joined_at=datetime.now(timezone.utc),
    )


class SampleColor(str, Enum):
    RED = "red"
    BLUE = "blue"


class RouterTestGame(GameModule):
    game_id = "router_test"
    display_name = "Router Test"
    mode = "team"
    duration_sec = 60

    def on_start(self, ctx: GameContext) -> None:
        self.ctx = ctx
        self.events: list[tuple[str, object]] = []
        self.reject_next = False

    @command("ping", aliases=["pg"], cooldown_sec=2.0, description="Ping")
    def handle_ping(self, ctx: CommandContext) -> None:
        self.events.append(("ping", ctx.matched_command))
        return None

    @command("typed", aliases=["t"], cooldown_sec=5.0)
    def handle_typed(
        self,
        ctx: CommandContext,
        count: int,
        ratio: float = 1.5,
        side: Literal["left", "right"] = "left",
        flag: bool = False,
    ) -> ActionFeedback:
        if self.reject_next:
            self.reject_next = False
            return ActionFeedback(accepted=False, reason="rejected_by_handler")
        self.events.append(("typed", (count, ratio, side, flag)))
        return ActionFeedback(accepted=True, sfx_id="ok")

    @command("say")
    def handle_say(self, ctx: CommandContext, target: str, message: GreedyStr) -> ActionFeedback:
        self.events.append(("say", (target, message)))
        return ActionFeedback(accepted=True)

    @command("color")
    def handle_color(self, ctx: CommandContext, color: SampleColor) -> ActionFeedback:
        self.events.append(("color", color))
        return ActionFeedback(accepted=True)

    @command("tags")
    def handle_tags(self, ctx: CommandContext, tags: list[str]) -> ActionFeedback:
        self.events.append(("tags", tags))
        return ActionFeedback(accepted=True)

    @command("only_a", team="team_a", cooldown_sec=3.0)
    def handle_only_a(self, ctx: CommandContext) -> ActionFeedback:
        self.events.append(("only_a", ctx.player.player_key))
        return ActionFeedback(accepted=True)

    @command("override")
    def handle_override(self, ctx: CommandContext) -> ActionFeedback:
        self.events.append(("override", None))
        return ActionFeedback(accepted=True, cooldown_override_sec=4.0)

    @command("tier")
    def handle_tier(self, ctx: CommandContext, tier: Literal[1, 2, 3]) -> ActionFeedback:
        self.events.append(("tier", tier))
        return ActionFeedback(accepted=True)

    @command("named_wins")
    def handle_named_wins(self, ctx: CommandContext) -> ActionFeedback:
        self.events.append(("named_wins", None))
        return ActionFeedback(accepted=True)

    @command("named_pat_loser", pattern=r"!named_wins")
    def handle_named_pat_loser(self, ctx: CommandContext) -> ActionFeedback:
        self.events.append(("named_pat_loser", None))
        return ActionFeedback(accepted=True)

    @command("first_pat", pattern=r"(?:go|move)\s+([a-z]+)")
    def handle_first_pattern(self, ctx: CommandContext) -> ActionFeedback:
        assert ctx.regex_match is not None
        self.events.append(("first_pat", ctx.regex_match.group(1)))
        return ActionFeedback(accepted=True)

    @command("second_pat", pattern=r"go\s+fast")
    def handle_second_pattern(self, ctx: CommandContext) -> ActionFeedback:
        self.events.append(("second_pat", ctx.raw_text))
        return ActionFeedback(accepted=True)

    @command("typed_pat", pattern=r"step\s+(\d+)")
    def handle_typed_pattern(self, ctx: CommandContext, steps: int) -> ActionFeedback:
        self.events.append(("typed_pat", steps))
        return ActionFeedback(accepted=True)

    @fallback_handler(cooldown_sec=1.0, hide_from_feed=True)
    def handle_fallback(self, ctx: CommandContext) -> ActionFeedback:
        self.events.append(("fallback", (ctx.raw_text, ctx.matched_command, ctx.regex_match)))
        return ActionFeedback(accepted=True)

    def on_tick(self, dt: float, elapsed: float) -> bool:
        return False

    def get_public_state(self) -> dict:
        return {}

    def get_results(self) -> GameResult:
        return GameResult(is_tie=True)


class NoFallbackGame(GameModule):
    game_id = "no_fallback"
    display_name = "No Fallback"
    mode = "solo"

    def on_start(self, ctx: GameContext) -> None:
        self.ctx = ctx

    @command("go", prefix="")
    def handle_go(self, ctx: CommandContext) -> ActionFeedback:
        return ActionFeedback(accepted=True)

    def on_tick(self, dt: float, elapsed: float) -> bool:
        return False

    def get_public_state(self) -> dict:
        return {}

    def get_results(self) -> GameResult:
        return GameResult(is_tie=True)


def test_sdk_reexported_by_base():
    for name in [
        "Platform",
        "TeamId",
        "GameMode",
        "ActivePlayer",
        "TeamDefinition",
        "TeamsConfig",
        "CommandSpec",
        "ActionFeedback",
        "TeamView",
        "GameContext",
        "SetupContext",
        "CommandContext",
        "GameResult",
        "GameModule",
        "GreedyStr",
        "command",
        "fallback_handler",
    ]:
        assert hasattr(games_base, name), f"Missing {name} in app.games.base"


def test_demo_games_get_commands():
    tug_cmds = TugOfWarGame.get_commands()
    assert len(tug_cmds) == 1
    assert isinstance(tug_cmds[0], CommandSpec)
    assert tug_cmds[0].name == "pull"
    assert tug_cmds[0].aliases == ["p"]
    assert tug_cmds[0].prefix == "!"
    assert tug_cmds[0].cooldown_sec == 1.5
    assert tug_cmds[0].handler_name == "handle_pull"

    guess_cmds = QuickGuessGame.get_commands()
    assert len(guess_cmds) == 1
    assert guess_cmds[0].name == "hint"
    assert guess_cmds[0].prefix == "!"


def test_routing_priority_named_pattern_fallback():
    game = RouterTestGame()
    ctx = FakeGameContext()
    game.on_start(ctx)
    clock = FakeClock()
    router = CommandRouter(game, clock=clock)
    alice = make_player("web:a", "Alice", "team_a")

    # Named command case-insensitive & alias
    fb, spec = router.dispatch(alice, ctx, "!PING")
    assert fb.accepted is True
    assert spec is not None and spec.name == "ping"
    assert game.events[-1] == ("ping", "ping")

    clock.advance(2.0)
    fb, spec = router.dispatch(alice, ctx, "!Pg")
    assert fb.accepted is True
    assert spec is not None and spec.name == "ping"

    # Named command beats pattern command
    fb, spec = router.dispatch(alice, ctx, "!named_wins")
    assert fb.accepted is True
    assert spec is not None and spec.name == "named_wins"
    assert game.events[-1] == ("named_wins", None)

    # Pattern command: declaration order (first_pat matches "go fast" before second_pat)
    fb, spec = router.dispatch(alice, ctx, "GO fast")
    assert fb.accepted is True
    assert spec is not None and spec.name == "first_pat"
    assert game.events[-1] == ("first_pat", "fast")

    # Pattern command with typed parameter
    fb, spec = router.dispatch(alice, ctx, "step 12")
    assert fb.accepted is True
    assert spec is not None and spec.name == "typed_pat"
    assert game.events[-1] == ("typed_pat", 12)

    # Fallback handler + cooldown guard on fallback
    fb, spec = router.dispatch(alice, ctx, "random chat message")
    assert fb.accepted is True
    assert fb.hide_from_feed is True
    assert spec is None
    assert game.events[-1] == ("fallback", ("random chat message", None, None))

    fb, spec = router.dispatch(alice, ctx, "another chat message")
    assert fb.accepted is False
    assert fb.reason == "cooldown"
    assert spec is None


def test_named_command_without_prefix_and_unmatched_without_fallback():
    game = NoFallbackGame()
    ctx = FakeGameContext()
    game.on_start(ctx)
    router = CommandRouter(game)
    player = make_player("web:p1", "Bob", None)

    fb, spec = router.dispatch(player, ctx, "go")
    assert fb.accepted is True
    assert spec is not None and spec.name == "go"

    fb, spec = router.dispatch(player, ctx, "something else")
    assert fb.accepted is False
    assert fb.reason == "unmatched"
    assert spec is None


def test_team_guard_rejects_wrong_team_without_calling_handler():
    game = RouterTestGame()
    ctx = FakeGameContext()
    game.on_start(ctx)
    router = CommandRouter(game)
    bob = make_player("web:b", "Bob", "team_b")

    fb, spec = router.dispatch(bob, ctx, "!only_a")
    assert fb.accepted is False
    assert fb.reason == "wrong_team"
    assert spec is not None and spec.name == "only_a"
    assert game.events == []
    assert router.remaining_cooldowns_ms("web:b") == {}


def test_cooldown_guard_and_not_consumed_on_reject_or_invalid_args():
    game = RouterTestGame()
    ctx = FakeGameContext()
    game.on_start(ctx)
    clock = FakeClock(100.0)
    router = CommandRouter(game, clock=clock)
    alice = make_player("web:a", "Alice", "team_a")

    # Invalid args do NOT consume cooldown
    fb, _ = router.dispatch(alice, ctx, "!typed not_an_int")
    assert fb.accepted is False
    assert fb.reason == "invalid_args"
    assert router.remaining_cooldowns_ms("web:a") == {}

    # Handler returning accepted=False does NOT consume cooldown
    game.reject_next = True
    fb, _ = router.dispatch(alice, ctx, "!typed 3")
    assert fb.accepted is False
    assert fb.reason == "rejected_by_handler"
    assert router.remaining_cooldowns_ms("web:a") == {}

    # Accepted call DOES consume cooldown
    fb, _ = router.dispatch(alice, ctx, "!typed 3")
    assert fb.accepted is True
    assert router.remaining_cooldowns_ms("web:a") == {"typed": 5000}

    # Within cooldown -> rejected
    clock.advance(2.0)
    fb, _ = router.dispatch(alice, ctx, "!typed 4")
    assert fb.accepted is False
    assert fb.reason == "cooldown"
    assert router.remaining_cooldowns_ms("web:a") == {"typed": 3000}

    # After cooldown expires -> accepted again
    clock.advance(3.0)
    assert router.remaining_cooldowns_ms("web:a") == {}
    fb, _ = router.dispatch(alice, ctx, "!typed 4")
    assert fb.accepted is True

    # cooldown_override_sec works
    fb, _ = router.dispatch(alice, ctx, "!override")
    assert fb.accepted is True
    assert router.remaining_cooldowns_ms("web:a")["override"] == 4000


def test_typed_argument_parsing_variants():
    game = RouterTestGame()
    ctx = FakeGameContext()
    game.on_start(ctx)
    clock = FakeClock()
    router = CommandRouter(game, clock=clock)
    alice = make_player("web:a", "Alice", "team_a")

    # Positional + defaults + Literal + bool
    fb, _ = router.dispatch(alice, ctx, "!t 7 2.25 right true")
    assert fb.accepted is True
    assert game.events[-1] == ("typed", (7, 2.25, "right", True))

    clock.advance(10.0)
    # Invalid Literal
    fb, _ = router.dispatch(alice, ctx, "!typed 1 1.0 center")
    assert fb.accepted is False
    assert fb.reason == "invalid_args"

    # Too many args
    fb, _ = router.dispatch(alice, ctx, "!typed 1 1.0 left true extra")
    assert fb.accepted is False
    assert fb.reason == "invalid_args"

    # Enum
    fb, _ = router.dispatch(alice, ctx, "!color blue")
    assert fb.accepted is True
    assert game.events[-1] == ("color", SampleColor.BLUE)

    # GreedyStr captures rest of line
    fb, _ = router.dispatch(alice, ctx, "!say @bob hello world from chat")
    assert fb.accepted is True
    assert game.events[-1] == ("say", ("@bob", "hello world from chat"))

    # GreedyStr missing required arg
    fb, _ = router.dispatch(alice, ctx, "!say @bob")
    assert fb.accepted is False
    assert fb.reason == "invalid_args"

    # list[str] captures remaining tokens
    fb, _ = router.dispatch(alice, ctx, "!tags alpha beta gamma")
    assert fb.accepted is True
    assert game.events[-1] == ("tags", ["alpha", "beta", "gamma"])

    # Numeric Literal[1, 2, 3]
    fb, _ = router.dispatch(alice, ctx, "!tier 2")
    assert fb.accepted is True
    assert game.events[-1] == ("tier", 2)

    fb, _ = router.dispatch(alice, ctx, "!tier 9")
    assert fb.accepted is False
    assert fb.reason == "invalid_args"


def test_tug_of_war_game_flow():
    game = TugOfWarGame()
    ctx = FakeGameContext()
    game.on_start(ctx)
    clock = FakeClock()
    router = CommandRouter(game, clock=clock)

    alice = make_player("web:a", "Alice", "team_a")
    bob = make_player("web:b", "Bob", "team_b")

    assert game.get_public_state() == {"position": 0.0}
    assert game.get_results().is_tie is True

    # Pull with alias and power
    fb, _ = router.dispatch(alice, ctx, "!p 3")
    assert fb.accepted is True
    assert fb.sfx_id == "rope_pull"
    assert game.get_public_state() == {"position": -3.0}
    assert game.get_player_state("web:a") == {"my_pulls": 3}

    # Bob pulls back (power clamped to 3)
    fb, _ = router.dispatch(bob, ctx, "!pull 99")
    assert fb.accepted is True
    assert game.get_public_state() == {"position": 0.0}
    assert game.get_player_state("web:b") == {"my_pulls": 3}
    assert game.on_tick(0.1, 1.0) is False

    # Alice pulls to -100 to trigger early end
    for _ in range(34):
        clock.advance(2.0)
        router.dispatch(alice, ctx, "!pull 3")

    assert game.get_public_state()["position"] == -100.0
    assert game.on_tick(0.1, 5.0) is True
    res = game.get_results()
    assert res.is_tie is False
    assert res.winner_team == "team_a"
    assert res.scores_by_player["web:a"] > res.scores_by_player["web:b"]


def test_quick_guess_game_flow():
    game = QuickGuessGame()
    ctx = FakeGameContext()
    game.on_start(ctx)
    clock = FakeClock()
    router = CommandRouter(game, clock=clock)

    alice = make_player("web:a", "Alice", None)
    bob = make_player("web:b", "Bob", None)

    pub = game.get_public_state()
    assert "prompt" in pub
    assert "answer" not in pub
    expected_answer = game.current_answer

    # Wrong guess does not score
    fb, spec = router.dispatch(bob, ctx, "definitely_wrong_answer_xyz")
    assert spec is None
    assert fb.accepted is False
    assert game.get_player_state("web:b")["score"] == 0

    # Correct free-text guess scores and updates player state
    fb, spec = router.dispatch(alice, ctx, f"  {expected_answer.upper()}  ")
    assert spec is None
    assert fb.accepted is True
    alice_state = game.get_player_state("web:a")
    assert alice_state["score"] > 0
    assert alice_state["solved"] == 1
    assert game.get_public_state()["round"] == 2

    # Hint command works
    fb, spec = router.dispatch(bob, ctx, "!hint")
    assert fb.accepted is True
    assert spec is not None and spec.name == "hint"
    assert game.get_player_state("web:b")["hint"] is not None

    res = game.get_results()
    assert res.is_tie is False
    assert res.winner_player_keys == ["web:a"]
    assert res.scores_by_player["web:a"] > 0


def test_game_registry_discovery_and_rotation():
    games = default_registry.list_games()
    ids = {g["game_id"] for g in games}
    assert {"tug_of_war", "quick_guess"} <= ids
    assert isinstance(default_registry.create("tug_of_war"), TugOfWarGame)
    assert isinstance(default_registry.create("quick_guess"), QuickGuessGame)

    with pytest.raises(KeyError):
        default_registry.create("does_not_exist")

    # Isolated registry rotation test
    reg = GameRegistry()

    class GameA(GameModule):
        game_id = "game_a"
        display_name = "Game A"
        mode = "solo"
        def on_start(self, ctx: GameContext) -> None: ...
        def on_tick(self, dt: float, elapsed: float) -> bool: return False
        def get_public_state(self) -> dict: return {}
        def get_results(self) -> GameResult: return GameResult(is_tie=True)

    class GameB(GameModule):
        game_id = "game_b"
        display_name = "Game B"
        mode = "team"
        def on_start(self, ctx: GameContext) -> None: ...
        def on_tick(self, dt: float, elapsed: float) -> bool: return False
        def get_public_state(self) -> dict: return {}
        def get_results(self) -> GameResult: return GameResult(is_tie=True)

    class GameC(GameModule):
        game_id = "game_c"
        display_name = "Game C"
        mode = "solo"
        def on_start(self, ctx: GameContext) -> None: ...
        def on_tick(self, dt: float, elapsed: float) -> bool: return False
        def get_public_state(self) -> dict: return {}
        def get_results(self) -> GameResult: return GameResult(is_tie=True)

    reg.register(GameA)
    reg.register(GameB)
    reg.register(GameC)

    reg.set_pool(["game_a", "game_b"])
    reg.set_queue(["game_c"])

    assert reg.next_game_id() == "game_c"
    assert reg.next_game_id() == "game_a"
    assert reg.next_game_id() == "game_b"
    assert reg.next_game_id() == "game_a"

    state = reg.get_state()
    assert state["pool"] == ["game_a", "game_b"]
    assert state["queue"] == []
    assert set(state["registered_games"]) == {"game_a", "game_b", "game_c"}

    with pytest.raises(ValueError):
        reg.set_pool([])
    with pytest.raises(ValueError):
        reg.set_pool(["unknown"])
    with pytest.raises(ValueError):
        reg.set_queue(["unknown"])
