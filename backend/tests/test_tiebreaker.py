"""A replay uses the real game rules, not a second scoring system."""

from sqlalchemy import select

from app.games.garden import Garden
from app.games.quiz import Quiz
from app.models import Match, MatchParticipant
from tests.test_orchestrator import _build_orchestrator, _chat_event


async def test_quiz_rematch_keeps_teams_and_queue_and_only_commits_once():
    orch, sessions, *_ = _build_orchestrator(Quiz, Garden)
    orch.set_rotation(queue=["garden"])
    await orch.force_next_game("quiz")
    for key in ("alice", "bob"):
        assert orch.process_event(_chat_event(key, key, key, "B")).accepted
    before = orch.build_snapshot("youtube:alice")
    first = orch._active_game
    await orch.step(120)
    assert orch.build_snapshot()["phase"] == "TIEBREAKER"
    with sessions() as db:
        assert not db.scalars(select(Match)).all()
    await orch.step(1)
    replay = orch.build_snapshot("youtube:alice")
    assert replay["phase"] == "PLAYING"
    assert replay["game"]["id"] == "quiz"
    assert replay["tiebreaker"]["type"] == "rematch"
    assert orch._active_game is not first
    assert replay["game"]["state"]["turn"] == 1
    assert replay["game"]["state"]["count"] == 0
    assert replay["game"]["state"]["points"] == [0, 0]
    assert replay["me"]["team"] == before["me"]["team"]
    assert replay["me"]["pawn_id"] == before["me"]["pawn_id"]
    assert replay["me"]["game_state"]["choice"] is None
    assert replay["active_players_count"] == 2
    for key in ("alice", "bob"):
        assert orch.process_event(_chat_event("again" + key, key, key, "A")).accepted
    await orch.step(120)
    assert orch.build_snapshot()["results"]["winner_label"] == "draw"
    assert not orch.finish_game()
    with sessions() as db:
        assert db.scalars(select(Match)).one().had_tiebreaker
    await orch.step(1)
    await orch.step(2)
    assert orch.build_snapshot()["game"]["id"] == "garden"


async def test_finish_saves_only_validated_scores_and_skips_replay():
    orch, sessions, *_ = _build_orchestrator(Quiz, Garden)
    assert not orch.finish_game()
    await orch.force_next_game("quiz")
    orch.set_rotation(queue=["garden"])
    letter = "ABCD"[orch._active_game.correct]
    assert orch.process_event(_chat_event("1", "a", "Alice", letter)).accepted
    await orch.step(20)
    assert orch.process_event(_chat_event("2", "a", "Alice", "B")).accepted
    assert orch.finish_game()
    assert not orch.finish_game()
    assert orch.build_snapshot()["phase"] == "INTERMISSION"
    assert orch.get_admin_status()["rotation"]["queue"] == ["garden"]
    with sessions() as db:
        match = db.scalars(select(Match)).one()
        assert match.winner_label == "team_a"
        assert match.summary_json["points"] == [100, 0]
        assert db.scalars(select(MatchParticipant)).one().game_score == 1
    await orch.force_next_game("quiz")
    assert orch.process_event(_chat_event("3", "a", "Alice", "A")).accepted
    assert orch.finish_game()
    assert orch.build_snapshot()["phase"] == "INTERMISSION"
    with sessions() as db:
        assert len(db.scalars(select(Match)).all()) == 2
