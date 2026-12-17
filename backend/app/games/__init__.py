from app.games.registry import (
    GameRegistry,
    default_registry,
    discover_builtin_games,
    register_game,
)
from app.games.router import CommandRouter

discover_builtin_games()

__all__ = [
    "CommandRouter",
    "GameRegistry",
    "default_registry",
    "discover_builtin_games",
    "register_game",
]
