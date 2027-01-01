import base64
import io
import json
import os
import tempfile

os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='forge-gemini-')

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.db import Base, engine
from app.main import app


@pytest.fixture
def client(monkeypatch):
    Base.metadata.drop_all(engine)
    with engine.begin() as conn:
        conn.exec_driver_sql('DROP TABLE IF EXISTS alembic_version')
    monkeypatch.setenv('GEMINI_API_KEY', 'google-only')
    monkeypatch.setenv('PROMPT_PROVIDER', 'google')
    monkeypatch.setenv('PROMPT_MODEL', 'gemini-3.8-flash')
    monkeypatch.setenv('PROMPT_ALLOW_IMAGES', 'true')
    monkeypatch.setenv('OPENAI_API_KEY', 'other-key')
    monkeypatch.setenv('PROMPT_BASE_URL', 'https://other.invalid/')
    with TestClient(app) as session:
        yield session


def encoded_image(fmt='JPEG', color='red'):
    data = io.BytesIO()
    Image.new('RGB', (16, 16), color).save(data, format=fmt)
    return base64.b64encode(data.getvalue()).decode()


def result(*parts, reason='STOP'):
    return {'candidates': [{'finishReason': reason, 'content': {'parts': parts}}]}


def test_wand(client, monkeypatch):
    calls = []

    async def send(self, request):
        calls.append(request)
        return httpx.Response(200, json=result(
            {'thought': True, 'text': 'hidden'}, {'text': 'Warm '}, {'text': 'and witty.'},
        ))

    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', send)
    inventory = client.get('/api/providers')
    google = next(p for p in inventory.json() if p['id'] == 'google')
    assert google['prompt_capabilities']['image_input']
    assert google['prompt_capabilities']['max_output_tokens'] == 65536
    assert 'google-only' not in inventory.text and not calls
    endpoint = '/api/prompt-suggestion'
    body = {'kind': 'personality', 'operation': 'add', 'prompt': 'Quiet.', 'instructions': 'More humor'}
    assert client.post(endpoint, json=body).json() == {'prompt': 'Quiet.\nWarm and witty.'}
    assert str(calls[0].url) == 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent'
    assert calls[0].headers['x-goog-api-key'] == 'google-only'
    assert 'authorization' not in calls[0].headers
    data = json.loads(calls[0].content)
    assert 'Quiet.' not in str(data['systemInstruction'])
    assert data['generationConfig']['maxOutputTokens'] == 8192
    parts = data['contents'][0]['parts']
    assert len(parts) == 1
    assert json.loads(parts[0]['text']) == {'prompt': 'Quiet.', 'instructions': 'More humor'}

    body.update(operation='replace', prompt='', image=encoded_image(),
                references=[{'field': 'description', 'text': 'Freckles'}],
                target={'provider': 'google', 'model': 'gemini-3.1-flash-lite'})
    assert client.post(endpoint, json=body).json() == {'prompt': 'Warm and witty.'}
    assert calls[-1].url.path.endswith('/gemini-3.1-flash-lite:generateContent')
    parts = json.loads(calls[-1].content)['contents'][0]['parts']
    assert json.loads(parts[0]['text'])['references'] == body['references']
    assert 'Quiet.' not in str(parts) and 'target' not in parts[0]['text']
    assert parts[1] == {'inlineData': {'mimeType': 'image/jpeg', 'data': body['image']}}
    monkeypatch.setenv('PROMPT_ALLOW_IMAGES', 'false')
    assert client.post(endpoint, json=body).status_code == 400
    monkeypatch.delenv('GEMINI_API_KEY')
    assert client.post(endpoint, json=body).status_code == 503
    assert len(calls) == 2


@pytest.mark.parametrize('status,payload,message', [
    (200, {'promptFeedback': {'blockReason': 'SAFETY'}}, 'blocked'),
    (200, result({'text': 'partial'}, reason='MAX_TOKENS'), 'incomplete'),
    (200, result(reason='SAFETY'), 'blocked'),
    (200, result(), 'no complete'),
    (200, {}, 'invalid'),
    (403, {}, 'key'),
    (404, {}, 'unavailable'),
    (429, {}, 'quota'),
    (None, {}, 'timed out'),
])
def test_failures(client, monkeypatch, status, payload, message):
    async def send(self, request):
        if status is None:
            raise httpx.ReadTimeout('google-only')
        return httpx.Response(status, json={**payload, 'error': 'google-only'})

    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', send)
    response = client.post('/api/prompt-suggestion', json={'kind': 'image', 'prompt': 'Keep me'})
    assert response.status_code == 502 and message in response.text
    assert 'google-only' not in response.text and 'partial' not in response.text
