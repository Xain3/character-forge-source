"""HTTP endpoints for studio settings and provider metadata."""
from fastapi import APIRouter, HTTPException

from ..domain import ModelPreferencesIn, PromptSuggestionIn, PromptSuggestionOut, SettingsIn
from ..model_resolution import (
    ProviderUnavailableError,
    TEXT_OUTPUT,
    TEXT_WITH_IMAGE_INPUT,
    UnsupportedOperationError,
    resolve_writing_choice,
)
from ..providers import ProviderError
from ..service import settings
from ..services import prompt_suggestions, studio_settings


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

    @router.post('/api/prompt-suggestion')
    async def prompt_suggestion(body: PromptSuggestionIn) -> PromptSuggestionOut:
        operation = TEXT_WITH_IMAGE_INPUT if body.image is not None else TEXT_OUTPUT
        try:
            session = session_factory()
            with session() as s:
                choice = body.target.model_dump() if body.target else settings(s).get('prompt_target')
                target = resolve_writing_choice(s, operation, choice)
        except ProviderUnavailableError as exc:
            raise HTTPException(503, str(exc)) from None
        except UnsupportedOperationError as exc:
            raise HTTPException(400, str(exc)) from None
        try:
            return await prompt_suggestions.suggest(target, body)
        except UnsupportedOperationError as exc:
            raise HTTPException(400, str(exc)) from None
        except ProviderError as exc:
            raise HTTPException(502, str(exc)) from None

    @router.put('/api/model-preferences')
    def save_model_preferences(body: ModelPreferencesIn):
        return studio_settings.save_model_preferences(session_factory(), body)

    return router
