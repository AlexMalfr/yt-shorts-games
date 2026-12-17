from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.database import Base, configure_sqlite_pragmas
from app.engine.scoring import ScoringService
from app.games.sdk import ActivePlayer, GameResult, TeamId
from app.models import Match, MatchParticipant, Player


def make_player(
    key: str,
    username: str,
    *,
    team: TeamId | None = None,
    is_bot: bool = False,
) -> ActivePlayer:
    plat, uid = key.split(":", 1)
    return ActivePlayer(
        player_key=key,
        platform=plat,  # type: ignore[arg-type]
        platform_user_id=uid,
        username=username,
        team=team,
        is_bot=is_bot or plat == "bot",
        joined_at=datetime.now(timezone.utc),
    )


@pytest.fixture()
def db_session_factory(tmp_path):
    db_path = tmp_path / "scoring_test.db"
    engine = create_engine(
        f"sqlite:///{db_path.as_posix()}",
        connect_args={"check_same_thread": False},
    )
    configure_sqlite_pragmas(engine)
    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    try:
        yield factory
    finally:
        engine.dispose()


def test_team_mode_awards_win_tie_and_inactive(db_session_factory):
    scoring = ScoringService(session_factory=db_session_factory)
    players = {
        "web:a1": make_player("web:a1", "Alice", team="team_a"),
        "web:a2": make_player("web:a2", "Amy", team="team_a"),
        "youtube:b1": make_player("youtube:b1", "Bob", team="team_b"),
    }
    active_keys = {"web:a1", "youtube:b1"}  # a2 is inactive

    win_res = GameResult(is_tie=False, winner_team="team_a", scores_by_player={"web:a1": 10})
    awards = scoring.compute_awards("team", win_res, players, active_keys)
    assert awards["web:a1"] == (60, True)
    assert awards["youtube:b1"] == (10, False)
    assert awards["web:a2"] == (0, False)

    tie_res = GameResult(is_tie=True, winner_team=None, scores_by_player={"web:a1": 5, "youtube:b1": 5})
    tie_awards = scoring.compute_awards("team", tie_res, players, active_keys)
    assert tie_awards["web:a1"] == (35, False)
    assert tie_awards["youtube:b1"] == (35, False)
    assert tie_awards["web:a2"] == (0, False)


def test_solo_mode_podium_and_top_25_percent(db_session_factory):
    scoring = ScoringService(session_factory=db_session_factory)
    players = {f"web:u{i}": make_player(f"web:u{i}", f"User{i}") for i in range(16)}
    active_keys = set(players.keys())
    scores = {f"web:u{i}": (16 - i) * 10 for i in range(16)}

    result = GameResult(
        is_tie=False,
        winner_player_keys=["web:u0"],
        scores_by_player=scores,
    )
    awards = scoring.compute_awards("solo", result, players, active_keys)
    assert awards["web:u0"] == (110, True)   # +10 active + 100 (1st)
    assert awards["web:u1"] == (80, False)   # +10 active + 70 (2nd)
    assert awards["web:u2"] == (60, False)   # +10 active + 50 (3rd)
    assert awards["web:u3"] == (40, False)   # +10 active + 30 (4th = top 25% of 16)
    for i in range(4, 16):
        assert awards[f"web:u{i}"] == (10, False)


def test_solo_tiebreaker_winner_takes_first_podium(db_session_factory):
    scoring = ScoringService(session_factory=db_session_factory)
    players = {
        "web:u1": make_player("web:u1", "Alice"),
        "web:u2": make_player("web:u2", "Bob"),
    }
    result = GameResult(
        is_tie=False,
        winner_player_keys=["web:u2"],
        scores_by_player={"web:u1": 50, "web:u2": 50},
    )
    awards = scoring.compute_awards("solo", result, players, {"web:u1", "web:u2"})
    assert awards["web:u2"] == (110, True)
    assert awards["web:u1"] == (80, False)


