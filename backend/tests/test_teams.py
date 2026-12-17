from __future__ import annotations

from datetime import datetime, timezone

from app.engine.teams import TeamManager
from app.games.sdk import ActivePlayer, TeamDefinition, TeamId, TeamsConfig, TeamView


def make_player(
    key: str,
    username: str,
    *,
    platform: str | None = None,
    team: TeamId | None = None,
) -> ActivePlayer:
    plat, uid = key.split(":", 1)
    return ActivePlayer(
        player_key=key,
        platform=platform or plat,  # type: ignore[arg-type]
        platform_user_id=uid,
        username=username,
        team=team,
        joined_at=datetime.now(timezone.utc),
    )


def test_list_mode_round_robin_and_payload():
    config = TeamsConfig(
        team_a=TeamDefinition(name="Plantes", color_hex="#00EFFF", aliases=["!plantes"]),
        team_b=TeamDefinition(name="Zombies", color_hex="#FF29B8", aliases=["!zombies"]),
    )
    tm = TeamManager(config=config, threshold=20, allow_manual=True)
    assert isinstance(tm, TeamView)

    players = [make_player(f"web:u{i}", f"User{i}") for i in range(6)]
    assigned = [tm.assign_player(p) for p in players]

    assert assigned == ["team_a", "team_b", "team_a", "team_b", "team_a", "team_b"]
    assert tm.count("team_a") == 3
    assert tm.count("team_b") == 3
    assert tm.get_team("web:u0") == "team_a"
    assert tm.get_team("web:u1") == "team_b"
    assert tm.get_team("web:missing") is None
    assert players[0].team == "team_a"
    assert players[1].team == "team_b"
    assert [p.player_key for p in tm.get_members("team_a")] == ["web:u0", "web:u2", "web:u4"]

    # Idempotent re-assignment preserves existing team
    assert tm.assign_player(players[1]) == "team_b"
    assert tm.count("team_b") == 3

    payload = tm.to_payload()
    assert payload["strategy"] == "LIST"
    assert payload["team_a"]["id"] == "team_a"
    assert payload["team_a"]["name"] == "Plantes"
    assert payload["team_a"]["color_hex"] == "#00EFFF"
    assert payload["team_a"]["rule"] is None
    assert payload["team_a"]["count"] == 3
    assert len(payload["team_a"]["members_preview"]) == 3
    assert payload["team_a"]["members_preview"][0]["username"] == "User0"
    assert payload["team_b"]["rule"] is None
    assert len(payload["team_b"]["members_preview"]) == 3


def test_transition_list_to_alpha_split_at_21st_player():
    tm = TeamManager(config=TeamsConfig(), threshold=20, allow_manual=True)

    # First 20 players: diverse initials A..T
    initial_players = [
        make_player(f"web:p{i}", f"{chr(ord('A') + i)}player{i}") for i in range(20)
    ]
    for p in initial_players:
        tm.assign_player(p)

    assert tm.to_payload()["strategy"] == "LIST"
    saved_teams = {p.player_key: tm.get_team(p.player_key) for p in initial_players}
    assert tm.count("team_a") == 10
    assert tm.count("team_b") == 10

    # 21st player triggers ALPHA_SPLIT
    p21 = make_player("web:p20", "Zack")
    team21 = tm.assign_player(p21)
    assert team21 == "team_b"

    # All 20 previously assigned players MUST retain their exact teams
    for p in initial_players:
        assert tm.get_team(p.player_key) == saved_teams[p.player_key]
        assert p.team == saved_teams[p.player_key]

    payload = tm.to_payload()
    assert payload["strategy"] == "ALPHA_SPLIT"
    assert payload["team_a"]["members_preview"] == []
    assert payload["team_b"]["members_preview"] == []
    assert payload["team_a"]["rule"] is not None
    assert payload["team_b"]["rule"] is not None
    assert payload["team_a"]["rule"].startswith("A–")
    assert payload["team_b"]["rule"].endswith("–Z")
    assert payload["team_a"]["count"] + payload["team_b"]["count"] == 21

    # 22nd+ players follow the public pivot rule
    p22 = make_player("web:p21", "Aaron")
    p23 = make_player("youtube:p22", "Éric")
    p24 = make_player("tiktok:p23", "007Agent")
    p25 = make_player("web:p24", "Zelda")
    assert tm.assign_player(p22) == "team_a"
    assert tm.assign_player(p23) == "team_a"
    assert tm.assign_player(p24) == "team_a"
    assert tm.assign_player(p25) == "team_b"


