"""Keep temporary mutes, pre-game bans and score reset boundaries."""

import sqlalchemy as sa
from alembic import op

revision = "0003_moderation"
down_revision = "0002_player_portraits"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "chat_restrictions",
        sa.Column("platform", sa.String(20), primary_key=True),
        sa.Column("platform_user_id", sa.String(128), primary_key=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "point_resets",
        sa.Column("player_id", sa.Integer(), sa.ForeignKey("players.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("through_match_id", sa.Integer(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("point_resets")
    op.drop_table("chat_restrictions")
