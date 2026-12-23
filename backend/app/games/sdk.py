from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime
from re import Match
from typing import Annotated, Any, Callable, Literal, Protocol, runtime_checkable
from uuid import uuid4

from pydantic import BaseModel, Field, SkipValidation

Platform = Literal["youtube", "tiktok", "twitch", "web", "bot"]
TeamId = Literal["team_a", "team_b"]
GameMode = Literal["team", "solo"]


class _GreedyStrMarker:
    """Marker metadata for GreedyStr parameter annotations."""


GreedyStr = Annotated[str, _GreedyStrMarker()]


class ActivePlayer(BaseModel):
    """Représentation en mémoire d'un joueur actif dans la manche."""

    pawn_id: str = Field(default_factory=lambda: uuid4().hex[:16])
    player_key: str  # Clé unique en mémoire : f"{platform}:{platform_user_id}"
    platform: Platform
    platform_user_id: str
    username: str  # Sanitisé, max 24 caractères
    avatar_url: str | None = None
    avatar_seed: str | None = None
    team: TeamId | None = None  # Toujours None si mode == "solo"
    is_bot: bool = False
    joined_at: datetime

    @property
    def is_filler(self) -> bool:
        return self.is_bot and self.platform == "bot" and self.platform_user_id.startswith("auto-")


class TeamDefinition(BaseModel):
    """Personnalisation d'un camp par un mini-jeu en équipe."""

    name: str
    color_hex: str
    aliases: list[str] = Field(default_factory=list)


class TeamsConfig(BaseModel):
    team_a: TeamDefinition = Field(
        default_factory=lambda: TeamDefinition(name="Équipe A", color_hex="#3b82f6")
    )
    team_b: TeamDefinition = Field(
        default_factory=lambda: TeamDefinition(name="Équipe B", color_hex="#ef4444")
    )


class CommandSpec(BaseModel):
    """Métadonnées d'une commande enregistrée (exposées au HUD /stream et à /play)."""

    name: str
    aliases: list[str] = Field(default_factory=list)
    prefix: Literal[""] = ""
    pattern: str | None = None
    team: TeamId | None = None
    cooldown_sec: float = 0.0
    hide_from_feed: bool = False
    description: str = ""
    usage: str = ""
    handler_name: str


class FallbackHandlerSpec(BaseModel):
    """Métadonnées d'un @fallback_handler enregistré sur un GameModule."""

    team: TeamId | None = None
    cooldown_sec: float = 0.0
    hide_from_feed: bool = False
    handler_name: str


class ActionFeedback(BaseModel):
    """Résultat retourné par un handler de commande."""

    accepted: bool = True
    reason: str | None = None
    hide_from_feed: bool | None = None
    defer_feed: bool = False
    sfx_id: str | None = None
    cooldown_override_sec: float | None = None


@runtime_checkable
class TeamView(Protocol):
    """Vue en lecture sur le TeamManager fournie au GameModule."""

    def get_team(self, player_key: str) -> TeamId | None: ...
    def get_members(self, team: TeamId) -> list[ActivePlayer]: ...
    def count(self, team: TeamId) -> int: ...


@runtime_checkable
class GameContext(Protocol):
    """Services de la plateforme exposés au mini-jeu."""

    @property
    def players(self) -> dict[str, ActivePlayer]: ...

    @property
    def teams(self) -> TeamView | None: ...

    @property
    def elapsed_sec(self) -> float: ...

    @property
    def duration_sec(self) -> int: ...

    def reveal_commands(self) -> None: ...

    def emit_sfx(self, sfx_id: str) -> None: ...
    def emit_toast(self, message: str, team: TeamId | None = None) -> None: ...


@runtime_checkable
class SetupContext(Protocol):
    """Contexte asynchrone passé à setup() avant le démarrage de la manche."""

    def get_db_session(self) -> Any: ...


class CommandContext(BaseModel):
    """Contexte passé en premier argument de tout handler @command / @fallback_handler."""

    model_config = {"arbitrary_types_allowed": True}

    player: ActivePlayer
    game_ctx: Annotated[GameContext, SkipValidation()]
    raw_text: str
    matched_command: str | None = None
    regex_match: Match[str] | None = None


class GameResult(BaseModel):
    """Résultat final d'une manche retourné par get_results()."""

    is_tie: bool = False
    winner_team: TeamId | None = None
    winner_player_keys: list[str] = Field(default_factory=list)
    scores_by_player: dict[str, int] = Field(default_factory=dict)
    summary: dict[str, Any] = Field(default_factory=dict)


