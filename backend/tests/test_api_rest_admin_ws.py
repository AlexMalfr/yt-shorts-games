from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import database, main
from app.config import settings
from app.models import Base, Match, MatchParticipant, Player

AUTH = {"Authorization": "Bearer test-admin-token"}


@pytest.fixture
def api_db(tmp_path, monkeypatch):
    engine = create_engine(
        f"sqlite:///{(tmp_path / 'api_test.db').as_posix()}",
        connect_args={"check_same_thread": False},
    )
    sessions = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    monkeypatch.setattr(main, "engine", engine)
    monkeypatch.setattr(main, "SessionLocal", sessions)
    monkeypatch.setattr(database, "SessionLocal", sessions)
    monkeypatch.setattr(settings, "admin_token", SecretStr("test-admin-token"))
    monkeypatch.setattr(settings, "chat_rate_limit_sec", 0.0)
    Base.metadata.create_all(bind=engine)
    yield sessions
    engine.dispose()


def _seed_leaderboard_data(sessions: sessionmaker) -> dict[str, int]:
    now = datetime.now(timezone.utc)
    with sessions() as db, db.begin():
        alice = Player(
            platform="youtube",
            platform_user_id="yt-alice",
            username="Alice",
            total_points=250,
            games_played=12,
            games_won=5,
            created_at=now - timedelta(days=10),
            last_seen_at=now - timedelta(hours=1),
        )
        bob = Player(
            platform="tiktok",
            platform_user_id="tt-bob",
            username="Bobby",
            total_points=120,
            games_played=4,
            games_won=2,
            created_at=now - timedelta(days=5),
            last_seen_at=now - timedelta(days=3),
        )
        bot = Player(
            platform="bot",
            platform_user_id="bot-1",
            username="Bot_1",
            total_points=9999,
            games_played=99,
            games_won=99,
        )
        db.add_all([alice, bob, bot])
        db.flush()

        recent_match = Match(
            game_id="garden",
            mode="team",
            winner_label="team_a",
            had_tiebreaker=False,
            player_count=2,
            unranked=False,
            started_at=now - timedelta(hours=2),
            ended_at=now - timedelta(hours=1),
            summary_json={"team_a": 10, "team_b": 4},
        )
        old_match = Match(
            game_id="quiz",
            mode="solo",
            winner_label="tiktok:tt-bob",
            had_tiebreaker=False,
            player_count=2,
            unranked=False,
            started_at=now - timedelta(days=4),
            ended_at=now - timedelta(days=3),
            summary_json={"winner": "Bobby"},
        )
        ancient_match = Match(
            game_id="garden",
            mode="team",
            winner_label="team_a",
            had_tiebreaker=True,
            player_count=2,
            unranked=False,
            started_at=now - timedelta(days=15),
            ended_at=now - timedelta(days=15),
            summary_json={},
        )
        db.add_all([recent_match, old_match, ancient_match])
        db.flush()

        db.add_all(
            [
                MatchParticipant(
                    match_id=recent_match.id,
                    player_id=alice.id,
                    team="team_a",
                    game_score=10,
                    points_awarded=60,
                    is_winner=True,
                ),
                MatchParticipant(
                    match_id=recent_match.id,
                    player_id=bob.id,
                    team="team_b",
                    game_score=4,
                    points_awarded=10,
                    is_winner=False,
                ),
                MatchParticipant(
                    match_id=old_match.id,
                    player_id=bob.id,
                    team=None,
                    game_score=50,
                    points_awarded=110,
                    is_winner=True,
                ),
                MatchParticipant(
                    match_id=ancient_match.id,
                    player_id=alice.id,
                    team="team_a",
                    game_score=8,
                    points_awarded=60,
                    is_winner=True,
                ),
            ]
        )
        return {"alice_id": alice.id, "bob_id": bob.id, "bot_id": bot.id}


