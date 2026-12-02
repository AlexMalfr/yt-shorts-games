from datetime import datetime, timezone

from sqlalchemy import Boolean, CheckConstraint, DateTime, Float, Integer, LargeBinary, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Player(Base):
    """A chat viewer, identified by platform + username. All-time stats."""

    __tablename__ = "players"
    __table_args__ = (UniqueConstraint("platform", "username"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    platform: Mapped[str] = mapped_column(String(20))
    username: Mapped[str] = mapped_column(String(40))
    plant_points: Mapped[float] = mapped_column(Float, default=0)
    zombie_points: Mapped[float] = mapped_column(Float, default=0)
    actions: Mapped[int] = mapped_column(Integer, default=0)
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Round(Base):
    """One finished round (manche)."""

    __tablename__ = "rounds"

    id: Mapped[int] = mapped_column(primary_key=True)
    ended_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    duration: Mapped[float] = mapped_column(Float)
    plant_score: Mapped[int] = mapped_column(Integer)
    zombie_score: Mapped[int] = mapped_column(Integer)
    winner: Mapped[str] = mapped_column(String(10))  # plants | zombies | draw
    mvp: Mapped[str | None] = mapped_column(String(40), nullable=True)


class StreamDestination(Base):
    """Desired configuration for one RTMP destination."""

    __tablename__ = "stream_destinations"
    __table_args__ = (
        CheckConstraint(
            "NOT enabled OR (server_url IS NOT NULL AND encrypted_key IS NOT NULL)",
            name="enabled_stream_has_credentials",
        ),
    )

    platform: Mapped[str] = mapped_column(String(20), primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    server_url: Mapped[str | None] = mapped_column(String(2048))
    encrypted_key: Mapped[bytes | None] = mapped_column(LargeBinary)
