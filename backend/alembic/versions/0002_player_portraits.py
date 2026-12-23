"""Remember web players' portrait choices without modifying existing player rows."""

import sqlalchemy as sa
from alembic import op

revision = "0002_player_portraits"
down_revision = "0001_platform_foundation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "player_portraits",
        sa.Column("player_id", sa.Integer(), sa.ForeignKey("players.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("seed", sa.String(64), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("player_portraits")