def test_health_and_legacy_commands_removed(api_db):
    with TestClient(main.app) as client:
        res = client.get("/api/health")
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "ok"
        assert body["db_ok"] is True
        assert "youtube" in body["adapters"]
        assert "tiktok" in body["adapters"]
        assert body["phase"] == "INTERMISSION"
        assert body["active_game"] is None

        # Legacy POST /api/commands must be retired
        assert client.post("/api/commands", json={"username": "x", "text": "!p A1"}).status_code == 404


def test_leaderboard_periods_pagination_search_and_excludes_bots(api_db):
    _seed_leaderboard_data(api_db)
    with TestClient(main.app) as client:
        # All-time excludes bot
        res = client.get("/api/leaderboard?period=all&limit=10&offset=0")
        assert res.status_code == 200
        data = res.json()
        assert data["total"] == 2
        assert [item["username"] for item in data["items"]] == ["Alice", "Bobby"]
        assert data["items"][0]["rank"] == 1
        assert data["items"][1]["rank"] == 2

        # Pagination + search
        search = client.get("/api/leaderboard?period=all&q=bob").json()
        assert search["total"] == 1
        assert search["items"][0]["username"] == "Bobby"

        paged = client.get("/api/leaderboard?period=all&limit=1&offset=1").json()
        assert paged["total"] == 2
        assert len(paged["items"]) == 1
        assert paged["items"][0]["username"] == "Bobby"

        # Daily (last 24h): Alice=60, Bobby=10
        daily = client.get("/api/leaderboard?period=daily").json()
        assert daily["total"] == 2
        assert daily["items"][0]["username"] == "Alice"
        assert daily["items"][0]["total_points"] == 60
        assert daily["items"][1]["total_points"] == 10

        # Weekly (last 7d): Bobby=120, Alice=60
        weekly = client.get("/api/leaderboard?period=weekly").json()
        assert weekly["total"] == 2
        assert weekly["items"][0]["username"] == "Bobby"
        assert weekly["items"][0]["total_points"] == 120


def test_player_profile_and_matches(api_db):
    ids = _seed_leaderboard_data(api_db)
    with TestClient(main.app) as client:
        assert client.get("/api/players/999999").status_code == 404
        assert client.get(f"/api/players/{ids['bot_id']}").status_code == 404

        res = client.get(f"/api/players/{ids['alice_id']}")
        assert res.status_code == 200
        profile = res.json()
        assert profile["username"] == "Alice"
        assert profile["rank"] == 1
        badge_ids = {b["id"] for b in profile["badges"]}
        assert "first_win" in badge_ids
        assert "veteran_10" in badge_ids
        assert "top_10" in badge_ids
        assert len(profile["recent_matches"]) == 2

        matches = client.get("/api/matches?limit=2").json()
        assert len(matches) == 2
        assert matches[0]["game_id"] == "garden"
        assert matches[0]["winner_username"] == "Team A"
        assert matches[1]["game_id"] == "quiz"
        assert matches[1]["winner_username"] == "Bobby"

        bob_profile = client.get(f"/api/players/{ids['bob_id']}").json()
        solo_recent = next(m for m in bob_profile["recent_matches"] if m["mode"] == "solo")
        assert solo_recent["winner_username"] == "Bobby"


