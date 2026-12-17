"""platform foundation tables

Revision ID: 0001_platform_foundation
Revises:
Create Date: 2026-12-17

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "0001_platform_foundation"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "players",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("platform", sa.String(length=20), nullable=False),
        sa.Column("platform_user_id", sa.String(length=128), nullable=False),
        sa.Column("username", sa.String(length=80), nullable=False),
        sa.Column("avatar_url", sa.String(length=512), nullable=True),
        sa.Column("total_points", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("games_played", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("games_won", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_banned", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("platform", "platform_user_id", name="uq_players_platform_user"),
    )
    op.create_index(
        "ix_players_total_points_desc",
        "players",
        [sa.desc("total_points")],
    )

    op.create_table(
        "matches",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("game_id", sa.String(length=40), nullable=False),
        sa.Column("mode", sa.String(length=20), nullable=False),
        sa.Column("winner_label", sa.String(length=128), nullable=False),
        sa.Column("had_tiebreaker", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("player_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("unranked", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("summary_json", sa.JSON(), nullable=True),
    )

    op.create_table(
        "match_participants",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("match_id", sa.Integer(), nullable=False),
        sa.Column("player_id", sa.Integer(), nullable=False),
        sa.Column("team", sa.String(length=20), nullable=True),
        sa.Column("game_score", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("points_awarded", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_winner", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.ForeignKeyConstraint(["match_id"], ["matches.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["player_id"], ["players.id"], ondelete="CASCADE"),
    )
    op.create_index(
        "ix_match_participants_player_match",
        "match_participants",
        ["player_id", "match_id"],
    )

    op.create_table(
        "stream_destinations",
        sa.Column("platform", sa.String(length=20), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("server_url", sa.String(length=2048), nullable=True),
        sa.Column("encrypted_key", sa.LargeBinary(), nullable=True),
        sa.CheckConstraint(
            "NOT enabled OR (server_url IS NOT NULL AND encrypted_key IS NOT NULL)",
            name="enabled_stream_has_credentials",
        ),
    )


def downgrade() -> None:
    op.drop_table("stream_destinations")
    op.drop_index("ix_match_participants_player_match", table_name="match_participants")
    op.drop_table("match_participants")
    op.drop_table("matches")
    op.drop_index("ix_players_total_points_desc", table_name="players")
    op.drop_table("players")
