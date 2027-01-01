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
from app.worker import tick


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


def project_card(client, **options):
    project = client.post('/api/projects', json={'name': 'Aria', 'instructions': 'Ink wash.'}).json()['id']
    card = client.post(f'/api/projects/{project}/cards', json={
        'title': 'Portrait', 'prompt': 'Red cloak', **options,
    }).json()['id']
    return project, card


def inline(color):
    return {'inlineData': {'mimeType': 'image/png', 'data': encoded_image('PNG', color)}}


@pytest.fixture
def images(monkeypatch):
    calls = []

    def send(self, request):
        calls.append(request)
        return httpx.Response(200, json=result(
            {'text': 'Here you go'}, {'thought': True, **inline('white')},
            inline('red'), inline('blue'),
        ))

    monkeypatch.setattr(httpx.HTTPTransport, 'handle_request', send)
    return calls


def test_pipeline_gallery_and_edits(client, images):
    settings = {'instructions': 'Soft light', 'new_card_provider': 'google',
                'google_model': 'gemini-3.1-flash-image'}
    assert client.put('/api/settings', json=settings).is_success
    project, parent = project_card(client)
    path = f'/api/projects/{project}'
    child = client.post(path + '/cards', json={
        'title': 'Turnaround', 'prompt': 'Back view', 'parent_id': parent,
        'provider': 'google', 'model_override': 'gemini-3-pro-image',
        'parameters': {'image_size': '2K', 'aspect_ratio': '3:4'},
    }).json()['id']
    for role in ['character', 'style', 'composition']:
        response = client.post(path + '/assets', files={
            'file': (role + '.png', base64.b64decode(encoded_image('PNG')), 'image/png'),
        }, data={'role': role})
        assert response.is_success
    queued = client.post(path + '/runs', json={'card_ids': [child], 'pipeline': True})
    assert queued.is_success and len(queued.json()) == 2

    def run(card):
        return next(r for r in client.get(path).json()['runs'] if r['card_id'] == card)

    def payload():
        assert images[-1].url.host == 'generativelanguage.googleapis.com'
        assert images[-1].headers['x-goog-api-key'] == 'google-only'
        return json.loads(images[-1].content)

    assert tick()
    assert len(payload()['contents'][0]['parts']) == 7
    original = run(parent)
    assert original['status'] == 'completed' and len(original['outputs']) == 2
    assert not original['selected'] and not tick()
    assert original['snapshot']['card']['parameters'] == {'image_size': '1K', 'aspect_ratio': 'auto'}
    selected = original['outputs'][1]
    assert client.post(f"/api/runs/{original['id']}/select/{selected}").is_success
    assert tick()
    dependent = run(child)
    assert dependent['status'] == 'completed'
    snap = dependent['snapshot']
    assert snap['references'][0]['id'] == selected
    assert snap['provider'] == 'google' and snap['model'] == 'gemini-3-pro-image'
    assert payload()['generationConfig']['imageConfig'] == {'aspectRatio': '3:4', 'imageSize': '2K'}
    parts = payload()['contents'][0]['parts']
    assert [p['text'] for p in parts[1::2]] == [r['role'] for r in snap['references']]
    assert {p['text'] for p in parts[1::2]} == {'source', 'character1', 'style', 'composition'}
    assert base64.b64decode(parts[2]['inlineData']['data']) == client.get(f'/api/assets/{selected}/file').content
    assert 'google-only' not in client.get(path).text and 'inlineData' not in client.get(path).text

    settings['google_model'] = 'gemini-nano-banana-3'
    assert client.put('/api/settings', json=settings).is_success
    for source, only in [(original, True), (dependent, False)]:
        revision = client.post(f"/api/runs/{source['id']}/revise", json={
            'asset_id': source['outputs'][1], 'feedback': 'Blue cloak', 'request_only': only,
        })
        assert revision.is_success and tick()
        assert images[-1].url.path.endswith('/' + source['snapshot']['model'] + ':generateContent')
        parts = payload()['contents'][0]['parts']
        if only:
            assert len(parts) == 3 and parts[0]['text'] == 'Blue cloak'
        else:
            assert len(parts) == 9
            assert all(text in parts[0]['text'] for text in ['Ink wash.', 'Back view', 'Blue cloak'])


