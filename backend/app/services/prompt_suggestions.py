"""Stateless prompt suggestions, independent of image generation and saved projects."""
import base64
from functools import cache
from io import BytesIO
import json
from pathlib import Path

from PIL import Image

from ..domain import PromptSuggestionIn, PromptSuggestionOut
from ..model_resolution import (
    ResolvedTarget,
    UnsupportedOperationError,
    get_provider,
)
from ..providers import ProviderError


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


async def suggest(target: ResolvedTarget, body: PromptSuggestionIn) -> PromptSuggestionOut:
    if body.image is not None and not target.capabilities.get('image_input', False):
        raise UnsupportedOperationError('Image inspiration is disabled for this model.')

    excluded = {'kind', 'operation', 'image', 'target'}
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