def test_admin_endpoints_auth_and_operations(api_db, monkeypatch):
    with TestClient(main.app) as client:
        # 401 when missing or wrong token
        assert client.get("/api/admin/status").status_code == 401
        assert (
            client.get("/api/admin/status", headers={"Authorization": "Bearer wrong"}).status_code
            == 401
        )

        # 503 when ADMIN_TOKEN is unset
        monkeypatch.setattr(settings, "admin_token", None)
        assert client.get("/api/admin/status", headers=AUTH).status_code == 503
        monkeypatch.setattr(settings, "admin_token", SecretStr("test-admin-token"))

        # Status + Cache-Control: no-store
        status_res = client.get("/api/admin/status", headers=AUTH)
        assert status_res.status_code == 200
        assert status_res.headers["Cache-Control"] == "no-store"
        assert status_res.json()["phase"] == "INTERMISSION"

        # Rotation (PUT + GET)
        rot = client.put(
            "/api/admin/rotation",
            headers=AUTH,
            json={"pool": ["garden", "quiz"], "queue": ["quiz"], "target_player_count": 4},
        )
        assert rot.status_code == 200
        assert rot.headers["Cache-Control"] == "no-store"
        assert rot.json()["queue"] == ["quiz"]
        assert rot.json()["target_player_count"] == 4
        rot_get = client.get("/api/admin/rotation", headers=AUTH)
        assert rot_get.status_code == 200
        assert rot_get.json()["queue"] == ["quiz"]
        assert rot_get.json()["target_player_count"] == 4

        # Tiebreaker outside PLAYING returns 409 Conflict
        assert client.post("/api/admin/tiebreaker", headers=AUTH).status_code == 409

        # Next game
        nxt = client.post("/api/admin/next-game", headers=AUTH, json={"game_id": "garden"})
        assert nxt.status_code == 200
        assert nxt.json()["game_id"] == "garden"
        assert nxt.json()["phase"] == "PLAYING"
        current = client.get("/api/admin/status", headers=AUTH).json()
        assert current["human_count"] == 0
        assert current["filler_count"] == 4
        changed = client.put("/api/admin/rotation", headers=AUTH, json={"target_player_count": 2})
        assert changed.json()["queue"] == ["quiz"]
        assert client.get("/api/admin/status", headers=AUTH).json()["filler_count"] == 2

        # Announce
        path = "/api/admin/announce"
        ann = client.post(path, headers=AUTH, json={"message": "Bonjour !\r\n\r\nÀ vous de jouer"})
        assert ann.status_code == 200
        for invalid in ("   ", "a" * 201, "a\n" * 7):
            assert client.post(path, headers=AUTH, json={"message": invalid}).status_code == 422
        for socket in ("/ws/stream", "/ws/play"):
            with client.websocket_connect(socket) as ws:
                if socket == "/ws/play":
                    ws.send_json(dict(type="hello", session_id="announcement-test",
                                      username="Alex", avatar_seed="seed"))
                message = ws.receive_json()["toasts"][-1]
                assert message["kind"] == "announcement"
                assert message["message"] == "Bonjour !\n\nÀ vous de jouer"

        # Simulator (PUT)
        sim = client.put(
            "/api/admin/simulator",
            headers=AUTH,
            json={"enabled": True, "count": 5, "rate_per_sec": 2.0, "unranked": True},
        )
        assert sim.status_code == 200
        assert sim.json()["enabled"] is True
        assert sim.json()["count"] == 5
        sim_off = client.put(
            "/api/admin/simulator",
            headers=AUTH,
            json={"enabled": False, "count": 0, "rate_per_sec": 1.0, "unranked": True},
        )
        assert sim_off.status_code == 200
        assert sim_off.json()["enabled"] is False

        # Bans list, ban (PUT) & unban (DELETE)
        ban_res = client.put("/api/admin/bans/youtube/bad-user", headers=AUTH)
        assert ban_res.status_code == 200
        assert ban_res.json() == {
            "platform": "youtube",
            "platform_user_id": "bad-user",
            "banned": True,
        }
        bans = client.get("/api/admin/bans", headers=AUTH)
        assert bans.status_code == 200
        assert any(
            b["platform"] == "youtube" and b["platform_user_id"] == "bad-user"
            for b in bans.json()
        )
        unban_res = client.delete("/api/admin/bans/youtube/bad-user", headers=AUTH)
        assert unban_res.status_code == 204
        bans_after = client.get("/api/admin/bans", headers=AUTH)
        assert not any(
            b["platform"] == "youtube" and b["platform_user_id"] == "bad-user"
            for b in bans_after.json()
        )

        # Adapter hot-swap (disable / enable)
        ad_res = client.put(
            "/api/admin/adapters/youtube",
            headers=AUTH,
            json={"enabled": False},
        )
        assert ad_res.status_code == 200
        assert ad_res.json()["state"] == "stopped"

        # Tiebreaker
        tb = client.post("/api/admin/tiebreaker", headers=AUTH)
        assert tb.status_code == 200
        assert tb.json()["phase"] == "TIEBREAKER"
        assert client.post("/api/admin/finish-game").status_code == 401
        stop = client.post("/api/admin/finish-game", headers=AUTH)
        assert stop.json()["phase"] == "INTERMISSION"
        assert client.post("/api/admin/finish-game", headers=AUTH).status_code == 409


