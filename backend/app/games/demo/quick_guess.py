from __future__ import annotations

from typing import Any

from app.games.registry import register_game
from app.games.sdk import (
    ActionFeedback,
    CommandContext,
    GameContext,
    GameModule,
    GameResult,
    command,
    fallback_handler,
)

_CHALLENGES: tuple[tuple[str, str, str], ...] = (
    ("7 + 8 = ?", "15", "Entre 10 et 20"),
    ("12 × 3 = ?", "36", "Multiple de 6"),
    ("25 - 9 = ?", "16", "Carré de 4"),
    ("9 × 9 = ?", "81", "Se termine par 1"),
    ("48 ÷ 6 = ?", "8", "Un chiffre pair"),
    ("15 + 27 = ?", "42", "La réponse universelle"),
    ("100 - 37 = ?", "63", "Multiple de 9"),
    ("11 × 4 = ?", "44", "Deux chiffres identiques"),
)


@register_game
class QuickGuessGame(GameModule):
    """Mini-jeu solo : répondre le plus vite possible aux défis en texte libre."""

    game_id = "quick_guess"
    display_name = "Quick Guess"
    mode = "solo"
    duration_sec = 45

    def on_start(self, ctx: GameContext) -> None:
        self.ctx = ctx
        self.round_index = 0
        self.scores: dict[str, int] = {}
        self.solved_rounds: dict[str, int] = {}
        self.attempts: dict[str, int] = {}
        self.usernames: dict[str, str] = {}
        self.last_winner: str | None = None
        self._player_hints: dict[str, str] = {}
        self._load_challenge(0)

    def _load_challenge(self, index: int) -> None:
        prompt, answer, hint = _CHALLENGES[index % len(_CHALLENGES)]
        self.current_prompt = prompt
        self.current_answer = answer
        self._current_hint = hint
        self._player_hints.clear()

    def _advance_round(self) -> None:
        self.round_index += 1
        self._load_challenge(self.round_index)

    @command(
        "hint",
        aliases=["h"],
        prefix="!",
        cooldown_sec=5.0,
        usage="!hint",
        description="Afficher un indice",
    )
    def handle_hint(self, ctx: CommandContext) -> ActionFeedback:
        pk = ctx.player.player_key
        self._player_hints[pk] = self._current_hint
        self.ctx.emit_toast(f"Indice : {self._current_hint}")
        return ActionFeedback(accepted=True, hide_from_feed=True)

    @fallback_handler(cooldown_sec=0.5)
    def handle_guess(self, ctx: CommandContext) -> ActionFeedback:
        pk = ctx.player.player_key
        self.usernames[pk] = ctx.player.username
        self.attempts[pk] = self.attempts.get(pk, 0) + 1

        guess = ctx.raw_text.strip().lower()
        if guess != self.current_answer.lower():
            return ActionFeedback(accepted=False, reason="wrong_guess")

        self.scores[pk] = self.scores.get(pk, 0) + 10
        self.solved_rounds[pk] = self.solved_rounds.get(pk, 0) + 1
        self.last_winner = ctx.player.username
        self._advance_round()
        return ActionFeedback(accepted=True, sfx_id="correct_guess")

    def on_tick(self, dt: float, elapsed: float) -> bool:
        return False

    def get_public_state(self) -> dict[str, Any]:
        top = sorted(self.scores.items(), key=lambda item: item[1], reverse=True)[:5]
        return {
            "round": self.round_index + 1,
            "prompt": self.current_prompt,
            "answer_length": len(self.current_answer),
            "last_winner": self.last_winner,
            "leaderboard": [
                {"username": self.usernames.get(pk, pk), "score": score}
                for pk, score in top
            ],
        }

    def get_player_state(self, player_key: str) -> dict[str, Any] | None:
        return {
            "score": self.scores.get(player_key, 0),
            "solved": self.solved_rounds.get(player_key, 0),
            "attempts": self.attempts.get(player_key, 0),
            "hint": self._player_hints.get(player_key),
        }

    def get_results(self) -> GameResult:
        if not self.scores:
            return GameResult(is_tie=True, scores_by_player={})
        max_score = max(self.scores.values())
        if max_score <= 0:
            return GameResult(is_tie=True, scores_by_player=dict(self.scores))
        winners = [pk for pk, score in self.scores.items() if score == max_score]
        return GameResult(
            is_tie=len(winners) > 1,
            winner_player_keys=winners,
            scores_by_player=dict(self.scores),
            summary={"rounds_played": self.round_index + 1},
        )
