"""Stateless prompt suggestions, independent of image generation and saved projects."""
import asyncio
import base64
from dataclasses import dataclass, field
from functools import cache
from io import BytesIO
from ipaddress import ip_address
import json
import os
from pathlib import Path

import httpx
from PIL import Image

from ..domain import PromptSuggestionIn, PromptSuggestionOut
from ..providers import ProviderError


@dataclass(frozen=True)
class PromptConfig:
    endpoint: httpx.URL
    model: str
    key: str = field(repr=False)
    effort: str
    images: bool


def configuration() -> PromptConfig | None:
    model = os.getenv('PROMPT_MODEL', '').strip()
    effort = os.getenv('PROMPT_REASONING_EFFORT', '').strip()
    base = os.getenv('PROMPT_BASE_URL', '').strip()
    # A custom destination must never inherit the image provider's credentials.
    key = os.getenv('PROMPT_API_KEY' if base else 'OPENAI_API_KEY', '').strip()
    if not model or not key or effort not in ('', 'none', 'low'):
        return None
    try:
        url = httpx.URL(base or 'https://api.openai.com/v1')
        if (url.scheme not in ('http', 'https') or not url.host
                or url.userinfo or url.query or url.fragment):
            return None
        if url.scheme == 'http' and url.host != 'localhost' and not ip_address(url.host).is_loopback:
            return None
        endpoint = url.copy_with(path=url.path.rstrip('/') + '/chat/completions')
    except (httpx.InvalidURL, ValueError):
        return None
    return PromptConfig(endpoint, model, key, effort,
                        os.getenv('PROMPT_ALLOW_IMAGES', '').lower() in ('true', '1'))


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


async def suggest(config: PromptConfig, body: PromptSuggestionIn) -> PromptSuggestionOut:
    excluded = {'kind', 'operation', 'image'}
    if not body.references:
        excluded.add('references')
    user = body.model_dump_json(exclude=excluded)
    if body.image is not None:
        if not config.images:
            raise ProviderError('Image inspiration is disabled for this model.')
        try:
            raw = base64.b64decode(body.image, validate=True)
            with Image.open(BytesIO(raw), formats=['JPEG']) as image:
                if max(image.size) > 1536:
                    raise ValueError
                image.load()
        except (ValueError, OSError, Image.DecompressionBombError):
            raise ProviderError('Invalid reference image.') from None
        user = [
            {'type': 'text', 'text': user},
            {'type': 'image_url', 'image_url': {'url': 'data:image/jpeg;base64,' + body.image}},
        ]
    payload = {
        'model': config.model,
        'messages': [
            {'role': 'system', 'content': system_instruction(body)},
            {'role': 'user', 'content': user},
        ],
        'max_completion_tokens': 8192,
    }
    if config.effort:
        payload['reasoning_effort'] = config.effort
    headers = {'Authorization': 'Bearer ' + config.key}
    try:
        # Never route unencrypted loopback requests through an environment proxy.
        async with asyncio.timeout(30), httpx.AsyncClient(
            timeout=30, trust_env=config.endpoint.scheme == 'https'
        ) as client:
            async with client.stream(
                'POST', config.endpoint, headers=headers, json=payload
            ) as response:
                response.raise_for_status()
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(data) + len(chunk) > 1_000_000:
                        raise ProviderError('The prompt provider response was too large.')
                    data.extend(chunk)
    except (TimeoutError, httpx.TimeoutException):
        raise ProviderError('The prompt provider timed out.') from None
    except (httpx.HTTPError, httpx.InvalidURL, ValueError):
        raise ProviderError('The prompt provider request failed.') from None

    try:
        choice = json.loads(data)['choices'][0]
        message = choice['message']
        if choice['finish_reason'] != 'stop' or message.get('refusal'):
            raise ProviderError('The prompt provider did not return a complete suggestion.')
        suggestion = message['content'].strip()
        if not suggestion:
            raise ValueError
        if body.operation == 'add':
            suggestion = body.prompt + '\n' + suggestion
            if len(suggestion) > 20000:
                raise ProviderError('The addition would exceed the 20,000 character limit.')
        return PromptSuggestionOut(prompt=suggestion)
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, RecursionError):
        raise ProviderError('The prompt provider returned an invalid suggestion.') from None
