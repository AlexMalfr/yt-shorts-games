"""Synchronous SQLite writes, called from a worker thread by the game service."""

from datetime import datetime, timezone

from sqlalchemy import func, select

from app.database import SessionLocal
from app.game.catalog import PLANTS, ZOMBIES
from app.game.engine import PlayerStats
from app.models import Player, Round


def save(stats: list[PlayerStats], rounds: list[dict]) -> None:
    if not stats and not rounds:
        return
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        for s in stats:
            player = db.scalar(
                select(Player).where(Player.platform == s.platform, Player.username == s.user)
            )
            if player is None:
                player = Player(platform=s.platform, username=s.user,
                                plant_points=0, zombie_points=0, actions=0)
                db.add(player)
            player.plant_points += s.plant_points
            player.zombie_points += s.zombie_points
            player.actions += s.actions
            player.last_seen = now
        for r in rounds:
            db.add(Round(duration=r["duration"], plant_score=r["plant_score"],
                         zombie_score=r["zombie_score"], winner=r["winner"], mvp=r["mvp"]))
        db.commit()


def load_history() -> tuple[dict[str, int], int]:
    """All-time wins per team and number of rounds played."""
    with SessionLocal() as db:
        rows = db.execute(select(Round.winner, func.count()).group_by(Round.winner)).all()
    counts = dict(rows)
    wins = {PLANTS: counts.get(PLANTS, 0), ZOMBIES: counts.get(ZOMBIES, 0)}
    return wins, sum(counts.values())


def top_players(limit: int) -> list[dict]:
    total = Player.plant_points + Player.zombie_points
    with SessionLocal() as db:
        players = db.scalars(select(Player).order_by(total.desc()).limit(limit)).all()
    return [
        {"platform": p.platform, "user": p.username, "plants": round(p.plant_points),
         "zombies": round(p.zombie_points), "actions": p.actions}
        for p in players
    ]


def recent_rounds(limit: int) -> list[dict]:
    with SessionLocal() as db:
        rounds = db.scalars(select(Round).order_by(Round.id.desc()).limit(limit)).all()
    return [
        {"id": r.id, "endedAt": r.ended_at.isoformat(), "plants": r.plant_score,
         "zombies": r.zombie_score, "winner": r.winner, "mvp": r.mvp}
        for r in rounds
    ]
