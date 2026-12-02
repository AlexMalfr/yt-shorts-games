from enum import StrEnum
from secrets import compare_digest
from time import monotonic
from typing import Annotated
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import StreamDestination


class StreamPlatform(StrEnum):
    YOUTUBE = "youtube"
    TIKTOK = "tiktok"


class EncoderState(StrEnum):
    STARTING = "starting"
    ENCODING = "encoding"
    RETRYING = "retrying"


class StreamerStatus(BaseModel):
    online: bool
    destinations: dict[StreamPlatform, EncoderState] = Field(default_factory=dict)


class WorkerDestination(BaseModel):
    platform: StreamPlatform
    server_url: str
    stream_key: str


DEFAULT_SERVERS = {
    StreamPlatform.YOUTUBE: "rtmps://a.rtmps.youtube.com/live2",
    StreamPlatform.TIKTOK: None,
}


class StreamDestinationOut(BaseModel):
    platform: StreamPlatform
    server_url: str | None
    enabled: bool = Field(description="Activation souhaitée de la destination.")
    has_stream_key: bool


class StreamDestinationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    server_url: str | None = Field(
        max_length=2048,
        description="Adresse du serveur RTMP(S), sans clé ni paramètres.",
        examples=["rtmps://a.rtmps.youtube.com/live2"],
    )
    enabled: bool
    stream_key: SecretStr | None = Field(
        default=None,
        min_length=1,
        max_length=2048,
        description="Omettre pour conserver la clé, envoyer null pour la supprimer.",
        json_schema_extra={"writeOnly": True},
    )

    @field_validator("server_url")
    @classmethod
    def validate_server_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if any(not 33 <= ord(char) <= 126 or char in "\\|?#" for char in value):
            raise ValueError("Adresse RTMP(S) invalide.")
        address = urlsplit(value)
        if (
            address.scheme not in {"rtmp", "rtmps"}
            or not address.hostname
            or address.username is not None
            or address.port == 0
        ):
            raise ValueError("Adresse RTMP(S) invalide.")
        return value

    @field_validator("stream_key")
    @classmethod
    def validate_stream_key(cls, value: SecretStr | None) -> SecretStr | None:
        if value is not None and any(
            not 33 <= ord(char) <= 126 or char in "|#" for char in value.get_secret_value()
        ):
            raise ValueError("Clé de diffusion invalide.")
        return value


class ApiError(BaseModel):
    detail: str


class StreamAdminRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request):
            try:
                response = await handler(request)
            except RequestValidationError:
                # The default validation response includes the submitted input.
                raise HTTPException(
                    status_code=422,
                    detail="Vérifiez la plateforme, l’adresse RTMP(S) et le format de la clé.",
                ) from None
            response.headers["Cache-Control"] = "no-store"
            return response

        return handle


admin_bearer = HTTPBearer(auto_error=False, scheme_name="AdminBearer")
worker_bearer = HTTPBearer(auto_error=False, scheme_name="StreamerBearer")


def require_admin(
    authorization: Annotated[HTTPAuthorizationCredentials | None, Depends(admin_bearer)],
) -> None:
    require_bearer(authorization, settings.admin_token, "ADMIN_TOKEN")


def require_worker(
    authorization: Annotated[HTTPAuthorizationCredentials | None, Depends(worker_bearer)],
) -> None:
    if settings.streamer_token is not None and settings.admin_token is not None:
        if compare_digest(
            settings.streamer_token.get_secret_value().encode(),
            settings.admin_token.get_secret_value().encode(),
        ):
            raise HTTPException(status_code=503, detail="STREAMER_TOKEN doit être distinct d’ADMIN_TOKEN.")
    require_bearer(authorization, settings.streamer_token, "STREAMER_TOKEN")


def require_bearer(
    authorization: HTTPAuthorizationCredentials | None, token: SecretStr | None, label: str
) -> None:
    if token is None:
        raise HTTPException(status_code=503, detail=f"{label} doit être configuré.")
    if authorization is None or not compare_digest(
        authorization.credentials.encode(), token.get_secret_value().encode()
    ):
        raise HTTPException(
            status_code=401,
            detail="Token d’accès invalide ou manquant.",
            headers={"WWW-Authenticate": "Bearer"},
        )


def credential_cipher() -> Fernet:
    key = settings.stream_credential_key
    if key is not None:
        try:
            return Fernet(key.get_secret_value().encode())
        except ValueError:
            pass
    raise HTTPException(status_code=503, detail="Configurez une clé STREAM_CREDENTIAL_KEY valide.")


