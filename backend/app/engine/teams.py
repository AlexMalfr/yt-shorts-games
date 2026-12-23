from __future__ import annotations

import unicodedata
from typing import Any, Literal

from app.games.sdk import ActivePlayer, TeamId, TeamsConfig

Strategy = Literal["LIST", "ALPHA_SPLIT"]


def _extract_initial(username: str) -> str:
    """Return the first uppercase ASCII alphanumeric char from username, else 'A'."""
    normalized = unicodedata.normalize("NFKD", username.strip())
    for ch in normalized:
        if unicodedata.combining(ch):
            continue
        upper = ch.upper()
        if "A" <= upper <= "Z" or "0" <= upper <= "9":
            return upper
    return "A"


def _build_alias_triggers(default_cmd: str, aliases: list[str]) -> set[str]:
    return {
        name.strip().lower()
        for name in (default_cmd, *aliases)
        if name.strip() and not name.strip().startswith(("!", "/"))
    }


class TeamManager:
    """Hybrid team assignment (round-robin LIST <= threshold, then ALPHA_SPLIT)."""

    def __init__(
        self,
        config: TeamsConfig | None = None,
        threshold: int = 20,
        allow_manual: bool = True,
    ) -> None:
        self._config = config or TeamsConfig()
        self._threshold = max(0, threshold)
        self._allow_manual = allow_manual
        self._strategy: Strategy = "LIST"
        self._pivot: str | None = None
        self._players: dict[str, ActivePlayer] = {}
        self._team_a_triggers = _build_alias_triggers("team1", self._config.team_a.aliases)
        self._team_b_triggers = _build_alias_triggers("team2", self._config.team_b.aliases)

    @property
    def strategy(self) -> Strategy:
        return self._strategy

    @property
    def pivot(self) -> str | None:
        return self._pivot

    def get_team(self, player_key: str) -> TeamId | None:
        player = self._players.get(player_key)
        return player.team if player is not None else None

    def get_members(self, team: TeamId) -> list[ActivePlayer]:
        return [p for p in self._players.values() if p.team == team]

    def count(self, team: TeamId) -> int:
        return sum(1 for p in self._players.values() if p.team == team)

    def _compute_median_pivot(self) -> str:
        if not self._players:
            return "M"
        letters: list[str] = []
        for player in self._players.values():
            ch = _extract_initial(player.username)
            letters.append(ch if "A" <= ch <= "Z" else "A")
        letters.sort()
        median = letters[(len(letters) - 1) // 2]
        if median >= "Z":
            return "Y"
        return median

    def _team_for_username(self, username: str) -> TeamId:
        pivot = self._pivot or "M"
        initial = _extract_initial(username)
        if initial < "A" or initial <= pivot:
            return "team_a"
        return "team_b"

    def assign_player(self, player: ActivePlayer) -> TeamId:
        existing = self._players.get(player.player_key)
        if existing is not None and existing.team is not None:
            player.team = existing.team
            self._players[player.player_key] = player
            return existing.team

        if self._strategy == "LIST" and len(self._players) >= self._threshold:
            self._strategy = "ALPHA_SPLIT"
            self._pivot = self._compute_median_pivot()

        # Fillable slots belong to a team. Prefer a slot on the side with fewer
        # fixed participants so consecutive arrivals don't all end up on the same side.
        slots = set() if player.is_filler else {
            p.team for p in self._players.values() if p.is_filler
        }
        if slots:
            fixed_a = sum(not p.is_filler for p in self.get_members("team_a"))
            fixed_b = sum(not p.is_filler for p in self.get_members("team_b"))
            prefer_a = "team_a" in slots and ("team_b" not in slots or fixed_a <= fixed_b)
            team: TeamId = "team_a" if prefer_a else "team_b"
        elif self._strategy == "LIST" or player.is_bot:
            team = (
                "team_a" if self.count("team_a") <= self.count("team_b") else "team_b"
            )
        else:
            team = self._team_for_username(player.username)

        player.team = team
        self._players[player.player_key] = player
        return team

    def remove_player(self, player_key: str) -> None:
        """Remove a player (e.g. rolling back a rejected drop-in) and revert ALPHA_SPLIT if at/below threshold."""
        removed = self._players.pop(player_key, None)
        if removed is not None:
            removed.team = None
        if self._strategy == "ALPHA_SPLIT" and len(self._players) <= self._threshold:
            self._strategy = "LIST"
            self._pivot = None

    def try_switch(self, player: ActivePlayer, target_team: TeamId) -> tuple[bool, str | None]:
        if not self._allow_manual:
            return False, "manual_team_disabled"

        existing = self._players.get(player.player_key)
        current_team = existing.team if existing is not None else None
        if current_team == target_team:
            return False, "already_on_team"

        count_a = self.count("team_a")
        count_b = self.count("team_b")
        current_diff = abs(count_a - count_b)

        if current_team is None:
            total = len(self._players) + 1
            new_a = count_a + (1 if target_team == "team_a" else 0)
            new_b = count_b + (1 if target_team == "team_b" else 0)
        else:
            total = len(self._players)
            new_a = count_a + (1 if target_team == "team_a" else -1)
            new_b = count_b + (1 if target_team == "team_b" else -1)

        new_diff = abs(new_a - new_b)
        max_diff = max(2, int(total * 0.2))
        if new_diff > max_diff and new_diff >= current_diff:
            return False, "team_imbalance"

        player.team = target_team
        self._players[player.player_key] = player
        return True, None

    def try_handle_team_command(
        self, player: ActivePlayer, raw_text: str
    ) -> tuple[bool, TeamId | None, str | None]:
        tokens = raw_text.strip().split()
        if len(tokens) != 1:
            return False, None, None

        cmd = tokens[0].lower()
        target: TeamId | None = None
        if cmd in self._team_a_triggers:
            target = "team_a"
        elif cmd in self._team_b_triggers:
            target = "team_b"

        if target is None:
            return False, None, None

        ok, err = self.try_switch(player, target)
        if ok:
            return True, target, None
        return True, None, err

    def _build_team_snapshot(
        self, team_id: TeamId, rule: str | None, full_roster: bool
    ) -> dict[str, Any]:
        definition = self._config.team_a if team_id == "team_a" else self._config.team_b
        members = self.get_members(team_id)
        # Keep people ahead of simulated players in crowded previews.
        if full_roster and len(members) > 200:
            members.sort(key=lambda member: member.is_bot)
        members_preview = (
            [
                {
                    "player_key": p.pawn_id,
                    "avatar_seed": p.avatar_seed or p.username,
                    "platform": p.platform,
                    "username": p.username,
                    "avatar_url": p.avatar_url,
                    "team": p.team,
                }
                for p in members[:200]
            ]
            if full_roster or self._strategy == "LIST"
            else []
        )
        return {
            "id": team_id,
            "name": definition.name,
            "color_hex": definition.color_hex,
            "rule": rule,
            "count": len(members),
            "members_preview": members_preview,
        }

    def to_payload(self, *, full_roster: bool = False) -> dict[str, Any]:
        if self._strategy == "ALPHA_SPLIT":
            pivot = self._pivot or "M"
            next_letter = chr(ord(pivot) + 1)
            rule_a: str | None = f"A\u2013{pivot}"
            rule_b: str | None = f"{next_letter}\u2013Z"
        else:
            rule_a = None
            rule_b = None

        return {
            "strategy": self._strategy,
            "team_a": self._build_team_snapshot("team_a", rule_a, full_roster),
            "team_b": self._build_team_snapshot("team_b", rule_b, full_roster),
        }


__all__ = ["TeamManager"]