def test_ws_stream_and_ws_play_resilience_and_reconnect(api_db):
    with TestClient(main.app) as client:
        # /ws/stream receives initial state_update immediately
        with client.websocket_connect("/ws/stream") as ws_stream:
            initial = ws_stream.receive_json()
            assert initial["type"] == "state_update"
            assert initial["phase"] == "INTERMISSION"
            assert "me" not in initial

        # /ws/play: pre-hello, malformed JSON, >200 char chat, hello -> ready -> chat, reconnect
        with client.websocket_connect("/ws/play") as ws_play:
            # Message before hello -> clean feedback, no disconnect
            ws_play.send_json({"type": "ready"})
            fb = ws_play.receive_json()
            assert fb["type"] == "action_feedback"
            assert fb["accepted"] is False

            # Malformed JSON -> clean feedback, no disconnect
            ws_play.send_text("{not-valid-json")
            fb_bad = ws_play.receive_json()
            assert fb_bad["type"] == "action_feedback"
            assert fb_bad["accepted"] is False

            # Hello
            ws_play.send_json(
                {
                    "type": "hello",
                    "session_id": "sess-123",
                    "username": "Julien",
                    "avatar_seed": "seed-1",
                }
            )
            state = ws_play.receive_json()
            assert state["type"] == "state_update"
            assert state["me"]["player_key"] == "web:sess-123"
            assert state["me"]["username"] == "Julien"

            # Ready during intermission
            ws_play.send_json({"type": "ready"})
            fb_ready = ws_play.receive_json()
            assert fb_ready["type"] == "action_feedback"
            assert fb_ready["accepted"] is True

            # >200 char chat -> rejected cleanly without crashing
            ws_play.send_json({"type": "chat", "text": "x" * 201})
            fb_long = ws_play.receive_json()
            assert fb_long["type"] == "action_feedback"
            assert fb_long["accepted"] is False

        # Start garden so player gets a team and can score
        client.post("/api/admin/next-game", headers=AUTH, json={"game_id": "garden"}).raise_for_status()

        with client.websocket_connect("/ws/play") as ws_play:
            ws_play.send_json(
                {
                    "type": "hello",
                    "session_id": "sess-123",
                    "username": "Julien",
                    "avatar_seed": "seed-1",
                }
            )
            state1 = ws_play.receive_json()
            assert state1["phase"] == "PLAYING"
            assigned_team = state1["me"]["team"]
            assert assigned_team in ("team_a", "team_b")

            # Send valid game command
            ws_play.send_json({"type": "chat", "text": "1"})
            fb_cmd = ws_play.receive_json()
            assert fb_cmd["type"] == "action_feedback"
            assert fb_cmd["accepted"] is True

        # Simulate match score recorded on orchestrator and reconnect with same session_id
        main.app.state.orchestrator._player_scores["web:sess-123"] = 42

        with client.websocket_connect("/ws/play") as ws_play2:
            ws_play2.send_json(
                {
                    "type": "hello",
                    "session_id": "sess-123",
                    "username": "Julien",
                    "avatar_seed": "seed-1",
                }
            )
            state2 = ws_play2.receive_json()
            assert state2["me"]["team"] == assigned_team
            assert state2["me"]["score_in_match"] == 42


