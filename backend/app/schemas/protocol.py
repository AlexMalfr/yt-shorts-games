from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from app.games.sdk import GameMode, Platform, TeamId

Phase = Literal["INTERMISSION", "PLAYING", "TIEBREAKER", "RESULTS"]


class CommandMeta(BaseModel):
    """Metadata for a registered command exposed to /stream and /play."""

    name: str
    aliases: list[str] = Field(default_factory=list)
    prefix: str = ""
    pattern: str | None = None
    team: TeamId | None = None
    cooldown_sec: float = 0.0
    description: str = ""
    usage: str = ""


class PlayerSummary(BaseModel):
    """Compact player summary for team rosters."""

    player_key: str
    platform: Platform
    username: str
    avatar_url: str | None = None
    avatar_seed: str | None = None
    team: TeamId | None = None


class TeamSnapshot(BaseModel):
    """Snapshot of a single team in the current match."""

    id: TeamId
    name: str
    color_hex: str
    rule: str | None = None
    count: int = 0
    members_preview: list[PlayerSummary] = Field(default_factory=list)


class TeamsPayload(BaseModel):
    """Team distribution payload sent in state updates."""

    strategy: Literal["LIST", "ALPHA_SPLIT"]
    team_a: TeamSnapshot
    team_b: TeamSnapshot


class FeedItem(BaseModel):
    """Public conversation, arrival or command, ordered by arrival within this session."""

    seq: int
    is_command: bool
    is_join: bool = False
    avatar_seed: str | None = None

    username: str
    avatar_url: str | None = None
    platform: Platform
    text: str


class GamePayload(BaseModel):
    """Active mini-game state payload."""

    id: str
    name: str
    mode: GameMode
    commands: list[CommandMeta] = Field(default_factory=list)
    state: dict[str, Any] = Field(default_factory=dict)


class MeState(BaseModel):
    """Personal state included only on /ws/play state updates."""

    player_key: str
    username: str
    team: TeamId | None = None
    pawn_id: str | None = None
    avatar_seed: str | None = None
    score_in_match: int = 0
    global_score: int = 0
    cooldowns_ms: dict[str, int] = Field(default_factory=dict)
    game_state: dict[str, Any] | None = None


class StateUpdatePayload(BaseModel):
    """Full state_update WebSocket payload."""

    type: Literal["state_update"] = "state_update"
    server_ts: float
    phase: Phase
    time_left: float
    active_players_count: int
    game: GamePayload | None = None
    teams: TeamsPayload | None = None
    recent_feed: list[FeedItem] = Field(default_factory=list)
    sfx_events: list[str] = Field(default_factory=list)
    toasts: list[dict[str, Any]] = Field(default_factory=list)
    intermission: dict[str, Any] | None = None
    tiebreaker: dict[str, Any] | None = None
    results: dict[str, Any] | None = None
    me: MeState | None = None


class ActionFeedbackPayload(BaseModel):
    """Direct feedback payload sent to a /ws/play client after an action."""

    type: Literal["action_feedback"] = "action_feedback"
    accepted: bool
    reason: str | None = None
    sfx_id: str | None = None
    command: str | None = None


__all__ = [
    "ActionFeedbackPayload",
    "CommandMeta",
    "FeedItem",
    "GamePayload",
    "MeState",
    "Phase",
    "PlayerSummary",
    "StateUpdatePayload",
    "TeamSnapshot",
    "TeamsPayload",
]