def seed_stream_destinations(db: Session) -> None:
    existing = set(db.scalars(select(StreamDestination.platform)))
    db.add_all(
        StreamDestination(platform=platform, server_url=server_url)
        for platform, server_url in DEFAULT_SERVERS.items()
        if platform not in existing
    )


def summarize(destination: StreamDestination) -> StreamDestinationOut:
    return StreamDestinationOut(
        platform=StreamPlatform(destination.platform),
        server_url=destination.server_url,
        enabled=destination.enabled,
        has_stream_key=destination.encrypted_key is not None,
    )


router = APIRouter(
    prefix="/api/admin/streams",
    tags=["Administration des streams"],
    dependencies=[Depends(require_admin)],
    route_class=StreamAdminRoute,
    responses={
        401: {"model": ApiError, "description": "Token administrateur manquant ou invalide."},
        503: {"model": ApiError, "description": "Configuration serveur requise."},
    },
)
Database = Annotated[Session, Depends(get_db)]

worker_router = APIRouter(
    prefix="/internal/streamer",
    include_in_schema=False,
    dependencies=[Depends(require_worker)],
    route_class=StreamAdminRoute,
)


@worker_router.get("/destinations")
def worker_destinations(db: Database) -> list[WorkerDestination]:
    destinations = db.scalars(
        select(StreamDestination).where(StreamDestination.enabled.is_(True))
    ).all()
    if not destinations:
        return []
    cipher = credential_cipher()
    try:
        return [
            WorkerDestination(
                platform=destination.platform,
                server_url=destination.server_url,
                stream_key=cipher.decrypt(destination.encrypted_key).decode(),
            )
            for destination in destinations
        ]
    except InvalidToken:
        raise HTTPException(status_code=503, detail="Clé de diffusion illisible.") from None


@worker_router.post("/status", status_code=204)
async def update_worker_status(
    destinations: dict[StreamPlatform, EncoderState], request: Request
) -> Response:
    request.app.state.streamer_status = (monotonic(), destinations)
    return Response(status_code=204)


@router.get("/status", summary="Lire l’état du service de diffusion")
async def get_worker_status(request: Request) -> StreamerStatus:
    status = getattr(request.app.state, "streamer_status", None)
    if status is None or monotonic() - status[0] > 15:
        return StreamerStatus(online=False)
    return StreamerStatus(online=True, destinations=status[1])


@router.get("", summary="Lister les destinations")
def list_streams(db: Database) -> list[StreamDestinationOut]:
    destinations = {
        destination.platform: destination for destination in db.scalars(select(StreamDestination))
    }
    return [summarize(destinations[platform]) for platform in StreamPlatform]


@router.put(
    "/{platform}",
    summary="Configurer une destination et gérer sa clé",
    responses={
        409: {"model": ApiError, "description": "Adresse ou clé requise pour la mise à jour."},
        422: {"model": ApiError, "description": "Plateforme ou configuration invalide."},
    },
)
def configure_stream(
    platform: StreamPlatform, configuration: StreamDestinationIn, db: Database
) -> StreamDestinationOut:
    replace_key = "stream_key" in configuration.model_fields_set
    enabled = configuration.enabled
    if enabled and (
        configuration.server_url is None or (replace_key and configuration.stream_key is None)
    ):
        raise HTTPException(status_code=409, detail="Une adresse et une clé sont requises pour activer la destination.")

    statement = (
        update(StreamDestination)
        .where(StreamDestination.platform == platform)
        .values(server_url=configuration.server_url, enabled=enabled)
    )
    if configuration.stream_key is not None:
        cipher = credential_cipher()
        statement = statement.values(
            encrypted_key=cipher.encrypt(configuration.stream_key.get_secret_value().encode())
        )
    elif replace_key:
        statement = statement.values(encrypted_key=None)
    else:
        # A saved key only travels to its original ingest address.
        statement = statement.where(or_(
            StreamDestination.encrypted_key.is_(None),
            StreamDestination.server_url.is_not_distinct_from(configuration.server_url),
        ))
        if enabled:
            statement = statement.where(StreamDestination.encrypted_key.is_not(None))

    destination = db.scalars(statement.returning(StreamDestination)).one_or_none()
    if destination is None:
        raise HTTPException(
            status_code=409,
            detail="Saisissez une clé pour activer la destination ou remplacer la clé liée à l’ancienne adresse.",
        )
    result = summarize(destination)
    db.commit()
    return result
