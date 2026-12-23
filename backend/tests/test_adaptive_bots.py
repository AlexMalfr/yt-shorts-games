import pytest

from app.games.garden import Garden
from app.games.maze import Maze, SharedMaze, START
from app.games.quiz import Quiz
from tests.test_maze import path
from tests.test_orchestrator import _build_orchestrator, _chat_event


def enter(orch, name, text="ready", platform="web"):
    return orch.process_event(_chat_event(name + text, name, name, text, platform))


def population(orch, humans, fillers, simulated=0):
    status = orch.get_admin_status()
    assert status["human_count"] == humans
    assert status["filler_count"] == fillers
    snap = orch.build_snapshot()
    total = humans + fillers + simulated
    assert status["active_players_count"] == snap["active_players_count"] == total
    a, b = [snap["teams"][team]["count"] for team in ("team_a", "team_b")]
    assert a + b == total
    assert abs(a - b) <= 1


async def test_lobby_replaces_bots_then_recounts_at_next_round():
    orch, *_ = _build_orchestrator(Quiz, intermission_sec=10, target_player_count=8)
    for name in "ABC":
        enter(orch, name)
    await orch.step(5)
    population(orch, 3, 0)
    await orch.step(1)
    population(orch, 3, 5)
    for n, name in enumerate("DEFGHI", 4):
        enter(orch, name)
        population(orch, n, max(0, 8 - n))
    await orch.step(4)
    population(orch, 9, 0)
    await orch.step(120)
    assert not orch.build_snapshot()["results"]["unranked"]
    await orch.step(1)
    enter(orch, "A")
    await orch.step(6)
    population(orch, 1, 7)


@pytest.mark.parametrize("cls,command", [(Quiz, "A"), (Garden, "1"), (Maze, "H"), (SharedMaze, "D")])
async def test_accepted_dropins_replace_bots_without_switching_existing_players(cls, command):
    orch, *_ = _build_orchestrator(cls, target_player_count=8)
    await orch.force_next_game(cls.game_id)
    population(orch, 0, 8)
    enter(orch, "reader", "salut")
    enter(orch, "guest", "!ready")
    population(orch, 0, 8)
    assigned = {}
    for n in range(1, 11):
        name = f"User{n}"
        platform = ("youtube", "web", "tiktok")[n % 3]
        assert enter(orch, name, command, platform).accepted
        assert enter(orch, name, "ready", platform).accepted
        population(orch, n, max(0, 8 - n))
        assert all(orch._players[k].team == side for k, side in assigned.items())
        assigned = {k: p.team for k, p in orch._players.items() if not p.is_bot}
        assert abs(sum(1 if side == "team_a" else -1 for side in assigned.values())) <= 1
    await orch.step(4)
    game = orch._active_game
    if isinstance(game, Maze):
        assert not game.bot_due
        assert len(game.positions) == (2 if game.shared else 10)
    else:
        assert set(game.votes) == set(assigned)
        await orch.step(120)
        if cls is Quiz:
            assert orch.build_snapshot()["phase"] == "TIEBREAKER"
            await orch.step(1)
            await orch.step(120)
        assert orch.build_snapshot()["results"]["unranked"]


async def test_vote_cleanup_and_reveal_are_consistent():
    orch, *_ = _build_orchestrator(Quiz, target_player_count=4)
    await orch.force_next_game("quiz")
    await orch.step(14)
    assert len(orch._active_game.votes) == 4
    enter(orch, "a", "C")
    population(orch, 1, 3)
    assert set(orch._active_game.votes) == set(orch._players)
    await orch.step(1)
    before = orch.build_snapshot()["game"]["state"]
    enter(orch, "b")
    after = orch.build_snapshot()["game"]["state"]
    population(orch, 2, 2)
    for field in ("tokens", "counts", "count", "points"):
        assert after[field] == before[field]
    await orch.step(5)
    assert orch.build_snapshot()["game"]["state"]["count"] == 0


async def test_target_changes_preserve_people_manual_bots_and_queue():
    orch, *_ = _build_orchestrator(Garden, Quiz, target_player_count=8)
    await orch.force_next_game("garden")
    enter(orch, "a", "1")
    enter(orch, "sim", "2", "bot")
    population(orch, 1, 6, 1)
    orch.set_rotation(queue=["quiz"])
    for target in [12, 4, 3, 0, 7, 0]:
        orch.set_rotation(target_player_count=target)
        population(orch, 1, max(0, target - 2), 1)
        assert orch._active_game.votes == {"web:a": 0, "bot:sim": 1}
        assert orch.get_admin_status()["rotation"]["queue"] == ["quiz"]


async def test_race_number_freezes_after_first_finish():
    orch, *_ = _build_orchestrator(Maze, target_player_count=4)
    await orch.force_next_game("maze")
    enter(orch, "a")
    game = orch._active_game
    for d in path(game):
        assert enter(orch, "a", d).accepted
    orch.set_rotation(target_player_count=0)
    assert not enter(orch, "late").accepted
    population(orch, 1, 3)
    assert len(game.positions) == 4
    await orch.force_next_game("maze")
    population(orch, 0, 0)


async def test_shared_team_keeps_position_when_bot_gives_up_its_seat():
    orch, *_ = _build_orchestrator(SharedMaze, target_player_count=2)
    await orch.force_next_game("maze_shared")
    await orch.step(3)
    before = dict(orch._active_game.positions)
    assert all(pos != START for pos in before.values())
    enter(orch, "a")
    enter(orch, "b")
    population(orch, 2, 0)
    assert orch._active_game.positions == before
    orch.set_rotation(target_player_count=8)
    await orch.step(3)
    assert orch._active_game.positions == before
