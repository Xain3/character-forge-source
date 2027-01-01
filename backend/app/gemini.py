"""Google Gemini's native generateContent protocol."""
import asyncio
import json
import re

import httpx

from .model_resolution import GOOGLE_MODELS, ResolvedTarget
from .providers import ProviderError


def request_options(target: ResolvedTarget):
    # The model is a single path component. Never honor a caller-supplied host.
    if not target.credential or not re.fullmatch(r'gemini-[A-Za-z0-9._-]+', target.model_id or ''):
        raise ProviderError('Check the Google Gemini key and model ID.')
    return {
        'url': f'{GOOGLE_MODELS}/{target.model_id}:generateContent',
        'headers': {'x-goog-api-key': target.credential},
    }


def check_status(status):
    if status in (401, 403):
        raise ProviderError('Check your Google Gemini API key and model permissions.')
    if status == 404:
        raise ProviderError('Gemini model unavailable. Choose a different model.')
    if status == 429:
        raise ProviderError('Gemini rate or quota limit reached. Check billing or try again later.')
    if status in (408, 504):
        raise ProviderError('Gemini timed out. Try again later.')
    if status == 400:
        raise ProviderError('Gemini rejected the request. Check the API key, inputs and model settings.')
    if not 200 <= status < 300:
        raise ProviderError('Gemini request failed. Check service availability and try again.')


def response_parts(data):
    """Reject partial responses and keep private thought parts out of the result."""
    try:
        result = json.loads(data)
        if result.get('promptFeedback', {}).get('blockReason'):
            raise ProviderError('Gemini blocked the request. Review the prompt and references.')
        candidates = result['candidates']
        if not isinstance(candidates, list) or not candidates:
            raise ValueError
        parts = []
        for candidate in candidates:
            reason = candidate.get('finishReason')
            if reason in ('SAFETY', 'IMAGE_SAFETY', 'RECITATION', 'IMAGE_RECITATION',
                          'BLOCKLIST', 'PROHIBITED_CONTENT', 'IMAGE_PROHIBITED_CONTENT', 'SPII'):
                raise ProviderError('Gemini blocked the result. Review the prompt and references.')
            if reason != 'STOP':
                raise ProviderError('Gemini returned an incomplete result. Try a shorter request.')
            parts.extend(p for p in candidate['content']['parts'] if not p.get('thought'))
        return parts
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
        raise ProviderError('Gemini returned an invalid response.') from None


async def write(target: ResolvedTarget, request: dict) -> str:
    parts = [{'text': request['user_text']}]
    if request.get('image_b64') is not None:
        parts.append({'inlineData': {'mimeType': 'image/jpeg', 'data': request['image_b64']}})
    payload = {
        'systemInstruction': {'parts': [{'text': request['system_instruction']}]},
        'contents': [{'role': 'user', 'parts': parts}],
        'generationConfig': {'maxOutputTokens': request['max_completion_tokens'], 'candidateCount': 1},
    }
    try:
        async with asyncio.timeout(30), httpx.AsyncClient(timeout=30) as client:
            async with client.stream('POST', **request_options(target), json=payload) as response:
                check_status(response.status_code)
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(data) + len(chunk) > 1_000_000:
                        raise ProviderError('Gemini response was too large.')
                    data.extend(chunk)
    except (TimeoutError, httpx.TimeoutException):
        raise ProviderError('Gemini timed out. Try again later.') from None
    except (httpx.HTTPError, ValueError):
        raise ProviderError('Gemini request failed. Check connectivity and try again.') from None

    texts = [p.get('text') for p in response_parts(data)]
    if not texts or not all(isinstance(t, str) for t in texts) or not (text := ''.join(texts).strip()):
        raise ProviderError('Gemini returned no complete suggestion.')
    return text
