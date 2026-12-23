from app.games.garden import Garden
from app.games.quiz import BANK, Quiz
from tests.test_orchestrator import _build_orchestrator, _chat_event


def test_questions_are_playable():
    assert len({q["question"] for q in BANK}) == len(BANK) >= Quiz.rounds
    for q in BANK:
        assert len(set(q["options"])) == len(q["options"]) == 4
        assert q["answer"] in q["options"]
        assert q["author"]


async def test_quiz_live_ballots_normalized_scores_and_reconnect():
    orch, *_ = _build_orchestrator(Quiz)
    await orch.force_next_game("quiz")
    game = orch._active_game
    assert len({q["question"] for q in game.deck}) == 6
    correct = "abcd"[game.correct]
    wrong = str((game.correct + 1) % 4 + 1)
    event = _chat_event("1", "a", "Alice", correct)
    event.avatar_url = "https://example.org/avatar.png"
    assert orch.process_event(event).accepted
    assert not orch.process_event(event).accepted
    assert orch.process_event(_chat_event("2", "b", "Bob", wrong, "web")).accepted
    assert orch.process_event(_chat_event("3", "c", "Charlie", wrong)).accepted
    before = orch.build_snapshot()
    state = before["game"]["state"]
    assert state["correct"] is state["gains"] is None
    assert state["points"] == [0, 0]
    assert state["counts"][game.correct] == 1
    assert state["counts"][int(wrong) - 1] == 2
    assert sum(state["counts"]) == state["count"] == 3
    assert state["avatars"]["team_a"][-1]["avatar_url"] == event.avatar_url
    arrivals = [m for m in before["recent_feed"] if m["is_join"]]
    assert [m["username"] for m in arrivals] == ["Alice", "Bob", "Charlie"]
    assert all(m["is_join"] and m["text"] == "a rejoint la partie" for m in arrivals)
    assert state["tokens"][game.correct][0]["avatar_url"] == event.avatar_url
    assert {p["username"] for p in state["tokens"][int(wrong) - 1]} == {"Bob", "Charlie"}
    orch.register_web_player("b", "Bob", "bob")
    assert orch.build_snapshot("web:b")["me"]["game_state"]["choice"] == int(wrong) - 1
    await orch.step(15)
    after = orch.build_snapshot("youtube:a")
    assert after["game"]["state"]["points"] == [50, 0]
    assert after["me"]["score_in_match"] == 1
    assert after["game"]["state"]["avatars"]["team_b"][0]["player_key"] == "bob"
    assert after["game"]["state"]["tokens"][game.correct][0]["avatar_url"] == event.avatar_url
    assert orch.process_event(_chat_event("4", "d", "Dan", "A")).reason == "vote_closed"
    await orch.step(5)
    next_round = orch.build_snapshot()["game"]["state"]
    assert next_round["count"] == 0
    assert next_round["counts"] == [0] * 4
    assert not any(next_round["tokens"])
    assert orch.process_event(_chat_event("5", "a", "Alice", "A")).accepted
    await orch.step(100)
    assert orch.build_snapshot()["phase"] == "RESULTS"


async def test_draw_has_no_spam_round():
    orch, *_ = _build_orchestrator(Quiz, Garden)
    await orch.step(2)
    await orch.step(120)
    assert orch.build_snapshot()["results"]["winner_label"] == "draw"
    await orch.step(1)
    await orch.step(2)
    assert orch.build_snapshot()["game"]["id"] == "garden"


async def test_garden_defend_and_last_wave():
    orch, *_ = _build_orchestrator(Garden)
    await orch.force_next_game("garden")
    assert orch.process_event(_chat_event("r", "a", "Alice", "ready")).accepted
    assert not orch.process_event(_chat_event("n", "a", "Alice", "5")).accepted
    for n in range(8):
        lane = str(1 + n % 4)
        assert orch.process_event(_chat_event("a", "a", "Alice", lane)).accepted
        assert orch.process_event(
            _chat_event("b", "b", "Bob", lane, "web")
        ).accepted
        assert not orch.process_event(_chat_event("c", "b", "Bob", "3", "web")).accepted
        await orch.step(11)
        state = orch.build_snapshot()["game"]["state"]
        assert state["battle"]["attack"] == state["battle"]["plant"] == n % 4
        assert state["breaches"] == 0
        await orch.step(4)
    results = orch.build_snapshot()["results"]
    assert results["winner_label"] == "team_a"
    assert results["summary"]["stopped"] == 16


async def test_garden_horde_wins_on_fifth_breach():
    orch, *_ = _build_orchestrator(Garden)
    await orch.force_next_game("garden")
    for n in range(4):
        orch.process_event(_chat_event("a", "a", "Alice", "1"))
        orch.process_event(_chat_event("b", "b", "Bob", "2"))
        await orch.step(11)
        state = orch.build_snapshot()["game"]["state"]
        assert state["breaches"] == max(0, n * 2 - 1)
        await orch.step(4)
    assert orch.build_snapshot()["results"]["winner_label"] == "team_b"


