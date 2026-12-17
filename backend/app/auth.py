from __future__ import annotations

from secrets import compare_digest
from typing import Annotated

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import SecretStr

from app.config import settings

admin_bearer = HTTPBearer(auto_error=False, scheme_name="AdminBearer")
worker_bearer = HTTPBearer(auto_error=False, scheme_name="StreamerBearer")


def require_bearer(
    authorization: HTTPAuthorizationCredentials | None,
    token: SecretStr | None,
    label: str,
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
            raise HTTPException(
                status_code=503,
                detail="STREAMER_TOKEN doit être distinct d’ADMIN_TOKEN.",
            )
    require_bearer(authorization, settings.streamer_token, "STREAMER_TOKEN")


__all__ = [
    "admin_bearer",
    "require_admin",
    "require_bearer",
    "require_worker",
    "worker_bearer",
]
