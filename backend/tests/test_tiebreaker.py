from __future__ import annotations

from datetime import datetime, timezone

from app.engine.tiebreaker import TieBreaker
from app.games.sdk import ActivePlayer, TeamId


def make_player(key: str, username: str, team: TeamId | None = None) -> ActivePlayer:
    plat, uid = key.split(":", 1)
    return ActivePlayer(
        player_key=key,
        platform=plat,  # type: ignore[arg-type]
        platform_user_id=uid,
        username=username,
        team=team,
        joined_at=datetime.now(timezone.utc),
    )


def test_team_hype_rush_counts_and_resolves_winner():
    tb = TieBreaker(mode="team", contenders=["team_a", "team_b"], duration_sec=12.0)

    p_a1 = make_player("web:a1", "Alice", team="team_a")
    p_a2 = make_player("youtube:a2", "Alex", team="team_a")
    p_b1 = make_player("web:b1", "Bob", team="team_b")
    p_none = make_player("web:n1", "NoTeam", team=None)

    assert tb.register_action(p_a1) is True
    assert tb.register_action(p_a2) is True
    assert tb.register_action(p_b1) is True
    assert tb.register_action(p_b1) is True
    assert tb.register_action(p_b1) is True
    assert tb.register_action(p_none) is False

    state = tb.get_public_state()
    assert state["mode"] == "team"
    assert state["counts"] == {"team_a": 2, "team_b": 3}
    assert state["finished"] is False

    assert tb.tick(6.0) is False
    assert tb.get_public_state()["time_left"] == 6.0
    assert tb.tick(6.0) is True
    assert tb.get_public_state()["finished"] is True
    assert tb.get_public_state()["time_left"] == 0.0

    # Actions after timer expires are ignored
    assert tb.register_action(p_a1) is False

    result = tb.resolve()
    assert result.is_tie is False
    assert result.winner_team == "team_b"


def test_solo_hype_rush_ignores_non_contenders():
    tb = TieBreaker(mode="solo", contenders=["web:u1", "youtube:u2"], duration_sec=10.0)

    u1 = make_player("web:u1", "Alice")
    u2 = make_player("youtube:u2", "Bob")
    u3 = make_player("web:u3", "Outsider")

    assert tb.register_action(u3) is False
    assert tb.register_action(u1) is True
    assert tb.register_action(u2) is True
    assert tb.register_action(u2) is True

    assert tb.tick(10.0) is True
    result = tb.resolve()
    assert result.is_tie is False
    assert result.winner_player_keys == ["youtube:u2"]


def test_tiebreaker_zero_zero_tie_picks_first_contender_deterministically():
    tb_team = TieBreaker(mode="team", contenders=["team_a", "team_b"], duration_sec=5.0)
    assert tb_team.tick(5.0) is True
    res_team = tb_team.resolve()
    assert res_team.is_tie is False
    assert res_team.winner_team == "team_a"

    tb_solo = TieBreaker(mode="solo", contenders=["web:second", "web:first"], duration_sec=5.0)
    assert tb_solo.tick(5.0) is True
    res_solo = tb_solo.resolve()
    assert res_solo.is_tie is False
    assert res_solo.winner_player_keys == ["web:second"]
