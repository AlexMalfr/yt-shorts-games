from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    youtube_api_key: str | None = None
    ring_buffer_size: int = 100
    host: str = "0.0.0.0"
    port: int = 8000
    youtube_grpc_target: str = "dns:///youtube.googleapis.com:443"


settings = Settings()