def command(
    name: str,
    *,
    aliases: tuple[str, ...] | list[str] = (),
    prefix: Literal[""] = "",
    pattern: str | None = None,
    team: TeamId | None = None,
    cooldown_sec: float = 0.0,
    hide_from_feed: bool = False,
    description: str = "",
    usage: str = "",
) -> Callable[[Callable[..., ActionFeedback | None]], Callable[..., ActionFeedback | None]]:
    """Déclare une commande sur une méthode synchrone de GameModule."""

    def decorator(
        fn: Callable[..., ActionFeedback | None],
    ) -> Callable[..., ActionFeedback | None]:
        spec = CommandSpec(
            name=name,
            aliases=list(aliases),
            prefix=prefix,
            pattern=pattern,
            team=team,
            cooldown_sec=cooldown_sec,
            hide_from_feed=hide_from_feed,
            description=description,
            usage=usage,
            handler_name=fn.__name__,
        )
        setattr(fn, "_command_spec", spec)
        return fn

    return decorator


def fallback_handler(
    *,
    team: TeamId | None = None,
    cooldown_sec: float = 0.0,
    hide_from_feed: bool = False,
) -> Callable[[Callable[[Any, CommandContext], ActionFeedback | None]], Callable[..., ActionFeedback | None]]:
    """Déclare le handler appelé pour les messages qui ne matchent aucune @command."""

    def decorator(
        fn: Callable[[Any, CommandContext], ActionFeedback | None],
    ) -> Callable[..., ActionFeedback | None]:
        spec = FallbackHandlerSpec(
            team=team,
            cooldown_sec=cooldown_sec,
            hide_from_feed=hide_from_feed,
            handler_name=fn.__name__,
        )
        setattr(fn, "_fallback_spec", spec)
        return fn

    return decorator


class GameModule(ABC):
    """Classe de base de tout mini-jeu."""

    game_id: str
    display_name: str
    mode: GameMode
    duration_sec: int = 120
    grace_period_sec: float = 0.0
    allow_manual_team: bool = True
    auto_tiebreaker: bool = True
    bot_choices: str = ""
    teams_config: TeamsConfig = TeamsConfig()

    async def setup(self, ctx: SetupContext) -> None:
        """Optionnel : préchargement asynchrone avant on_start()."""

    @abstractmethod
    def on_start(self, ctx: GameContext) -> None:
        """Initialise l'état de la manche avec les joueurs déjà ready."""

    def time_remaining(self, elapsed: float) -> float:
        """A game may replace the fixed countdown with a renewable inactivity limit."""
        return max(0.0, self.duration_sec - elapsed)

    def accepts_join(self) -> bool:
        return True

    def on_player_join(self, player: ActivePlayer) -> None:
        """Optionnel : appelé quand un joueur rejoint en cours de manche (drop-in)."""

    def on_filler_removed(self, player: ActivePlayer) -> None:
        """Drop transient state for an automatic bot that yielded its slot."""

    def on_player_team_change(
        self, player: ActivePlayer, old_team: TeamId, new_team: TeamId
    ) -> None:
        """Optionnel : appelé si un joueur change d'équipe manuellement."""

    @abstractmethod
    def on_tick(self, dt: float, elapsed: float) -> bool:
        """Appelé à ~10 Hz. Retourne True pour terminer la manche immédiatement."""

    @abstractmethod
    def get_public_state(self) -> dict[str, Any]:
        """État JSON sérialisable diffusé à /stream et /play."""

    def get_player_state(self, player_key: str) -> dict[str, Any] | None:
        """Optionnel : état privé envoyé dans `me.game_state` sur /play."""
        return None

    @abstractmethod
    def get_results(self) -> GameResult:
        """Appelé en fin de manche pour le tie-breaker, le scoring et la phase RESULTS."""

    @classmethod
    def get_commands(cls) -> list[CommandSpec]:
        """Introspecte et retourne les commandes déclarées via @command sur la classe."""
        ordered_names: list[str] = []
        seen: set[str] = set()
        for base in reversed(cls.__mro__):
            if base in (object, ABC, GameModule):
                continue
            for attr_name in base.__dict__:
                if attr_name not in seen:
                    seen.add(attr_name)
                    ordered_names.append(attr_name)

        commands: list[CommandSpec] = []
        for attr_name in ordered_names:
            member = getattr(cls, attr_name, None)
            spec = getattr(member, "_command_spec", None)
            if isinstance(spec, CommandSpec):
                commands.append(spec)
        return commands

    @classmethod
    def get_fallback_handler(cls) -> FallbackHandlerSpec | None:
        """Retourne les métadonnées du @fallback_handler s'il existe."""
        resolved: FallbackHandlerSpec | None = None
        for base in reversed(cls.__mro__):
            if base in (object, ABC, GameModule):
                continue
            for attr_name in base.__dict__:
                member = getattr(cls, attr_name, None)
                spec = getattr(member, "_fallback_spec", None)
                if isinstance(spec, FallbackHandlerSpec):
                    resolved = spec
        return resolved


__all__ = [
    "ActionFeedback",
    "ActivePlayer",
    "CommandContext",
    "CommandSpec",
    "FallbackHandlerSpec",
    "GameContext",
    "GameMode",
    "GameModule",
    "GameResult",
    "GreedyStr",
    "Platform",
    "SetupContext",
    "TeamDefinition",
    "TeamId",
    "TeamView",
    "TeamsConfig",
    "_GreedyStrMarker",
    "command",
    "fallback_handler",
]