@pytest.mark.parametrize('model,params', [
    ('gemini-3.8-flash', {}), ('unknown', {}), ('gemini-3-pro-image', {'aspect_ratio': '1:8'}),
    ('gemini-2.5-flash-image', {'image_size': '4K'}), ('gemini-nano-banana-3', {'n': 2}),
])
def test_invalid_image_target(client, images, model, params):
    project, card = project_card(client, provider='google', model_override=model, parameters=params)
    assert client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]}).status_code == 400
    assert not tick() and not images


@pytest.mark.parametrize('status,body,message', [
    (200, result({'text': 'Sorry'}), 'no image'),
    (200, result(reason='NO_IMAGE'), 'no image'),
    (200, result({'inlineData': {'mimeType': 'image/png', 'data': 'invalid'}}), 'invalid image'),
    (200, result(reason='IMAGE_SAFETY'), 'blocked'),
    (429, {'error': 'google-only'}, 'quota'),
])
def test_image_failure_and_retry(client, monkeypatch, status, body, message):
    responses = [httpx.Response(status, json=body), httpx.Response(200, json=result(inline('green')))]
    monkeypatch.setattr(httpx.HTTPTransport, 'handle_request', lambda *_: responses.pop(0))
    project, card = project_card(client, provider='google')
    path = f'/api/projects/{project}'
    run = client.post(path + '/runs', json={'card_ids': [card]}).json()[0]
    assert tick()
    failed = client.get(path).json()['runs'][0]
    assert failed['status'] == 'failed' and message in failed['message']
    assert not failed['outputs'] and 'google-only' not in failed['message']
    assert client.post(f"/api/runs/{run['id']}/retry").is_success and tick()
    assert client.get(path).json()['runs'][0]['status'] == 'completed'


def test_text_to_image_and_cancellation(client, images, monkeypatch):
    project, card = project_card(client, provider='google')
    path = f'/api/projects/{project}'
    run = client.post(path + '/runs', json={'card_ids': [card]}).json()[0]
    send = httpx.HTTPTransport.handle_request

    def cancel(transport, request):
        assert client.post(f"/api/runs/{run['id']}/cancel").is_success
        return send(transport, request)

    monkeypatch.setattr(httpx.HTTPTransport, 'handle_request', cancel)
    assert tick()
    assert json.loads(images[0].content)['contents'][0]['parts'] == [{'text': run['snapshot']['prompt']}]
    cancelled = client.get(path).json()['runs'][0]
    assert cancelled['status'] == 'cancelled' and not cancelled['outputs']


def test_google_inventory_and_reference_preflight(client, images, monkeypatch):
    google = next(p for p in client.get('/api/providers').json() if p['id'] == 'google')
    writers = {m['id'] for m in google['prompt_models']}
    models = {m['id'] for m in google['models']}
    assert 'gemini-3.8-flash' in writers and 'gemini-nano-banana-3' in models
    assert not writers.intersection(models)
    assert client.put('/api/settings', json={
        'instructions': '', 'google_model': 'gemini-3.8-flash',
    }).status_code == 400
    project, card = project_card(client, provider='google', model_override='gemini-3.1-flash-lite-image')
    path = f'/api/projects/{project}'
    for role, status in [('style', 201), ('character', 400)]:
        response = client.post(path + '/assets', files={
            'file': (role + '.png', base64.b64decode(encoded_image('PNG')), 'image/png'),
        }, data={'role': role})
        assert response.status_code == status
    queued = client.post(path + '/runs', json={'card_ids': [card]})
    assert queued.is_success and len(queued.json()[0]['snapshot']['references']) == 1
    monkeypatch.delenv('GEMINI_API_KEY')
    assert tick() and not images
    failure = client.get(path).json()['runs'][0]
    assert failure['status'] == 'failed' and 'GEMINI_API_KEY' in failure['message']


