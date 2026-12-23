from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    UniqueConstraint,
    desc,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Player(Base):
    """Persistent player profile keyed by (platform, platform_user_id)."""

    __tablename__ = "players"
    __table_args__ = (
        UniqueConstraint("platform", "platform_user_id", name="uq_players_platform_user"),
        Index("ix_players_total_points_desc", desc("total_points")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    platform: Mapped[str] = mapped_column(String(20))
    platform_user_id: Mapped[str] = mapped_column(String(128))
    username: Mapped[str] = mapped_column(String(80))
    avatar_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    total_points: Mapped[int] = mapped_column(Integer, default=0)
    games_played: Mapped[int] = mapped_column(Integer, default=0)
    games_won: Mapped[int] = mapped_column(Integer, default=0)
    is_banned: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    participations: Mapped[list["MatchParticipant"]] = relationship(back_populates="player")
    portrait: Mapped["PlayerPortrait | None"] = relationship(
        lazy="joined", cascade="all, delete-orphan"
    )

    @property
    def avatar_seed(self) -> str | None:
        return self.portrait.seed if self.portrait else None


class PlayerPortrait(Base):
    """Only store a preference for players who chose a generated portrait."""

    __tablename__ = "player_portraits"
    player_id: Mapped[int] = mapped_column(ForeignKey("players.id", ondelete="CASCADE"), primary_key=True)
    seed: Mapped[str] = mapped_column(String(64))


class ChatRestriction(Base):
    """Timed mute, or a ban applied before the first match creates a player."""

    __tablename__ = "chat_restrictions"
    platform: Mapped[str] = mapped_column(String(20), primary_key=True)
    platform_user_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PointReset(Base):
    """Exclude old awards from period totals without rewriting match history."""

    __tablename__ = "point_resets"
    player_id: Mapped[int] = mapped_column(ForeignKey("players.id", ondelete="CASCADE"), primary_key=True)
    through_match_id: Mapped[int] = mapped_column(Integer)


class Match(Base):
    """One completed mini-game round."""

    __tablename__ = "matches"

    id: Mapped[int] = mapped_column(primary_key=True)
    game_id: Mapped[str] = mapped_column(String(40))
    mode: Mapped[str] = mapped_column(String(20))
    winner_label: Mapped[str] = mapped_column(String(128))
    had_tiebreaker: Mapped[bool] = mapped_column(Boolean, default=False)
    player_count: Mapped[int] = mapped_column(Integer, default=0)
    unranked: Mapped[bool] = mapped_column(Boolean, default=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    ended_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    summary_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    participants: Mapped[list["MatchParticipant"]] = relationship(
        back_populates="match", cascade="all, delete-orphan"
    )


class MatchParticipant(Base):
    """Per-player result within a match."""

    __tablename__ = "match_participants"
    __table_args__ = (
        Index("ix_match_participants_player_match", "player_id", "match_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    match_id: Mapped[int] = mapped_column(ForeignKey("matches.id", ondelete="CASCADE"))
    player_id: Mapped[int] = mapped_column(ForeignKey("players.id", ondelete="CASCADE"))
    team: Mapped[str | None] = mapped_column(String(20), nullable=True)
    game_score: Mapped[int] = mapped_column(Integer, default=0)
    points_awarded: Mapped[int] = mapped_column(Integer, default=0)
    is_winner: Mapped[bool] = mapped_column(Boolean, default=False)

    match: Mapped["Match"] = relationship(back_populates="participants")
    player: Mapped["Player"] = relationship(back_populates="participations")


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