async def test_youtube_adapter_handle_hotswap(api_db, monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from app.chat.youtube import YouTubeChatAdapter

    with TestClient(main.app) as client:
        res = client.put(
            "/api/admin/adapters/youtube",
            headers=AUTH,
            json={"enabled": True, "handle": "@mychannel"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["config"]["handle"] == "@mychannel"
        assert "requires 'live_chat_id', 'video_id', or 'channel'" not in (body.get("error") or "")

        # Cleanly stop the adapter task
        stop_res = client.put(
            "/api/admin/adapters/youtube",
            headers=AUTH,
            json={"enabled": False},
        )
        assert stop_res.status_code == 200

    # Verify YouTubeChatAdapter.listen forwards config["handle"] as channel to _resolve_live_chat_id
    adapter = YouTubeChatAdapter()
    captured: dict[str, object] = {}

    async def fake_resolve(*, httpx, api_key, video_id, channel):
        captured["channel"] = channel
        raise RuntimeError("stop-after-resolve")

    monkeypatch.setattr(adapter, "_resolve_live_chat_id", fake_resolve)
    monkeypatch.setitem(
        __import__("sys").modules,
        "grpc",
        SimpleNamespace(),
    )
    monkeypatch.setitem(
        __import__("sys").modules,
        "httpx",
        SimpleNamespace(),
    )

    stop_event = asyncio.Event()
    with pytest.raises(RuntimeError, match="stop-after-resolve"):
        async for _ in adapter.listen({"api_key": "test-key", "handle": "@mychannel"}, stop_event):
            pass

    assert captured["channel"] == "@mychannel"


def test_web_portrait_follows_player_across_games_and_leaderboards(api_db):
    with TestClient(main.app) as client:
        # Only ranked matches appear on the daily and weekly boards.
        client.put("/api/admin/rotation", headers=AUTH, json={"target_player_count": 0}).raise_for_status()
        for seed in ("pet0-cyan", "pet4-mint"):
            client.post("/api/admin/next-game", headers=AUTH, json={"game_id": "quiz"}).raise_for_status()
            with client.websocket_connect("/ws/play") as ws:
                # A human using a bot-like name is still a human.
                ws.send_json(dict(type="hello", session_id="portrait-test",
                                  username="Bot_1", avatar_seed=seed))
                assert ws.receive_json()["me"]["avatar_seed"] == seed
                ws.send_json(dict(type="chat", text="A"))
                reply = ws.receive_json()
                while reply["type"] == "state_update":
                    reply = ws.receive_json()
                assert reply["accepted"]
                with client.websocket_connect("/ws/stream") as stream:
                    snapshot = stream.receive_json()
                    votes = snapshot["game"]["state"]["tokens"][0]
                    person = next(p for p in votes if p["platform"] == "web")
                    assert person["avatar_seed"] == seed
                    assert snapshot["recent_feed"][-1]["avatar_seed"] == seed
            client.post("/api/admin/finish-game", headers=AUTH).raise_for_status()
            for period in ("all", "daily", "weekly"):
                row, = client.get(f"/api/leaderboard?period={period}").json()["items"]
                assert row["avatar_seed"] == seed
            profile = client.get(f"/api/players/{row['id']}").json()
            assert profile["avatar_seed"] == seed


def test_ban_hides_all_ranks_and_unban_restores_scores(api_db):
    ids = _seed_leaderboard_data(api_db)
    alice = "/api/players/" + str(ids["alice_id"])
    bob = "/api/players/" + str(ids["bob_id"])
    path = "/api/admin/bans/youtube/yt-alice"
    with TestClient(main.app) as c:
        assert c.put(path, headers=AUTH).is_success
        assert c.get(bob).json()["rank"] == 1
        profile = c.get(alice).json()
        assert profile["rank"] is None and profile["is_banned"]
        assert "top_10" not in [b["id"] for b in profile["badges"]]
        for period in ("all", "weekly", "daily"):
            data = c.get("/api/leaderboard", params={"period": period}).json()
            assert data["total"] == 1 and data["items"][0]["username"] == "Bobby"
            assert c.get("/api/leaderboard", params={"period": period, "q": "Ali"}).json()["total"] == 0
        assert c.get("/api/admin/players?q=ali", headers=AUTH).json()[0]["id"] == ids["alice_id"]
    with TestClient(main.app) as c:
        assert main.app.state.hub.restriction("youtube", "yt-alice") == "banned"
        assert c.delete(path, headers=AUTH).status_code == 204
        assert c.get(alice).json()["rank"] == 1
        assert c.get(alice).json()["total_points"] == 250
        assert c.get(bob).json()["rank"] == 2


def test_mute_and_ban_web_actions_and_expiration(api_db, monkeypatch):
    from app.chat import hub

    mute = "/api/admin/mutes/web/one"
    ban = "/api/admin/bans/web/one"

    def feedback(ws, message):
        ws.send_json(message)
        for _ in range(20):
            reply = ws.receive_json()
            if reply["type"] == "action_feedback":
                return reply
        pytest.fail("No feedback")

    with TestClient(main.app) as c:
        for path in ["/api/admin/mutes", "/api/admin/players?q=abc"]:
            assert c.get(path).status_code == 401
        for minutes in [0, -1, 1441, 1.5]:
            assert c.put(mute, json={"minutes": minutes}, headers=AUTH).status_code == 422
        assert c.put(mute, json={"minutes": 5}, headers=AUTH).is_success
        assert len(c.get("/api/admin/mutes", headers=AUTH).json()) == 1
    with TestClient(main.app) as c, c.websocket_connect("/ws/play") as ws:
        ws.send_json({"type": "hello", "session_id": "one", "username": "Mila"})
        assert main.app.state.hub.restriction("youtube", "one") is None
        assert feedback(ws, {"type": "ready"})["reason"] == "muted"
        assert feedback(ws, {"type": "chat", "text": "D"})["reason"] == "muted"

        class Later(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime.now(tz) + timedelta(minutes=6)

        with monkeypatch.context() as patch:
            patch.setattr(hub, "datetime", Later)
            patch.setattr("app.api.admin.datetime", Later)
            assert c.get("/api/admin/mutes", headers=AUTH).json() == []
            assert feedback(ws, {"type": "ready"})["accepted"]
        assert c.get("/api/admin/players?q=Mila", headers=AUTH).json()[0]["platform_user_id"] == "one"
        assert c.put(mute, json={"minutes": 1}, headers=AUTH).is_success
        assert c.delete(mute, headers=AUTH).status_code == 204
        assert main.app.state.hub.restriction("web", "one") is None
        assert c.put(mute, json={"minutes": 1}, headers=AUTH).is_success
        assert c.put(ban, headers=AUTH).is_success
        assert c.get("/api/admin/mutes", headers=AUTH).json() == []
        assert c.put(mute, json={"minutes": 1}, headers=AUTH).status_code == 409
        assert feedback(ws, {"type": "ready"})["reason"] == "banned"
    with TestClient(main.app) as c:
        assert main.app.state.hub.restriction("web", "one") == "banned"
        assert c.delete(ban, headers=AUTH).status_code == 204
        assert main.app.state.hub.restriction("web", "one") is None


def test_mute_keeps_rank_and_reset_preserves_history(api_db):
    ids = _seed_leaderboard_data(api_db)
    key = ids["alice_id"]
    reset = f"/api/admin/players/{key}/reset-points"
    with TestClient(main.app) as c:
        mute = "/api/admin/mutes/youtube/yt-alice"
        assert c.put(mute, headers=AUTH, json={"minutes": 10}).is_success
        assert c.get("/api/leaderboard").json()["items"][0]["total_points"] == 250
        assert c.get("/api/admin/mutes", headers=AUTH).json()[0]["username"] == "Alice"
        assert c.post(reset).status_code == 401
        assert c.post(reset, headers=AUTH).status_code == 204
        for period in ["all", "weekly", "daily"]:
            rows = c.get("/api/leaderboard", params={"period": period, "q": "Alice"}).json()["items"]
            assert rows[0]["total_points"] == 0
        profile = c.get(f"/api/players/{key}").json()
        assert profile["games_won"] == 5
        assert profile["recent_matches"][0]["points_awarded"] == 60
        with api_db.begin() as db:
            match = Match(game_id="quiz", mode="team", winner_label="team_a")
            db.add(match)
            db.flush()
            db.add(MatchParticipant(match_id=match.id, player_id=key, points_awarded=10))
            db.get(Player, key).total_points += 10
        assert c.get("/api/leaderboard?period=daily&q=Alice").json()["items"][0]["total_points"] == 10