def test_alpha_split_clamps_pivot_when_all_names_start_with_z():
    tm = TeamManager(config=TeamsConfig(), threshold=4, allow_manual=True)
    for i in range(4):
        tm.assign_player(make_player(f"web:z{i}", f"Zed{i}"))

    p5 = make_player("web:z4", "Zoe")
    assert tm.assign_player(p5) == "team_b"
    payload = tm.to_payload()
    assert payload["strategy"] == "ALPHA_SPLIT"
    assert payload["team_a"]["rule"] == "A–Y"
    assert payload["team_b"]["rule"] == "Z–Z"


def test_manual_switch_balanced_imbalance_and_aliases():
    config = TeamsConfig(
        team_a=TeamDefinition(name="Bleus", color_hex="#3b82f6", aliases=["!bleu"]),
        team_b=TeamDefinition(name="Rouges", color_hex="#ef4444", aliases=["!rouge"]),
    )
    tm = TeamManager(config=config, threshold=20, allow_manual=True)

    players = [make_player(f"web:u{i}", f"U{i}") for i in range(4)]
    for p in players:
        tm.assign_player(p)
    # u0, u2 -> team_a (2); u1, u3 -> team_b (2)
    # max(2, int(4 * 0.2)) = 2

    # Non-team command is ignored
    assert tm.try_handle_team_command(players[1], "!pull 2") == (False, None, None)
    assert tm.try_handle_team_command(players[1], "!bleu extra") == (False, None, None)

    # First switch team_b -> team_a (3 vs 1, diff=2 <= 2) succeeds via alias
    handled, team, err = tm.try_handle_team_command(players[1], "!bleu")
    assert (handled, team, err) == (True, "team_a", None)
    assert tm.get_team("web:u1") == "team_a"
    assert players[1].team == "team_a"

    # Second switch team_b -> team_a (4 vs 0, diff=4 > 2) fails
    handled2, team2, err2 = tm.try_handle_team_command(players[3], "!team1")
    assert handled2 is True
    assert team2 is None
    assert err2 is not None
    assert tm.get_team("web:u3") == "team_b"

    # Switching toward the smaller team (team_a -> team_b) succeeds
    handled3, team3, err3 = tm.try_handle_team_command(players[1], "!ROUGE")
    assert (handled3, team3, err3) == (True, "team_b", None)
    assert tm.get_team("web:u1") == "team_b"


def test_manual_switch_respects_percentage_threshold_and_disabled_flag():
    tm = TeamManager(config=TeamsConfig(), threshold=20, allow_manual=True)
    players = [make_player(f"web:u{i}", f"U{i}") for i in range(20)]
    for p in players:
        tm.assign_player(p)
    # 10 vs 10; max(2, int(20 * 0.2)) = 4

    b_players = [p for p in players if tm.get_team(p.player_key) == "team_b"]
    assert tm.try_switch(b_players[0], "team_a") == (True, None)   # 11 vs 9 (diff 2)
    assert tm.try_switch(b_players[1], "team_a") == (True, None)   # 12 vs 8 (diff 4)
    ok, err = tm.try_switch(b_players[2], "team_a")                # 13 vs 7 (diff 6 > 4)
    assert ok is False
    assert err is not None

    # allow_manual=False rejects switches
    tm_locked = TeamManager(config=TeamsConfig(), threshold=20, allow_manual=False)
    p0 = make_player("web:0", "Alice")
    p1 = make_player("web:1", "Bob")
    tm_locked.assign_player(p0)
    tm_locked.assign_player(p1)
    ok_locked, err_locked = tm_locked.try_switch(p1, "team_a")
    assert ok_locked is False
    assert err_locked is not None
    handled, team, err_cmd = tm_locked.try_handle_team_command(p1, "!team1")
    assert handled is True
    assert team is None
    assert err_cmd is not None
    assert tm_locked.get_team("web:1") == "team_b"
