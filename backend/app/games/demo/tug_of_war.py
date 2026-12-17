from __future__ import annotations

from typing import Any

from app.games.registry import register_game
from app.games.sdk import (
    ActionFeedback,
    CommandContext,
    GameContext,
    GameModule,
    GameResult,
    TeamDefinition,
    TeamsConfig,
    command,
)


@register_game
class TugOfWarGame(GameModule):
    """Mini-jeu en équipe : tirer la corde vers son camp."""

    game_id = "tug_of_war"
    display_name = "Tir à la corde"
    mode = "team"
    duration_sec = 45
    teams_config = TeamsConfig(
        team_a=TeamDefinition(name="Bleus", color_hex="#3b82f6", aliases=["!bleu"]),
        team_b=TeamDefinition(name="Rouges", color_hex="#ef4444", aliases=["!rouge"]),
    )

    def on_start(self, ctx: GameContext) -> None:
        self.ctx = ctx
        self.position = 0.0  # -100 (team_a gagne) à +100 (team_b gagne)
        self.pulls: dict[str, int] = {}

    @command(
        "pull",
        aliases=["p"],
        prefix="!",
        cooldown_sec=1.5,
        usage="!pull [1-3]",
        description="Tirer la corde",
    )
    def handle_pull(self, ctx: CommandContext, power: int = 1) -> ActionFeedback:
        if ctx.player.team not in ("team_a", "team_b"):
            return ActionFeedback(accepted=False, reason="no_team")
        power = max(1, min(3, power))
        delta = -power if ctx.player.team == "team_a" else power
        self.position = max(-100.0, min(100.0, self.position + delta))
        self.pulls[ctx.player.player_key] = self.pulls.get(ctx.player.player_key, 0) + power
        return ActionFeedback(accepted=True, sfx_id="rope_pull")

    def on_tick(self, dt: float, elapsed: float) -> bool:
        return abs(self.position) >= 100.0

    def get_public_state(self) -> dict[str, Any]:
        return {"position": self.position}

    def get_player_state(self, player_key: str) -> dict[str, Any] | None:
        return {"my_pulls": self.pulls.get(player_key, 0)}

    def get_results(self) -> GameResult:
        if self.position == 0.0:
            return GameResult(is_tie=True, scores_by_player=dict(self.pulls))
        winner = "team_a" if self.position < 0 else "team_b"
        return GameResult(winner_team=winner, scores_by_player=dict(self.pulls))
