from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = "sqlite:///./app.db"
    cors_origins: list[str] = ["http://localhost:5173"]
    admin_token: SecretStr | None = None
    streamer_token: SecretStr | None = None
    stream_credential_key: SecretStr | None = None

    public_base_url: str = "http://localhost:5173"
    team_list_threshold: int = 20
    chat_rate_limit_sec: float = 1.0
    chat_forbidden_words: str = ""
    intermission_duration_sec: float = 10.0
    results_duration_sec: float = 10.0
    tiebreaker_duration_sec: float = 12.0
    tick_rate_hz: int = 10
    target_player_count: int = Field(default=8, ge=0, le=500)
    youtube_api_key: SecretStr | None = None
    youtube_oauth_access_token: SecretStr | None = None

    model_config = SettingsConfigDict(env_file=".env", env_ignore_empty=True)


settings = Settings()
