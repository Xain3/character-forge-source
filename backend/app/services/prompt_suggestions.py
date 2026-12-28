"""Stateless prompt suggestions, independent of image generation and saved projects."""
import base64
from dataclasses import dataclass, field
from functools import cache
from io import BytesIO
import json
from pathlib import Path

import httpx
from PIL import Image

from ..domain import PromptSuggestionIn, PromptSuggestionOut
from ..model_resolution import (
    ResolutionError,
    ResolvedTarget,
    TEXT_OUTPUT,
    TEXT_WITH_IMAGE_INPUT,
    UnsupportedOperationError,
    get_provider,
    resolve_prompt_target,
)
from ..providers import ProviderError


@dataclass(frozen=True)
class PromptConfig:
    endpoint: httpx.URL | None
    model: str
    key: str = field(repr=False)
    effort: str
    images: bool
    provider_id: str = 'openai'
    target: ResolvedTarget | None = field(default=None, repr=False)


def configuration() -> PromptConfig | None:
    try:
        target = resolve_prompt_target(TEXT_OUTPUT, require_credentials=True)
    except ResolutionError:
        return None
    try:
        resolve_prompt_target(TEXT_WITH_IMAGE_INPUT, require_credentials=True)
    except ResolutionError:
        images = False
    else:
        images = True
    return PromptConfig(
        endpoint=target.endpoint,
        model=target.model_id or '',
        key=target.credential or '',
        effort=target.options.get('reasoning_effort', ''),
        images=images,
        provider_id=target.provider_id,
        target=target,
    )


@cache
def _assistance_prompts() -> dict:
    path = Path(__file__).resolve().parents[1] / 'prompts' / 'assistance.json'
    try:
        prompts = json.loads(path.read_text(encoding='utf-8'))
        assembly = prompts['assembly']
        order = assembly['order']
        required = {'targets', 'operations', 'inspiration', 'output'}
        if not isinstance(order, list) or len(order) != len(required) or set(order) != required:
            raise ProviderError(
                'Invalid assembly.order in prompts/assistance.json. Include targets, '
                'operations, inspiration and output exactly once each.'
            )
        if not isinstance(assembly['separator'], str) or not assembly['separator']:
            raise ProviderError('Set assembly.separator to a nonempty string in prompts/assistance.json.')
        sections = [
            *(prompts['targets'][key] for key in ('description', 'personality', 'image', 'edit', 'shared')),
            *(prompts['operations'][key] for key in ('generate', 'edit', 'add')),
            prompts['inspiration'],
            prompts['output'],
        ]
        if not all(isinstance(text, str) and text.strip() for text in sections):
            raise ValueError('Instructions must be nonempty strings.')
        return prompts
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise ProviderError('Could not load prompt instructions from prompts/assistance.json.') from exc


def system_instruction(body: PromptSuggestionIn) -> str:
    prompts = _assistance_prompts()
    # Replace omits the previous draft and uses the same instructions as generation.
    operation = 'edit' if body.prompt.strip() else 'generate'
    if body.operation == 'add':
        operation = 'add'
    parts = {
        'targets': prompts['targets'][body.kind],
        'operations': prompts['operations'][operation],
        'output': prompts['output'],
    }
    if body.references or body.image:
        parts['inspiration'] = prompts['inspiration']
    assembly = prompts['assembly']
    return assembly['separator'].join(parts[key] for key in assembly['order'] if key in parts)


async def suggest(config: PromptConfig | ResolvedTarget, body: PromptSuggestionIn) -> PromptSuggestionOut:
    operation = TEXT_WITH_IMAGE_INPUT if body.image is not None else TEXT_OUTPUT
    if isinstance(config, ResolvedTarget):
        target = config
        if operation == TEXT_WITH_IMAGE_INPUT and not target.capabilities.get('image_input', False):
            raise UnsupportedOperationError('Image inspiration is disabled for this model.')
    elif config.target is not None:
        target = config.target
        if target.operation != operation:
            target = resolve_prompt_target(operation, provider_id=target.provider_id, model_id=target.model_id)
    else:
        if operation == TEXT_WITH_IMAGE_INPUT and not config.images:
            raise UnsupportedOperationError('Image inspiration is disabled for this model.')
        target = ResolvedTarget(
            provider_id=config.provider_id,
            operation=operation,
            model_id=config.model,
            workflow=None,
            capabilities={'text_output': True, 'image_input': config.images},
            parameters={},
            model_metadata=None,
            source='explicit',
            endpoint=config.endpoint,
            credential=config.key,
            options={'reasoning_effort': config.effort, 'allow_images': config.images},
        )

    excluded = {'kind', 'operation', 'image'}
    if not body.references:
        excluded.add('references')
    user_text = body.model_dump_json(exclude=excluded)
    image_b64 = None
    if body.image is not None:
        try:
            raw = base64.b64decode(body.image, validate=True)
            with Image.open(BytesIO(raw), formats=['JPEG']) as image:
                if max(image.size) > 1536:
                    raise ValueError
                image.load()
        except (ValueError, OSError, Image.DecompressionBombError):
            raise ProviderError('Invalid reference image.') from None
        image_b64 = body.image

    spec = get_provider(target.provider_id)
    if spec.text_adapter is None:
        raise UnsupportedOperationError(f'Provider {target.provider_id!r} has no text adapter.')

    suggestion = await spec.text_adapter(
        target,
        {
            'system_instruction': system_instruction(body),
            'user_text': user_text,
            'image_b64': image_b64,
            'max_completion_tokens': 8192,
        },
    )
    if body.operation == 'add':
        suggestion = body.prompt + '\n' + suggestion
        if len(suggestion) > 20000:
            raise ProviderError('The addition would exceed the 20,000 character limit.')
    try:
        return PromptSuggestionOut(prompt=suggestion)
    except ValueError:
        raise ProviderError('The prompt provider returned an invalid suggestion.') from None