def test_commit_match_persists_humans_and_excludes_bots(db_session_factory):
    scoring = ScoringService(session_factory=db_session_factory)
    now = datetime.now(timezone.utc)
    players = {
        "web:h1": make_player("web:h1", "Alice", team="team_a"),
        "youtube:h2": make_player("youtube:h2", "Bob", team="team_b"),
        "bot:b1": make_player("bot:b1", "BotA", team="team_a", is_bot=True),
        "bot:b2": make_player("bot:b2", "BotB", team="team_b", is_bot=True),
    }
    active_keys = set(players.keys())
    result = GameResult(
        is_tie=False,
        winner_team="team_a",
        scores_by_player={"web:h1": 5, "youtube:h2": 3, "bot:b1": 4},
        summary={"final_pos": -100},
    )

    summary = scoring.commit_match(
        game_id="tug_of_war",
        mode="team",
        result=result,
        players=players,
        active_action_keys=active_keys,
        started_at=now - timedelta(seconds=45),
        ended_at=now,
        had_tiebreaker=True,
        unranked=False,
    )
    assert summary["unranked"] is False
    assert summary["player_count"] == 4

    with db_session_factory() as db:
        db_players = db.scalars(select(Player)).all()
        assert len(db_players) == 2
        assert all(p.platform != "bot" for p in db_players)

        by_key = {f"{p.platform}:{p.platform_user_id}": p for p in db_players}
        assert by_key["web:h1"].total_points == 60
        assert by_key["web:h1"].games_played == 1
        assert by_key["web:h1"].games_won == 1
        assert by_key["youtube:h2"].total_points == 10
        assert by_key["youtube:h2"].games_played == 1
        assert by_key["youtube:h2"].games_won == 0

        db_matches = db.scalars(select(Match)).all()
        assert len(db_matches) == 1
        assert db_matches[0].game_id == "tug_of_war"
        assert db_matches[0].had_tiebreaker is True
        assert db_matches[0].unranked is False

        db_parts = db.scalars(select(MatchParticipant)).all()
        assert len(db_parts) == 2
        assert {mp.player_id for mp in db_parts} == {p.id for p in db_players}


def test_commit_match_unranked_does_not_increment_human_stats(db_session_factory):
    scoring = ScoringService(session_factory=db_session_factory)
    t0 = datetime.now(timezone.utc)

    # First, a ranked match so h1 has baseline stats (60 pts, 1 played, 1 won)
    players = {
        "web:h1": make_player("web:h1", "Alice", team="team_a"),
        "bot:b1": make_player("bot:b1", "BotB", team="team_b", is_bot=True),
    }
    scoring.commit_match(
        game_id="tug_of_war",
        mode="team",
        result=GameResult(winner_team="team_a", scores_by_player={"web:h1": 10}),
        players=players,
        active_action_keys={"web:h1", "bot:b1"},
        started_at=t0 - timedelta(seconds=30),
        ended_at=t0,
        had_tiebreaker=False,
        unranked=False,
    )

    # Second, an unranked match with h1 + new human h3 + bots
    t1 = t0 + timedelta(minutes=2)
    players_unranked = {
        "web:h1": make_player("web:h1", "Alice", team="team_a"),
        "web:h3": make_player("web:h3", "Charlie", team="team_b"),
        "bot:b1": make_player("bot:b1", "BotB", team="team_b", is_bot=True),
    }
    scoring.commit_match(
        game_id="tug_of_war",
        mode="team",
        result=GameResult(winner_team="team_a", scores_by_player={"web:h1": 20, "web:h3": 5}),
        players=players_unranked,
        active_action_keys={"web:h1", "web:h3", "bot:b1"},
        started_at=t1 - timedelta(seconds=30),
        ended_at=t1,
        had_tiebreaker=False,
        unranked=True,
    )

    with db_session_factory() as db:
        db_players = {
            f"{p.platform}:{p.platform_user_id}": p for p in db.scalars(select(Player)).all()
        }
        assert set(db_players.keys()) == {"web:h1", "web:h3"}
        # Stats MUST remain unchanged after unranked match
        assert db_players["web:h1"].total_points == 60
        assert db_players["web:h1"].games_played == 1
        assert db_players["web:h1"].games_won == 1
        assert db_players["web:h3"].total_points == 0
        assert db_players["web:h3"].games_played == 0
        assert db_players["web:h3"].games_won == 0

        matches = db.scalars(select(Match).order_by(Match.id)).all()
        assert len(matches) == 2
        assert matches[1].unranked is True

        unranked_parts = db.scalars(
            select(MatchParticipant).where(MatchParticipant.match_id == matches[1].id)
        ).all()
        assert len(unranked_parts) == 2
        assert all(mp.points_awarded == 0 and mp.is_winner is False for mp in unranked_parts)
