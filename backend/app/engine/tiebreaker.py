from __future__ import annotations

from typing import Any, cast

from app.games.sdk import ActivePlayer, GameMode, GameResult, TeamId


class TieBreaker:
    """Generic 'Hype Rush' tie-breaker counting valid actions during a short burst."""

    def __init__(
        self,
        mode: GameMode,
        contenders: list[str],
        duration_sec: float = 12.0,
    ) -> None:
        self._mode: GameMode = mode
        if mode == "team" and not contenders:
            self._contenders = ["team_a", "team_b"]
        else:
            self._contenders = list(dict.fromkeys(contenders))
        self._contender_set = set(self._contenders)
        self._duration_sec = max(0.0, float(duration_sec))
        self._elapsed = 0.0
        self._counts: dict[str, int] = {key: 0 for key in self._contenders}

    @property
    def is_finished(self) -> bool:
        return self._elapsed >= self._duration_sec

    def register_action(self, player: ActivePlayer) -> bool:
        if self.is_finished:
            return False

        if self._mode == "team":
            if player.team is None or player.team not in self._contender_set:
                return False
            self._counts[player.team] = self._counts.get(player.team, 0) + 1
            return True

        if player.player_key not in self._contender_set:
            return False
        self._counts[player.player_key] = self._counts.get(player.player_key, 0) + 1
        return True

    def tick(self, dt: float) -> bool:
        self._elapsed += max(0.0, dt)
        return self.is_finished

    def resolve(self) -> GameResult:
        summary: dict[str, Any] = {
            "tiebreaker": "hype_rush",
            "mode": self._mode,
            "counts": dict(self._counts),
        }

        if not self._contenders:
            return GameResult(is_tie=False, summary=summary)

        # Python's max() picks the first contender on tie, guaranteeing determinism.
        winner = max(self._contenders, key=lambda key: self._counts.get(key, 0))
        if self._mode == "team":
            return GameResult(
                is_tie=False,
                winner_team=cast(TeamId, winner),
                summary=summary,
            )
        return GameResult(
            is_tie=False,
            winner_player_keys=[winner],
            summary=summary,
        )

    def get_public_state(self) -> dict[str, Any]:
        return {
            "type": "hype_rush",
            "mode": self._mode,
            "contenders": list(self._contenders),
            "counts": dict(self._counts),
            "duration_sec": self._duration_sec,
            "elapsed_sec": min(self._elapsed, self._duration_sec),
            "time_left": max(0.0, round(self._duration_sec - self._elapsed, 3)),
            "finished": self.is_finished,
        }


__all__ = ["TieBreaker"]
