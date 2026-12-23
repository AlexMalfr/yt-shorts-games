from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.chat.base import AdapterRuntimeStatus


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    db_ok: bool
    adapters: dict[str, Any] = Field(default_factory=dict)
    phase: str
    active_game: str | None = None


class LeaderboardEntry(BaseModel):
    rank: int
    id: int
    platform: str
    username: str
    avatar_url: str | None = None
    avatar_seed: str | None = None
    total_points: int
    games_played: int
    games_won: int
    last_seen_at: datetime | None = None


class LeaderboardResponse(BaseModel):
    total: int
    items: list[LeaderboardEntry] = Field(default_factory=list)


class BadgeOut(BaseModel):
    id: str
    name: str
    description: str


class PlayerRecentMatch(BaseModel):
    match_id: int
    game_id: str
    mode: str
    winner_label: str
    winner_username: str | None = None
    team: str | None = None
    game_score: int
    points_awarded: int
    is_winner: bool
    unranked: bool
    ended_at: datetime


class PlayerProfileResponse(BaseModel):
    id: int
    platform: str
    platform_user_id: str
    username: str
    avatar_url: str | None = None
    avatar_seed: str | None = None
    total_points: int
    games_played: int
    games_won: int
    is_banned: bool
    created_at: datetime
    last_seen_at: datetime
    rank: int | None
    badges: list[BadgeOut] = Field(default_factory=list)
    recent_matches: list[PlayerRecentMatch] = Field(default_factory=list)


class MatchSummaryOut(BaseModel):
    id: int
    game_id: str
    mode: str
    winner_label: str
    winner_username: str | None = None
    had_tiebreaker: bool
    player_count: int
    unranked: bool
    started_at: datetime
    ended_at: datetime
    summary_json: dict[str, Any] | None = None


class NextGameRequest(BaseModel):
    game_id: str | None = None


class RotationUpdateRequest(BaseModel):
    pool: list[str] | None = None
    queue: list[str] | None = None
    target_player_count: int | None = Field(default=None, ge=0, le=500)


class AnnounceRequest(BaseModel):
    message: str = Field(min_length=1, max_length=200, description="Annonce de six lignes maximum")

    @field_validator("message")
    @classmethod
    def validate_announcement(cls, message: str) -> str:
        text = message.replace("\r\n", "\n").replace("\r", "\n").strip()
        if not text or text.count("\n") >= 6:
            raise ValueError("Saisir une annonce de une à six lignes.")
        return text


class ChatSendRequest(BaseModel):
    message: str = Field(min_length=1, max_length=200)
    platforms: list[Literal["youtube", "tiktok"]] | None = None


class ChatSendPlatformResult(BaseModel):
    platform: str
    sent: bool
    detail: str | None = None


class ChatSendOut(BaseModel):
    ok: bool
    results: list[ChatSendPlatformResult] = Field(default_factory=list)


class AdapterConfigRequest(BaseModel):
    enabled: bool
    video_id: str | None = Field(default=None, max_length=128)
    live_chat_id: str | None = Field(default=None, max_length=256)
    handle: str | None = Field(default=None, max_length=128)
    unique_id: str | None = Field(default=None, max_length=128)


class SimulatorConfigRequest(BaseModel):
    enabled: bool
    count: int = Field(default=0, ge=0, le=200)
    rate_per_sec: float = Field(default=1.0, ge=0.0, le=50.0)
    unranked: bool = True


class BanRequest(BaseModel):
    platform: str = Field(min_length=1, max_length=20)
    platform_user_id: str = Field(min_length=1, max_length=128)
    banned: bool


class BanEntryOut(BaseModel):
    platform: str
    platform_user_id: str
    username: str | None = None


class MuteRequest(BaseModel):
    minutes: int = Field(ge=1, le=1440, strict=True)


class MuteEntryOut(BanEntryOut):
    expires_at: datetime


class ModerationPlayerOut(BanEntryOut):
    id: int | None
    total_points: int
    avatar_url: str | None
    avatar_seed: str | None


class AdminApiError(BaseModel):
    detail: str


class RotationStateOut(BaseModel):
    registered_games: list[str]
    pool: list[str]
    queue: list[str]
    pool_index: int
    current_game_id: str | None = None


class RotationOut(RotationStateOut):
    target_player_count: int


class WsClientCountsOut(BaseModel):
    stream: int
    play: int


class SimulatorStatusOut(BaseModel):
    enabled: bool
    count: int
    rate_per_sec: float
    unranked: bool
    running: bool
    emitted_count: int


class AdminStatusOut(BaseModel):
    human_count: int
    filler_count: int
    phase: str
    time_left: float
    active_players_count: int
    current_game_id: str | None = None
    target_player_count: int
    rotation: RotationStateOut
    ws_clients: WsClientCountsOut
    simulator: SimulatorStatusOut
    adapters: dict[str, AdapterRuntimeStatus] = Field(default_factory=dict)


class NextGameOut(BaseModel):
    ok: bool
    phase: str
    game_id: str | None = None


class TiebreakerOut(BaseModel):
    ok: bool
    phase: str


class AnnounceOut(BaseModel):
    ok: bool


class BanStatusOut(BaseModel):
    platform: str
    platform_user_id: str
    banned: bool
