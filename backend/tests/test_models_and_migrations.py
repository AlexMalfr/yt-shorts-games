import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import Settings
from app.database import Base, configure_sqlite_pragmas
from app.models import Match, MatchParticipant, Player

BACKEND_DIR = Path(__file__).resolve().parents[1]


def test_settings_platform_defaults():
    s = Settings(_env_file=None)
    assert s.public_base_url == "http://localhost:5173"
    assert s.team_list_threshold == 20
    assert s.chat_rate_limit_sec == 1.0
    assert s.intermission_duration_sec == 10.0
    assert s.results_duration_sec == 10.0
    assert s.tiebreaker_duration_sec == 5.0
    assert s.tick_rate_hz == 10
    assert s.target_player_count == 8
    assert s.youtube_api_key is None


def test_sqlite_wal_and_foreign_keys(tmp_path):
    db_path = tmp_path / "wal_test.db"
    engine = create_engine(
        f"sqlite:///{db_path.as_posix()}",
        connect_args={"check_same_thread": False},
    )
    configure_sqlite_pragmas(engine)
    try:
        with engine.connect() as conn:
            journal_mode = conn.execute(text("PRAGMA journal_mode")).scalar_one()
            busy_timeout = conn.execute(text("PRAGMA busy_timeout")).scalar_one()
            foreign_keys = conn.execute(text("PRAGMA foreign_keys")).scalar_one()
        assert str(journal_mode).lower() == "wal"
        assert busy_timeout == 5000
        assert foreign_keys == 1
    finally:
        engine.dispose()


def test_alembic_upgrade_creates_tables(tmp_path):
    import os

    db_path = tmp_path / "migrated.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    full_env = {**os.environ, "DATABASE_URL": db_url}
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=BACKEND_DIR,
        env=full_env,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, f"alembic failed: {result.stderr}\n{result.stdout}"

    engine = create_engine(db_url)
    try:
        tables = set(inspect(engine).get_table_names())
        assert {"players", "player_portraits", "point_resets", "chat_restrictions", "matches", "match_participants", "stream_destinations"} <= tables
    finally:
        engine.dispose()


def test_player_unique_platform_user_id(tmp_path):
    db_path = tmp_path / "unique_player.db"
    engine = create_engine(f"sqlite:///{db_path.as_posix()}")
    configure_sqlite_pragmas(engine)
    Base.metadata.create_all(bind=engine)
    try:
        with Session(engine) as db:
            db.add(Player(platform="youtube", platform_user_id="uc123", username="Alice"))
            db.commit()

        with Session(engine) as db:
            db.add(Player(platform="youtube", platform_user_id="uc123", username="Alice2"))
            with pytest.raises(IntegrityError):
                db.commit()
    finally:
        engine.dispose()


def test_match_participant_fk_enforced(tmp_path):
    db_path = tmp_path / "fk_test.db"
    engine = create_engine(f"sqlite:///{db_path.as_posix()}")
    configure_sqlite_pragmas(engine)
    Base.metadata.create_all(bind=engine)
    try:
        with Session(engine) as db:
            player = Player(platform="web", platform_user_id="sess-1", username="Bob")
            db.add(player)
            db.commit()
            db.refresh(player)

            db.add(
                MatchParticipant(
                    match_id=99999,
                    player_id=player.id,
                    team="team_a",
                    game_score=10,
                    points_awarded=5,
                    is_winner=True,
                )
            )
            with pytest.raises(IntegrityError):
                db.commit()
    finally:
        engine.dispose()
