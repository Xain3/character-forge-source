"""HTTP endpoints for studio settings and provider metadata."""
from fastapi import APIRouter

from ..domain import ModelPreferencesIn, SettingsIn
from ..services import studio_settings


def create_router(session_factory):
    router = APIRouter()

    @router.get('/api/settings')
    def read_settings():
        return studio_settings.read_settings(session_factory())

    @router.put('/api/settings')
    def save_settings(body: SettingsIn):
        return studio_settings.save_settings(session_factory(), body)

    @router.get('/api/providers')
    def provider_info():
        return studio_settings.provider_info(session_factory())

    @router.put('/api/model-preferences')
    def save_model_preferences(body: ModelPreferencesIn):
        return studio_settings.save_model_preferences(session_factory(), body)

    return router
