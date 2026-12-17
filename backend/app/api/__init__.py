from fastapi import APIRouter

from app.api.admin import router as admin_router
from app.api.rest import router as rest_router
from app.api.ws import router as ws_router

router = APIRouter()
router.include_router(rest_router)
router.include_router(admin_router)
router.include_router(ws_router)

__all__ = ["router"]
