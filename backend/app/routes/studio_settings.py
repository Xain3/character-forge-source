"""HTTP endpoints for studio settings and provider metadata."""
from fastapi import APIRouter, HTTPException

from ..domain import ModelPreferencesIn, PromptSuggestionIn, PromptSuggestionOut, SettingsIn
from ..providers import ProviderError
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
        config = prompt_suggestions.configuration()
        if not config:
            raise HTTPException(503, 'Prompt assistance is not configured.')
        try:
            return await prompt_suggestions.suggest(config, body)
        except ProviderError as exc:
            raise HTTPException(502, str(exc)) from None

    @router.put('/api/model-preferences')
    def save_model_preferences(body: ModelPreferencesIn):
        return studio_settings.save_model_preferences(session_factory(), body)

    return router