async def test_large_lobby_limits_avatar_samples_and_auto_votes():
    orch, *_ = _build_orchestrator(Quiz, target_player_count=200)
    await orch.step(2)
    await orch.step(14)
    state = orch.build_snapshot()["game"]["state"]
    teams = orch.build_snapshot()["teams"]
    assert teams["team_a"]["count"] == teams["team_b"]["count"] == 100
    assert state["count"] == 200
    assert all(len(group) == 6 for group in state["avatars"].values())


async def test_ready_assigns_distinct_pawns_and_preserves_teams_on_start():
    orch, *_ = _build_orchestrator(Garden, Quiz, intermission_sec=10, target_player_count=8)
    orch.register_web_player("a", "Sam", "blue")
    assert orch.process_event(_chat_event("1", "a", "Sam", "ready", "web")).accepted
    photo = _chat_event("2", "b", "Sam", "ready")
    photo.avatar_url = "https://example.org/avatar.png"
    assert orch.process_event(photo).accepted
    assert orch.process_event(_chat_event("3", "b", "Sam", "ready")).accepted
    lobby = orch.build_snapshot("web:a")
    me = lobby["me"]
    assert lobby["intermission"]["hype"] == 20
    assert me["team"] == "team_a"
    pawn = lobby["teams"]["team_a"]["members_preview"][0]
    other = lobby["teams"]["team_b"]["members_preview"][0]
    assert pawn["player_key"] == me["pawn_id"] != "web:a"
    assert pawn["avatar_seed"] == me["avatar_seed"] == "blue"
    assert other["player_key"] != me["pawn_id"]
    assert other["avatar_url"] == photo.avatar_url
    orch.set_rotation(queue=["quiz"])
    await orch.step(6.1)
    preview = orch.build_snapshot()
    assert preview["intermission"]["next_game"]["name"] == Quiz.display_name
    assert preview["teams"]["team_a"]["count"] == preview["teams"]["team_b"]["count"] == 4
    await orch.step(4)
    game = orch.build_snapshot("web:a")
    assert game["game"]["id"] == "quiz"
    assert game["me"]["team"] == me["team"]
    assert game["me"]["game_state"]["pawn"]["pawn_id"] == me["pawn_id"]
    assert game["game"]["state"]["avatars"]["team_b"][0]["avatar_url"] == photo.avatar_url
    assert orch.process_event(_chat_event("4", "a", "Sam", "A", "web")).accepted
    assert not orch.build_snapshot("web:a")["me"]["game_state"]["pawn"]["waiting"]
    assert orch.build_snapshot()["game"]["state"]["tokens"][0][0]["pawn_id"] == me["pawn_id"]
    await orch.step(120)
    results = orch.build_snapshot("web:a")
    assert results["phase"] == "RESULTS"
    assert results["teams"]["team_a"]["members_preview"][0] == pawn
    await orch.step(2)
    assert orch.build_snapshot("web:a")["me"]["team"] is None


async def test_large_lobby_and_private_pawn_outside_visible_rows():
    orch, *_ = _build_orchestrator(Garden, intermission_sec=10, target_player_count=200)
    await orch.step(6.1)
    teams = orch.build_snapshot()["teams"]
    assert teams["strategy"] == "ALPHA_SPLIT"
    for side in ("team_a", "team_b"):
        assert len(teams[side]["members_preview"]) == 100
    orch.register_web_player("a", "Sam", "orange")
    orch.process_event(_chat_event("1", "a", "Sam", "ready", "web"))
    lobby_me = orch.build_snapshot("web:a")["me"]
    await orch.step(4)
    game = orch.build_snapshot("web:a")
    roster = game["teams"][lobby_me["team"]]["members_preview"]
    assert any(p["player_key"] == lobby_me["pawn_id"] for p in roster)
    assert [m["avatar_seed"] for m in game["recent_feed"]] == ["orange"]
    visible = game["game"]["state"]["avatars"][lobby_me["team"]]
    assert len(visible) == 6
    assert all(p["pawn_id"] != lobby_me["pawn_id"] for p in visible)
    assert game["me"]["game_state"]["pawn"]["pawn_id"] == lobby_me["pawn_id"]


