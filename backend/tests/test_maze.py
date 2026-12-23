from app.games.maze import EXIT, HEIGHT, Maze, OPPOSITE, SharedMaze, START, WIDTH, generate_maze
from tests.test_orchestrator import _build_orchestrator, _chat_event


def send(orch, name, text):
    return orch.process_event(_chat_event(name + text, name, name, text, "web"))


async def race(game_class=Maze, names="ABCD", bots=0):
    orch, *_ = _build_orchestrator(game_class, target_player_count=bots)
    for name in names:
        assert send(orch, name, "ready").accepted
    await orch.step(2)
    return orch, orch._active_game


def path(game):
    cell = START
    while cell != EXIT:
        options = game.cells[cell]
        direction = min(options, key=lambda d: game.distance[options[d]])
        cell = options[direction]
        yield direction


def test_generation_is_connected_and_bidirectional():
    for _ in range(80):
        cells, distances = generate_maze()
        assert len(distances) == WIDTH * HEIGHT
        assert distances[EXIT] == 0
        assert set(cells[START]) == {"D", "H"}
        for i, directions in enumerate(cells):
            for d, j in directions.items():
                assert abs(i % WIDTH - j % WIDTH) + abs(i // WIDTH - j // WIDTH) == 1
                assert cells[j][OPPOSITE[d]] == i


async def test_individual_ranking_team_points_and_last_runner():
    orch, game = await race()
    assert not send(orch, "A", "B").accepted
    assert not send(orch, "A", "!D").accepted
    assert not send(orch, "A", "haut les mains").accepted
    assert send(orch, "A", "droite").accepted
    public = orch.build_snapshot()["game"]["state"]
    assert {p["cell"] for p in public["pawns"]} == {START, START + 1}
    assert orch.build_snapshot("web:A")["me"]["game_state"]["cell"] == START + 1
    assert send(orch, "A", "g").accepted
    for name in "ACB":
        for d in path(game):
            assert send(orch, name, d).accepted
            await orch.step(1.1)
        if name != "B":
            assert orch.build_snapshot()["phase"] == "PLAYING"
            assert not send(orch, name, "G").accepted
            assert not send(orch, "E", "ready").accepted
            assert not send(orch, "E", "H").accepted
            assert "web:E" not in game.ctx.players
    end = orch.build_snapshot()
    assert end["phase"] == "RESULTS"
    assert end["results"]["winner_label"] == "team_a"
    assert end["results"]["summary"]["team_a"] == 4
    assert end["results"]["summary"]["team_b"] == 0
    assert end["results"]["summary"]["podium"] == [
        end["results"]["awards"]["web:" + name]["pawn_id"] for name in "ACB"
    ]
    assert end["results"]["awards"]["web:A"]["points_awarded"] == 60


async def test_shared_majority_one_vote_per_player_and_simultaneous_moves():
    orch, game = await race(SharedMaze, "ABCDEF")
    assert send(orch, "A", "H").accepted
    assert not send(orch, "A", "D").accepted
    for name in "CEB":
        assert send(orch, name, "D").accepted
    assert orch.build_snapshot("web:A")["me"]["game_state"]["choice"] == "H"
    await orch.step(2.9)
    assert game.positions["team_a"] == START
    await orch.step(0.1)
    assert set(game.positions.values()) == {START + 1}
    assert not game.votes
    assert orch.build_snapshot("web:A")["me"]["game_state"]["choice"] is None
    assert send(orch, "A", "G").accepted
    await orch.step(3)
    assert game.positions["team_b"] == START + 1
    for d in path(game):
        assert send(orch, "A", d).accepted
        await orch.step(3)
    assert orch.build_snapshot()["results"]["winner_label"] == "team_a"


async def test_shared_simultaneous_finish_starts_new_race():
    orch, game = await race(SharedMaze, "AB")
    for d in path(game):
        for name in "AB":
            assert send(orch, name, d).accepted
        await orch.step(3)
    assert orch.build_snapshot()["phase"] == "TIEBREAKER"
    await orch.step(1)
    assert orch.build_snapshot()["game"]["id"] == "maze_shared"
    assert orch._active_game is not game and not orch._active_game.ranks


async def test_no_absolute_timeout_and_no_renewal_on_wall_or_chat():
    for cls in (Maze, SharedMaze):
        orch, game = await race(cls, "AB")
        for d in "DGDG":
            await orch.step(game.idle_limit - 5)
            assert send(orch, "A", d).accepted
            await orch.step(3)
            assert orch.build_snapshot()["phase"] == "PLAYING"
        assert game.clock > 3 * game.duration_sec
        assert not send(orch, "A", "B").accepted
        assert not send(orch, "B", "hello").accepted
        await orch.step(game.idle_limit)
        results = orch.build_snapshot()["results"]
        assert results["summary"]["inactive"]
        assert results["winner_label"] == "draw"


async def test_drop_in_and_solo_practice():
    for cls in (Maze, SharedMaze):
        orch, game = await race(cls, "")
        for d in path(game):
            assert send(orch, "Late", d).accepted
            await orch.step(3)
        assert orch.build_snapshot()["phase"] == "RESULTS"


async def test_bots_progress_and_humans_control_shared_pawn():
    for cls in (Maze, SharedMaze):
        orch, game = await race(cls, "", 6)
        for _ in range(240):
            await orch.step(1)
            if orch.build_snapshot()["phase"] == "RESULTS":
                break
        assert game._done()
    orch, game = await race(SharedMaze, "A", 6)
    await orch.step(3)
    assert game.positions["team_a"] == START
    assert game.positions["team_b"] != START


async def test_chat_rate_limit_is_private_and_expires():
    orch, game = await race(Maze, "AB")
    now = [0.0]
    orch._hub._clock = lambda: now[0]
    orch._hub._rate_limit_sec = 1.0
    event = _chat_event("1", "A", "A", "haut", "web")
    assert orch._hub.ingest(event, enqueue=False)[0]
    assert orch.process_event(event).accepted
    assert orch.build_snapshot("web:A")["me"]["cooldowns_ms"]["__chat__"] == 1000
    assert not orch.build_snapshot("web:B")["me"]["cooldowns_ms"]
    now[0] += 1
    assert not orch.build_snapshot("web:A")["me"]["cooldowns_ms"]


async def test_timeout_keeps_completed_finishes_and_spectator_chat():
    orch, game = await race()
    for d in path(game):
        assert send(orch, "A", d).accepted
    assert send(orch, "E", "Bonjour").reason == "unmatched"
    assert send(orch, "E", "bas").reason == "race_closed"
    feed = orch.build_snapshot()["recent_feed"]
    assert [item["is_command"] for item in feed[-2:]] == [False, True]
    await orch.step(game.idle_limit + 1)
    results = orch.build_snapshot()["results"]
    assert results["winner_label"] == "team_a"
    assert results["summary"]["inactive"]
    assert results["summary"]["team_a"] == 2