def test_hidden_studio_choice_does_not_substitute_another_model(client, images):
    model = 'gemini-3-pro-image'
    settings = {'instructions': '', 'google_model': model, 'new_card_provider': 'google'}
    assert client.put('/api/settings', json=settings).is_success
    project, card = project_card(client)
    google = next(p for p in client.get('/api/providers').json() if p['id'] == 'google')
    prefs = [{'provider': 'google', 'model_id': m['id'], 'active': m['id'] != model}
             for m in google['models']]
    assert client.put('/api/model-preferences', json={'models': prefs}).is_success
    response = client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]})
    assert response.status_code == 400 and 'unavailable' in response.text
    assert not tick() and not images


def test_basic_cards_inherit_google_options_at_submission(client, images):
    settings = {'instructions': '', 'new_card_provider': 'google', 'google_model': 'gemini-nano-banana-3'}
    assert client.put('/api/settings', json=settings).is_success
    project = client.post('/api/projects', json={'name': 'Aria', 'template_id': 'basic'}).json()['id']
    path = f'/api/projects/{project}'
    card = client.get(path).json()['cards'][0]
    assert card['provider'] == 'google' and not card['model_override']
    assert card['parameters'] == {}
    first = client.post(path + '/runs', json={'card_ids': [card['id']]}).json()[0]
    assert first['snapshot']['card']['parameters'] == {'aspect_ratio': 'auto', 'image_size': '1K'}
    settings['google_model'] = 'gemini-2.5-flash-image'
    assert client.put('/api/settings', json=settings).is_success
    second = client.post(path + '/runs', json={'card_ids': [card['id']]})
    assert second.is_success, second.text
    snap = second.json()[0]['snapshot']
    assert snap['model'] == settings['google_model']
    assert snap['card']['parameters'] == {'aspect_ratio': 'auto'}
    assert tick() and tick()
    assert json.loads(images[0].content)['generationConfig']['imageConfig'] == {'imageSize': '1K'}
    assert 'imageConfig' not in json.loads(images[1].content)['generationConfig']


def test_basic_cards_keep_openai_defaults_and_preset_overrides(client, monkeypatch):
    from app import builtin_presets

    preset = {'title': 'Pose', 'prompt': 'Waving', 'parameters': {'quality': 'high'}}
    monkeypatch.setattr(builtin_presets, 'items', lambda: [
        {'id': 'builtin:Pose', 'revisions': [{'revision': 1, 'preset': preset}]},
    ])
    settings = {'instructions': '', 'openai_model': 'gpt-image-2.6-flare',
                'google_model': 'gemini-2.5-flash-image'}
    assert client.put('/api/settings', json=settings).is_success
    card, = client.get('/api/card-templates/basic').json()['cards']
    assert card['provider'] == 'openai'
    assert card['parameters'] == {
        'quality': 'high', 'n': 1, 'background': 'auto', 'complexity': 'high',
        'size': 'auto', 'output_format': 'webp', 'output_compression': 100,
    }
    preset.update(provider='google', parameters={'aspect_ratio': '3:4'})
    card, = client.get('/api/card-templates/basic').json()['cards']
    assert card['parameters'] == {'aspect_ratio': '3:4'}


@pytest.mark.parametrize('fmt', ['webp', 'png'])
def test_reused_finished_reference_matches_declared_mime_type(client, images, fmt):
    project, card = project_card(client, provider='google')
    path = f'/api/projects/{project}'
    upload = client.post(f'{path}/cards/{card}/image', files={
        'file': ('portrait.png', base64.b64decode(encoded_image('PNG')), 'image/png'),
    }).json()
    token = client.post(f"/api/assets/{upload['asset_id']}/finish", json={'format': fmt}).json()
    assert client.post(f"{path}/assets/{token['id']}/reference", json={'role': 'style'}).is_success
    assert client.post(path + '/runs', json={'card_ids': [card]}).is_success
    assert tick()
    _, role, part = json.loads(images[0].content)['contents'][0]['parts']
    assert role == {'text': 'style'}
    blob = part['inlineData']
    assert blob['mimeType'] == f'image/{fmt}'
    assert base64.b64decode(blob['data']) == client.get(f"/api/assets/{token['id']}/file").content
