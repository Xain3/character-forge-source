"""Stateless text-only suggestions, independent of image generation and saved projects."""
import asyncio
from dataclasses import dataclass, field
from ipaddress import ip_address
import json
import os

import httpx

from ..domain import PromptSuggestionIn, PromptSuggestionOut
from ..providers import ProviderError


@dataclass(frozen=True)
class PromptConfig:
    endpoint: httpx.URL
    model: str
    key: str = field(repr=False)
    effort: str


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
    return PromptConfig(endpoint, model, key, effort)


def system_instruction(body: PromptSuggestionIn) -> str:
    task = (
        'Improve clarity and precision without inventing unsupported details. Preserve the '
        'original intent, language, character identity, quoted text, placeholders, and all '
        'constraints including negatives. Do not translate.'
        if body.prompt.strip() else
        'Generate a useful starting prompt in the language of any supplied instructions. '
        'Respect their constraints, quoted text, and placeholders. '
        'When both fields are blank, freely choose an original idea.'
    )
    context = {
        'image': 'Write a clear, general-purpose image generation prompt.',
        'edit': 'Write a localized image edit request. Change only the requested elements, '
                'preserving everything else. Do not assume you have seen the image.',
        'shared': 'Write reusable guidance that applies across images, not a single scene.',
    }[body.kind]
    return (
        f'{context} {task} The user JSON contains the source prompt and optional steering '
        'instructions. Apply steering only to the prompt. Return only the resulting prompt '
        'text, with no introduction, commentary, or Markdown fences.'
    )


async def suggest(config: PromptConfig, body: PromptSuggestionIn) -> PromptSuggestionOut:
    payload = {
        'model': config.model,
        'messages': [
            {'role': 'system', 'content': system_instruction(body)},
            {'role': 'user', 'content': body.model_dump_json(exclude={'kind'})},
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
        return PromptSuggestionOut(prompt=message['content'].strip())
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, RecursionError):
        raise ProviderError('The prompt provider returned an invalid suggestion.') from None