async def test_chat_and_commands_are_distinct_and_quiz_votes_appear_once():
    orch, *_ = _build_orchestrator(Quiz)
    talk = ["salut !", "!ready", "/ready", "join", "/join", "ready pour jouer"]
    for i, message in enumerate(talk):
        orch.process_event(_chat_event(str(i), "a", "Sam", message))
    assert orch.build_snapshot()["active_players_count"] == 0
    assert orch.process_event(_chat_event("r", "a", "Sam", "READY")).accepted
    assert orch.process_event(_chat_event("r2", "a", "Sam", "ready")).accepted
    await orch.step(2.1)
    assert orch.process_event(_chat_event("r3", "a", "Sam", "ready")).accepted
    for i, message in enumerate(["A mon avis", "!A", "/B", "!team1", "/team2"]):
        talk.append(message)
        assert not orch.process_event(_chat_event(str(i), "b", "Lou", message)).accepted
    assert orch.build_snapshot()["active_players_count"] == 1
    assert orch.process_event(_chat_event("a", "b", "Lou", "a")).accepted
    assert not orch.process_event(_chat_event("dup", "b", "Lou", "B")).accepted
    orch.process_event(_chat_event("t", "c", "Rose", "bien joué", "tiktok"))
    snap = orch.build_snapshot()
    messages = [m for m in snap["recent_feed"] if not m["is_command"] and not m["is_join"]]
    assert [m["text"] for m in messages] == talk + ["bien joué"]
    assert [m["username"] for m in snap["recent_feed"] if m["is_join"]] == ["Sam", "Lou"]
    assert [m["text"] for m in snap["recent_feed"] if m["is_command"]] == ["a"]
    await orch.step(15)
    feed = orch.build_snapshot()["recent_feed"]
    assert feed == snap["recent_feed"]
    assert [(m["text"], m["is_command"]) for m in feed[-2:]] == [("a", True), ("bien joué", False)]
    assert not orch.process_event(_chat_event("late", "c", "Rose", "d")).accepted
    assert orch.build_snapshot()["recent_feed"] == feed
    await orch.step(105)
    orch.process_event(_chat_event("gg", "b", "Lou", "gg"))
    assert orch.build_snapshot()["recent_feed"][-1]["text"] == "gg"


async def test_web_drop_in_notice_and_live_vote_share_the_same_avatar():
    orch, *_ = _build_orchestrator(Quiz)
    await orch.force_next_game("quiz")
    orch.register_web_player("u", "Alex", "orange")
    assert orch.process_event(_chat_event("1", "u", "Alex", "B", "web")).accepted
    arrival, vote = orch.build_snapshot()["recent_feed"]
    assert vote["is_command"] and vote["text"] == "B"
    assert arrival["is_join"] and not arrival["is_command"]
    await orch.step(15)
    feed = orch.build_snapshot()["recent_feed"]
    assert [m["avatar_seed"] for m in feed] == ["orange", "orange"]
    assert feed[1]["is_command"] and not feed[1]["is_join"]


async def test_chat_survives_command_flood_and_prefixed_lanes_do_not_vote():
    orch, *_ = _build_orchestrator(Garden)
    await orch.force_next_game("garden")
    for message in ["!1", "/1", "2 fleurs !"]:
        assert not orch.process_event(_chat_event(message, "a", "Sam", message)).accepted
    for i in range(25):
        assert orch.process_event(_chat_event(str(i), str(i), "Lou", "ready")).accepted
    assert orch.build_snapshot()["game"]["state"]["count"] == 0
    assert orch.process_event(_chat_event("vote", "a", "Sam", "1")).accepted
    voting = orch.build_snapshot()
    assert not any(voting["game"]["state"]["tokens"])
    assert not any(m["is_command"] for m in voting["recent_feed"])
    await orch.step(12)
    feed = orch.build_snapshot()["recent_feed"]
    messages = [m for m in feed if not m["is_command"] and not m["is_join"]]
    assert [m["text"] for m in messages] == ["!1", "/1", "2 fleurs !"]
    assert feed[-1]["is_command"] and feed[-1]["text"] == "1"
    assert sum(m["is_join"] for m in feed) == 20
    assert len(feed) == 24


async def test_quiz_crowd_can_rotate_beyond_the_team_preview():
    orch, *_ = _build_orchestrator(Quiz)
    await orch.force_next_game("quiz")
    for i in range(14):
        assert orch.process_event(_chat_event(str(i), str(i), f"P{i}", "C")).accepted
    live = orch.build_snapshot()["game"]["state"]
    assert live["counts"] == [0, 0, 14, 0]
    assert len({p["pawn_id"] for p in live["tokens"][2]}) == 14
    await orch.step(15)
    assert orch.build_snapshot()["game"]["state"]["tokens"] == live["tokens"]


async def test_bot_portraits_identified_by_platform_in_lobby_and_games():
    from app.games.maze import Maze, SharedMaze

    for cls in (Quiz, Garden, Maze, SharedMaze):
        orch, *_ = _build_orchestrator(cls, intermission_sec=5, target_player_count=4)
        await orch.step(2)
        lobby = orch.build_snapshot()["teams"]
        members = [p for side in ("team_a", "team_b") for p in lobby[side]["members_preview"]]
        expected = {p["player_key"]: p["avatar_seed"] for p in members}
        assert len(set(expected.values())) == 4
        await orch.step(3)
        if cls in (Quiz, Garden):
            await orch.step(cls.voting)
            state = orch.build_snapshot()["game"]["state"]
            pawns = [p for group in state["tokens"] for p in group]
        else:
            pawns = orch.build_snapshot()["game"]["state"]["pawns"]
        assert all(p["platform"] == "bot" for p in pawns)
        assert {p["pawn_id"]: p["player_key"] for p in pawns} == expected
