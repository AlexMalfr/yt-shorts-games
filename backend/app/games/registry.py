from __future__ import annotations

from collections import deque
from importlib import import_module
from typing import Any

from app.games.sdk import GameModule


class GameRegistry:
    """Registre central des mini-jeux et de leur rotation."""

    def __init__(self) -> None:
        self._games: dict[str, type[GameModule]] = {}
        self._pool: list[str] | None = None
        self._queue: deque[str] = deque()
        self._pool_index: int = 0
        self._current_game_id: str | None = None

    def register(self, cls: type[GameModule]) -> type[GameModule]:
        if not (isinstance(cls, type) and issubclass(cls, GameModule)):
            raise TypeError(f"{cls!r} must be a GameModule subclass")
        game_id = getattr(cls, "game_id", "")
        if not isinstance(game_id, str) or not game_id.strip():
            raise ValueError(f"{cls.__name__} must define a non-empty game_id")
        self._games[game_id] = cls
        return cls

    def _effective_pool(self) -> list[str]:
        if self._pool is not None:
            return list(self._pool)
        return list(self._games.keys())

    def list_games(self) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        for game_id, cls in self._games.items():
            result.append(
                {
                    "game_id": game_id,
                    "display_name": cls.display_name,
                    "mode": cls.mode,
                    "duration_sec": cls.duration_sec,
                    "grace_period_sec": cls.grace_period_sec,
                    "allow_manual_team": cls.allow_manual_team,
                    "teams_config": cls.teams_config.model_dump(),
                    "commands": [cmd.model_dump() for cmd in cls.get_commands()],
                }
            )
        return result

    def create(self, game_id: str) -> GameModule:
        cls = self._games.get(game_id)
        if cls is None:
            raise KeyError(f"Unknown game_id: {game_id!r}")
        return cls()

    def set_pool(self, game_ids: list[str]) -> None:
        if not game_ids:
            raise ValueError("Pool cannot be empty")
        unknown = [gid for gid in game_ids if gid not in self._games]
        if unknown:
            raise ValueError(f"Unknown game_id(s) in pool: {unknown}")
        self._pool = list(game_ids)
        self._pool_index = 0

    def set_queue(self, game_ids: list[str]) -> None:
        unknown = [gid for gid in game_ids if gid not in self._games]
        if unknown:
            raise ValueError(f"Unknown game_id(s) in queue: {unknown}")
        self._queue = deque(game_ids)

    def upcoming(self) -> type[GameModule] | None:
        pool = self._effective_pool()
        if not self._queue and not pool:
            return None
        name = self._queue[0] if self._queue else pool[self._pool_index % len(pool)]
        return self._games[name]

    def preview(self) -> dict[str, str] | None:
        cls = self.upcoming()
        if cls is None:
            return None
        return {"name": cls.display_name, "usage": " · ".join(c.usage for c in cls.get_commands())}

    def next_game_id(self) -> str:
        if self._queue:
            gid = self._queue.popleft()
            self._current_game_id = gid
            return gid

        pool = self._effective_pool()
        if not pool:
            raise RuntimeError("No games registered in GameRegistry")
        gid = pool[self._pool_index % len(pool)]
        self._pool_index = (self._pool_index + 1) % len(pool)
        self._current_game_id = gid
        return gid

    def get_state(self) -> dict[str, Any]:
        return {
            "registered_games": list(self._games.keys()),
            "pool": self._effective_pool(),
            "queue": list(self._queue),
            "pool_index": self._pool_index,
            "current_game_id": self._current_game_id,
        }


default_registry = GameRegistry()


def register_game(cls: type[GameModule]) -> type[GameModule]:
    """Décorateur enregistrant un GameModule dans default_registry."""
    return default_registry.register(cls)


def discover_builtin_games() -> None:
    """Importe les modules de jeux intégrés pour garantir leur enregistrement."""
    import_module("app.games.garden")
    import_module("app.games.quiz")
    import_module("app.games.maze")


__all__ = [
    "GameRegistry",
    "default_registry",
    "discover_builtin_games",
    "register_game",
]
