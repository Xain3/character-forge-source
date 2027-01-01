import base64
import io
import json
import os
import tempfile

os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='forge-resolution-test-')

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import model_catalog, model_resolution, providers
from app.db import Base, engine
from app.domain import PresetResetProposal
from app.main import app
from app.worker import tick


@pytest.fixture
def client(monkeypatch):
    monkeypatch.delenv('GEMINI_API_KEY', raising=False)
    Base.metadata.drop_all(engine)
    with engine.begin() as conn:
        conn.exec_driver_sql('DROP TABLE IF EXISTS alembic_version')
    with TestClient(app) as test_client:
        yield test_client


def _png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new('RGBA', (32, 32), (80, 140, 220, 255)).save(buf, format='PNG')
    return buf.getvalue()


def _jpeg_b64() -> str:
    buf = io.BytesIO()
    Image.new('RGB', (16, 16), (120, 90, 60)).save(buf, format='JPEG')
    return base64.b64encode(buf.getvalue()).decode()


def _project(client: TestClient) -> str:
    return client.post('/api/projects', json={'name': 'Aria', 'instructions': 'Ink wash.'}).json()['id']


def _card(client: TestClient, project_id: str, **kwargs) -> str:
    return client.post(
        f'/api/projects/{project_id}/cards',
        json={'title': 'Portrait', 'prompt': 'Standing by a lantern', **kwargs},
    ).json()['id']


def _asset(client: TestClient, project_id: str, role: str = 'source') -> str:
    return client.post(
        f'/api/projects/{project_id}/assets',
        files={'file': ('ref.png', _png_bytes(), 'image/png')},
        data={'role': role},
    ).json()['id']


def test_common_resolver_traces_wand_generation_and_image_edit(client, monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'openai-secret-token')
    monkeypatch.setenv('PROMPT_MODEL', 'gpt-test-writer')
    monkeypatch.delenv('PROMPT_BASE_URL', raising=False)
    monkeypatch.delenv('PROMPT_PROVIDER', raising=False)
    monkeypatch.setenv('PROMPT_ALLOW_IMAGES', 'false')

    async_calls = []

    async def fake_async_send(self, request):
        async_calls.append(request)
        return httpx.Response(
            200,
            json={'choices': [{'finish_reason': 'stop', 'message': {'content': 'Lantern glow'}}]},
        )

    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', fake_async_send)

    # 1. Wand text_output succeeds via common resolver.
    wand_target = model_resolution.resolve_target(model_resolution.TEXT_OUTPUT, require_credentials=True)
    assert wand_target.provider_id == 'openai'
    assert wand_target.model_id == 'gpt-test-writer'
    assert wand_target.operation == model_resolution.TEXT_OUTPUT
    assert wand_target.capabilities['text_output'] is True
    assert wand_target.capabilities['image_input'] is False

    res = client.post('/api/prompt-suggestion', json={'kind': 'image', 'prompt': ''})
    assert res.status_code == 200
    assert res.json() == {'prompt': 'Lantern glow'}
    assert len(async_calls) == 1

    # Unsupported wand image input fails BEFORE any provider call.
    res = client.post(
        '/api/prompt-suggestion',
        json={'kind': 'image', 'prompt': '', 'image': _jpeg_b64()},
    )
    assert res.status_code == 400
    assert 'Image inspiration is disabled' in res.json()['detail']
    assert len(async_calls) == 1

    # Catalogued image-only model cannot be used for wand text_output.
    monkeypatch.setenv('PROMPT_MODEL', 'gpt-image-2.6-sunburst')
    res = client.post('/api/prompt-suggestion', json={'kind': 'image', 'prompt': ''})
    assert res.status_code == 400
    assert 'does not support text output' in res.json()['detail']
    assert len(async_calls) == 1

    # 2. Card generation (image_generation) and image edit (image_editing) trace through common resolver.
    project_id = _project(client)
    card_id = _card(client, project_id, model_override='gpt-image-2.6-sunburst')
    gen_run = client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]}).json()[0]
    gen_snap = gen_run['snapshot']
    assert gen_snap['provider'] == 'openai'
    assert gen_snap['model'] == 'gpt-image-2.6-sunburst'
    gen_target = model_resolution.resolve_target(
        model_resolution.IMAGE_GENERATION, snapshot=gen_snap, require_credentials=True
    )
    assert gen_target.provider_id == 'openai'
    assert gen_target.model_id == 'gpt-image-2.6-sunburst'
    assert gen_target.endpoint.path == '/v1/images/generations'

    sync_calls = []
    real_client = httpx.Client

    def fake_sync(request):
        sync_calls.append(request)
        return httpx.Response(
            200,
            json={'data': [{'b64_json': base64.b64encode(_png_bytes()).decode()}]},
        )

    monkeypatch.setattr(
        providers.httpx, 'Client', lambda **kw: real_client(transport=httpx.MockTransport(fake_sync), **kw)
    )
    assert tick()
    assert len(sync_calls) == 1
    assert sync_calls[0].url.path == '/v1/images/generations'

    completed = client.get(f'/api/projects/{project_id}').json()['runs'][0]
    edit_run = client.post(
        f"/api/runs/{completed['id']}/revise",
        json={'asset_id': completed['selected'], 'feedback': 'Make the cloak blue', 'request_only': True},
    ).json()
    edit_target = model_resolution.resolve_target(
        model_resolution.IMAGE_EDITING, snapshot=edit_run['snapshot'], require_credentials=True
    )
    assert edit_target.provider_id == 'openai'
    assert edit_target.operation == model_resolution.IMAGE_EDITING
    assert edit_target.endpoint.path == '/v1/images/edits'
    assert tick()
    assert len(sync_calls) == 2
    assert sync_calls[1].url.path == '/v1/images/edits'

    # Unsupported image_editing fails BEFORE any provider call.
    no_edit_snap = {
        **edit_run['snapshot'],
        'model_metadata': {
            **edit_run['snapshot']['model_metadata'],
            'capabilities': {'text_to_image': True, 'image_editing': False},
        },
    }
    with pytest.raises(model_resolution.UnsupportedOperationError, match='does not support image editing'):
        model_resolution.resolve_snapshot_target(no_edit_snap, require_credentials=False)
    assert len(sync_calls) == 2


def test_openai_custom_chat_comfyui_and_disabled_wand_inventory(client, monkeypatch):
    # Wand disabled, OpenAI unconfigured.
    monkeypatch.delenv('OPENAI_API_KEY', raising=False)
    monkeypatch.delenv('PROMPT_MODEL', raising=False)
    monkeypatch.delenv('PROMPT_BASE_URL', raising=False)
    monkeypatch.delenv('PROMPT_API_KEY', raising=False)
    monkeypatch.delenv('PROMPT_PROVIDER', raising=False)

    assert 'prompt_assistance' not in client.get('/api/frontend-config').json()
    inventory = {item['id']: item for item in client.get('/api/providers').json()}
    assert inventory['openai']['configured'] is False
    assert inventory['openai']['operations']['image_generation']['available'] is False
    assert inventory['openai']['operations']['text_output']['available'] is False
    assert 'PROMPT_MODEL' in inventory['openai']['operations']['text_output']['reason']
    assert inventory['custom_chat']['configured'] is False
    assert inventory['comfyui']['operations']['text_output']['available'] is False

    # Configure OpenAI + custom Chat Completions with separate keys; verify no secrets leak.
    monkeypatch.setenv('OPENAI_API_KEY', 'sk-openai-do-not-leak')
    monkeypatch.setenv('PROMPT_MODEL', 'custom-writer-1')
    monkeypatch.setenv('PROMPT_BASE_URL', 'https://llm.example.test/v1')
    monkeypatch.delenv('PROMPT_API_KEY', raising=False)

    # Custom endpoint MUST NOT inherit OPENAI_API_KEY.
    assert 'prompt_assistance' not in client.get('/api/frontend-config').json()
    assert client.post('/api/prompt-suggestion', json={'kind': 'image', 'prompt': ''}).status_code == 503

    monkeypatch.setenv('PROMPT_API_KEY', 'sk-custom-do-not-leak')
    monkeypatch.setenv('PROMPT_ALLOW_IMAGES', 'true')

    # Add a ComfyUI workflow (no hosted model ID required).
    graph = {
        '1': {'class_type': 'CLIPTextEncode', 'inputs': {'text': ''}},
        '2': {'class_type': 'LoadImage', 'inputs': {'image': 'placeholder.png'}},
        '3': {'class_type': 'SaveImage', 'inputs': {'images': ['2', 0]}},
    }
    workflow = client.post(
        '/api/workflows',
        json={
            'name': 'Portrait Edit',
            'graph': graph,
            'mappings': {'prompt': ['1', 'text'], 'source': ['2', 'image']},
            'outputs': ['3'],
        },
    ).json()

    response = client.get('/api/providers')
    assert 'sk-openai-do-not-leak' not in response.text
    assert 'sk-custom-do-not-leak' not in response.text
    inventory = {item['id']: item for item in response.json()}

    assert inventory['openai']['configured'] is True
    assert inventory['openai']['operations']['image_generation']['available'] is True
    assert inventory['openai']['operations']['image_editing']['available'] is True
    assert inventory['openai']['operations']['text_output']['available'] is False

    assert inventory['custom_chat']['configured'] is True
    assert inventory['custom_chat']['prompt_model'] == 'custom-writer-1'
    assert inventory['custom_chat']['operations']['text_output']['available'] is True
    assert inventory['custom_chat']['operations']['text_with_image_input']['available'] is True
    assert inventory['custom_chat']['operations']['image_generation']['available'] is False

    assert inventory['comfyui']['configured'] is True
    assert inventory['comfyui']['operations']['image_generation']['available'] is False
    assert inventory['comfyui']['operations']['image_generation']['reason']
    assert inventory['comfyui']['operations']['image_editing']['available'] is True
    wf_entry = next(item for item in inventory['comfyui']['workflows'] if item['id'] == workflow['id'])
    assert wf_entry['capabilities']['text_to_image'] is False
    assert wf_entry['capabilities']['image_editing'] is True
    assert wf_entry['capabilities']['reference_roles'] == ['source']


def test_stored_runs_retain_resolved_provider_model_and_workflow_on_retry(client, monkeypatch):
    monkeypatch.setenv('OPENAI_IMAGE_MODEL', 'initial-env-model')
    monkeypatch.delenv('OPENAI_API_KEY', raising=False)

    project_id = _project(client)
    card_id = _card(client, project_id)
    run = client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]}).json()[0]
    assert run['snapshot']['provider'] == 'openai'
    assert run['snapshot']['model'] == 'initial-env-model'

    # First tick fails cleanly because OPENAI_API_KEY is missing.
    assert tick()
    failed = client.get(f'/api/projects/{project_id}').json()['runs'][0]
    assert failed['status'] == 'failed'
    assert 'OPENAI_API_KEY' in failed['message']

    # Change both env default and Studio default before retrying.
    monkeypatch.setenv('OPENAI_API_KEY', 'openai-secret-token')
    monkeypatch.setenv('OPENAI_IMAGE_MODEL', 'newer-env-model')
    current_settings = client.get('/api/settings').json()
    current_settings['openai_model'] = 'gpt-image-2.6-flare'
    assert client.put('/api/settings', json=current_settings).status_code == 200

    # Retry must execute with the original snapshot's resolved model.
    seen_models = []
    real_client = httpx.Client

    def handler(request):
        body = json.loads(request.read())
        seen_models.append(body['model'])
        return httpx.Response(
            200,
            json={'data': [{'b64_json': base64.b64encode(_png_bytes()).decode()}]},
        )

    monkeypatch.setattr(
        providers.httpx, 'Client', lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw)
    )
    assert client.post(f"/api/runs/{run['id']}/retry").status_code == 200
    assert tick()
    assert seen_models == ['initial-env-model']

    # Future runs pick up the new Studio default predictably.
    next_run = client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]}).json()[0]
    assert next_run['snapshot']['model'] == 'gpt-image-2.6-flare'
    assert tick()
    assert seen_models == ['initial-env-model', 'gpt-image-2.6-flare']


def test_comfyui_workflow_without_hosted_model_and_lifecycle_availability(client, monkeypatch):
    monkeypatch.delenv('OPENAI_IMAGE_MODEL', raising=False)
    graph = {
        '1': {'class_type': 'CLIPTextEncode', 'inputs': {'text': ''}},
        '2': {'class_type': 'SaveImage', 'inputs': {'images': ['1', 0]}},
    }
    workflow = client.post(
        '/api/workflows',
        json={
            'name': 'Text Only Flux',
            'graph': graph,
            'mappings': {'prompt': ['1', 'text']},
            'outputs': ['2'],
        },
    ).json()

    project_id = _project(client)
    card_id = _card(
        client,
        project_id,
        provider='comfyui',
        parameters={},
        workflow_id=workflow['id'],
    )
    run = client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]}).json()[0]
    assert run['snapshot']['provider'] == 'comfyui'
    assert run['snapshot']['model'] is None
    assert run['snapshot']['workflow']['id'] == workflow['id']

    # Adding a reference to a project with a workflow that does not map 'source' fails before provider calls.
    project_two = _project(client)
    _asset(client, project_two, role='source')
    card_two = _card(
        client,
        project_two,
        provider='comfyui',
        parameters={},
        workflow_id=workflow['id'],
    )
    run_fail = client.post(f'/api/projects/{project_two}/runs', json={'card_ids': [card_two]})
    assert run_fail.status_code == 400
    assert 'no mapping for source' in run_fail.json()['detail']

    # Deprecated / disabled models carry safe availability_reason in /api/providers.
    openai = next(item for item in client.get('/api/providers').json() if item['id'] == 'openai')
    deprecated = next(model for model in openai['models'] if model['id'] == 'gpt-image-1')
    assert deprecated['active'] is False
    assert deprecated['status'] == 'deprecated'
    assert 'Deprecated model' in deprecated['availability_reason']


def test_add_new_provider_without_duplicating_model_selection(client, monkeypatch):
    text_requests = []
    image_requests = []

    async def acme_text_adapter(target, request):
        text_requests.append((target, request))
        return f"Acme rewrite ({target.model_id})"

    def acme_image_adapter(target, snapshot, progress, cancelled):
        image_requests.append((target, snapshot))
        progress('Generating with Acme', 50)
        return [_png_bytes()]

    def acme_credential():
        key = os.getenv('ACME_API_KEY', '').strip()
        if not key:
            return None, 'Set ACME_API_KEY in the backend environment.'
        return key, None

    def acme_endpoint(operation, _options):
        return httpx.URL(f'https://acme.example.test/v1/{operation}'), None

    spec = model_resolution.ProviderSpec(
        id='acme',
        name='Acme AI',
        operations=frozenset(model_resolution.ALL_OPERATIONS),
        requires_model_id=True,
        uses_workflows=False,
        default_model_env='ACME_IMAGE_MODEL',
        catalog_fallback_default='acme-image-v1',
        credential_resolver=acme_credential,
        endpoint_resolver=acme_endpoint,
        text_adapter=acme_text_adapter,
        image_adapter=acme_image_adapter,
    )

    model_resolution.register_provider(spec)
    try:
        monkeypatch.setenv('ACME_API_KEY', 'acme-secret-key')
        monkeypatch.setenv('PROMPT_PROVIDER', 'acme')
        monkeypatch.setenv('PROMPT_MODEL', 'acme-text-v1')
        monkeypatch.setenv('PROMPT_ALLOW_IMAGES', 'true')
        monkeypatch.delenv('PROMPT_BASE_URL', raising=False)
        monkeypatch.delenv('OPENAI_API_KEY', raising=False)

        # Safe UI inventory automatically includes the new provider without leaking secrets.
        providers_response = client.get('/api/providers')
        assert 'acme-secret-key' not in providers_response.text
        inventory = {item['id']: item for item in providers_response.json()}
        assert 'acme' in inventory
        assert inventory['acme']['configured'] is True
        assert inventory['acme']['default_model'] == 'acme-image-v1'
        assert inventory['acme']['prompt_model'] == 'acme-text-v1'
        assert inventory['acme']['operations']['text_output']['available'] is True
        assert inventory['acme']['operations']['text_with_image_input']['available'] is True
        assert inventory['acme']['operations']['image_generation']['available'] is True
        assert inventory['acme']['operations']['image_editing']['available'] is True

        # Wand routes to Acme through the shared resolver without modifying prompt_suggestions.py.
        wand_response = client.post(
            '/api/prompt-suggestion',
            json={'kind': 'description', 'prompt': 'Tall ranger', 'image': _jpeg_b64()},
        )
        assert wand_response.status_code == 200
        assert wand_response.json() == {'prompt': 'Acme rewrite (acme-text-v1)'}
        assert len(text_requests) == 1
        assert text_requests[0][0].provider_id == 'acme'
        assert text_requests[0][0].operation == model_resolution.TEXT_WITH_IMAGE_INPUT
        assert text_requests[0][0].credential == 'acme-secret-key'

        # Card generation and image editing route to Acme through the shared resolver & worker.
        project_id = _project(client)
        card_id = _card(client, project_id, provider='acme', parameters={})
        run = client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]}).json()[0]
        assert run['snapshot']['provider'] == 'acme'
        assert run['snapshot']['model'] == 'acme-image-v1'
        assert tick()
        assert len(image_requests) == 1
        assert image_requests[0][0].provider_id == 'acme'
        assert image_requests[0][0].operation == model_resolution.IMAGE_GENERATION
        assert image_requests[0][0].credential == 'acme-secret-key'

        completed = client.get(f'/api/projects/{project_id}').json()['runs'][0]
        edit = client.post(
            f"/api/runs/{completed['id']}/revise",
            json={'asset_id': completed['selected'], 'feedback': 'Add rain', 'request_only': True},
        ).json()
        assert edit['snapshot']['provider'] == 'acme'
        assert tick()
        assert len(image_requests) == 2
        assert image_requests[1][0].operation == model_resolution.IMAGE_EDITING
    finally:
        model_resolution.unregister_provider('acme')
        model_catalog.get_catalog.cache_clear()


@pytest.mark.parametrize('catalogued', [False, True])
def test_wand_model_excluded_from_image_defaults_and_runs(client, monkeypatch, catalogued):
    monkeypatch.setenv('PROMPT_MODEL', 'writer')
    monkeypatch.setenv('OPENAI_API_KEY', 'dummy')
    monkeypatch.setenv('OPENAI_IMAGE_MODEL', 'writer')
    monkeypatch.delenv('PROMPT_BASE_URL', raising=False)
    monkeypatch.delenv('PROMPT_PROVIDER', raising=False)
    catalog = model_catalog.get_catalog()['providers']['openai']
    if catalogued:
        writer = {'id': 'writer', 'active': True, 'capabilities': {'text_output': True}}
        monkeypatch.setitem(catalog, 'models', [writer, *catalog['models']])
    info = next(p for p in client.get('/api/providers').json() if p['id'] == 'openai')
    assert info['prompt_model'] == 'writer'
    assert info['default_model'] != 'writer'
    assert all(m['id'] != 'writer' for m in info['models'])
    assert client.put('/api/settings', json={'instructions': '', 'openai_model': 'writer'}).status_code == 400
    project = _project(client)
    card = _card(client, project, model_override='writer')
    response = client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]})
    assert response.status_code == 400
    assert 'writer' in response.text
    with pytest.raises(model_resolution.UnsupportedOperationError, match='image editing'):
        providers.validate({
            'card': {'provider': 'openai'}, 'model': 'writer',
            'references': [{'role': 'source', 'path': 'sample.png'}],
        })


def test_private_comfy_url_stays_out_of_settings_and_runs(client, monkeypatch):
    monkeypatch.setenv('COMFYUI_URL', 'https://user:dummy-secret@example.test')
    settings = client.get('/api/settings').json()
    assert settings['comfyui_url'] == ''
    settings['instructions'] = 'Changed independently'
    assert client.put('/api/settings', json=settings).status_code == 200
    assert client.get('/api/settings').json()['instructions'] == 'Changed independently'
    monkeypatch.setenv('COMFYUI_URL', 'http://localhost:8188')
    comfy = next(p for p in client.get('/api/providers').json() if p['id'] == 'comfyui')
    assert not comfy['configured']
    settings['comfyui_url'] = 'https://user:dummy-secret@example.test'
    assert client.put('/api/settings', json=settings).status_code == 400
    assert 'dummy-secret' not in client.get('/api/providers').text
    project = _project(client)
    card = _card(client, project)
    run = client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]}).json()[0]
    assert 'comfyui_url' not in run['snapshot']


def test_openai_preferences_with_another_catalog_provider(client, monkeypatch):
    catalog = model_catalog.get_catalog()['providers']
    monkeypatch.setitem(catalog, 'custom_chat', {'models': [{'id': 'writer', 'active': True}]})
    info = next(p for p in client.get('/api/providers').json() if p['id'] == 'openai')
    models = [{'provider': 'openai', 'model_id': m['id'], 'active': m['active']}
              for m in info['models'] if m['catalogued']]
    assert client.put('/api/model-preferences', json={'models': models}).status_code == 200


def test_editing_unavailable_without_an_eligible_model(client, monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'dummy')
    monkeypatch.delenv('OPENAI_IMAGE_MODEL', raising=False)
    for model in model_catalog.get_catalog()['providers']['openai']['models']:
        monkeypatch.setitem(model['capabilities'], 'image_editing', False)
    info = next(p for p in client.get('/api/providers').json() if p['id'] == 'openai')
    assert info['operations']['image_generation']['available']
    assert not info['operations']['image_editing']['available']
    assert 'image editing' in info['operations']['image_editing']['reason']


def test_no_implicit_openai_model_when_catalog_has_no_active_image(client, monkeypatch):
    monkeypatch.delenv('OPENAI_IMAGE_MODEL', raising=False)
    monkeypatch.setenv('OPENAI_API_KEY', 'dummy')
    monkeypatch.setitem(model_catalog.get_catalog()['providers'], 'openai', {'models': [
        {'id': 'writer', 'active': True, 'capabilities': {'text_output': True}},
        {'id': 'legacy', 'active': False, 'capabilities': {'text_to_image': True}},
    ]})
    info = next(p for p in client.get('/api/providers').json() if p['id'] == 'openai')
    assert info['default_model'] is None
    assert not info['operations']['image_generation']['available']
    project = _project(client)
    card = _card(client, project, parameters={})
    response = client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]})
    assert response.status_code == 400
    assert 'active' in response.text
    assert not client.get(f'/api/projects/{project}').json()['runs']


def test_writing_choices_require_server_approval_and_keep_overrides_temporary(client, monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'openai-test')
    monkeypatch.setenv('PROMPT_MODEL', 'primary')
    monkeypatch.setenv('PROMPT_PROVIDER', 'openai')
    monkeypatch.setenv('PROMPT_BASE_URL', 'http://localhost:9001/v1')
    monkeypatch.setenv('PROMPT_API_KEY', 'local-test')
    monkeypatch.setenv('PROMPT_ALLOW_IMAGES', 'true')
    catalog = model_catalog.get_catalog()['providers']
    monkeypatch.setitem(catalog, 'custom_chat', {'models': [
        {'id': 'writer', 'label': 'Local', 'status': 'current', 'active': True,
         'capabilities': {'text_output': True, 'image_input': False}, 'parameters': {}},
        {'id': 'hidden', 'status': 'current', 'active': False,
         'capabilities': {'text_output': True}, 'parameters': {}},
    ]})
    seen = []

    async def send(self, request):
        payload = json.loads(request.content)
        assert 'target' not in json.loads(payload['messages'][-1]['content'])
        seen.append((request.url.host, payload['model'], request.headers['authorization']))
        return httpx.Response(200, json={'choices': [{'finish_reason': 'stop', 'message': {'content': 'OK'}}]})

    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', send)
    inventory = {p['id']: p for p in client.get('/api/providers').json()}
    assert inventory['custom_chat']['prompt_models'] == [
        {'id': 'writer', 'label': 'Local', 'image_input': False, 'availability_reason': None}
    ]
    assert inventory['custom_chat']['operations']['text_output']['available']
    assert 'local-test' not in str(inventory)
    config = client.get('/api/settings').json()
    config['prompt_target'] = {'provider': 'custom_chat', 'model': 'writer'}
    assert client.put('/api/settings', json=config).status_code == 200
    assert not seen
    path = '/api/prompt-suggestion'
    body = {'kind': 'image', 'prompt': ''}
    for model in ['hidden', 'unknown']:
        invalid = {'provider': 'custom_chat', 'model': model}
        assert client.put('/api/settings', json={**config, 'prompt_target': invalid}).status_code == 400
        assert client.post(path, json={**body, 'target': invalid}).status_code == 400
    assert client.post(path, json={**body, 'image': _jpeg_b64()}).status_code == 400
    assert not seen
    assert client.post(path, json={**body, 'target': {'provider': 'openai', 'model': 'primary'}}).is_success
    assert client.post(path, json=body).is_success
    assert seen == [('api.openai.com', 'primary', 'Bearer openai-test'), ('localhost', 'writer', 'Bearer local-test')]
    monkeypatch.delenv('OPENAI_API_KEY')
    assert client.get('/api/frontend-config').json()['prompt_assistance']
    monkeypatch.delenv('PROMPT_MODEL')
    assert 'prompt_assistance' not in client.get('/api/frontend-config').json()
    assert client.post(path, json={**body, 'target': config['prompt_target']}).status_code == 400
    assert len(seen) == 2


def test_new_card_provider_and_workflow_defaults_follow_studio_without_rewriting_cards(client):
    def workflow(name):
        return client.post('/api/workflows', json={
            'name': name, 'graph': {'1': {'class_type': 'Text', 'inputs': {'text': '', 'seed': 1}}},
            'mappings': {'prompt': ['1', 'text'], 'param:seed': ['1', 'seed']}, 'outputs': ['1'],
        }).json()['id']

    project = _project(client)
    original = _card(client, project)
    first, second = workflow('First'), workflow('Second')
    config = client.get('/api/settings').json()
    config.update(new_card_provider='comfyui', comfyui_workflow=first, comfyui_url='http://localhost:8188')
    assert client.put('/api/settings', json=config).is_success
    inherited = _card(client, project)
    explicit = _card(client, project, provider='comfyui')
    pinned = _card(client, project, provider='comfyui', workflow_id=first, parameters={'seed': 42})
    config.update(new_card_provider='openai', comfyui_workflow=second)
    assert client.put('/api/settings', json=config).is_success
    response = client.post(f'/api/projects/{project}/runs', json={'card_ids': [original, inherited, explicit, pinned]})
    assert response.status_code == 201
    snapshots = {run['card_id']: run['snapshot'] for run in response.json()}
    assert snapshots[original]['provider'] == 'openai'
    assert snapshots[explicit]['card']['parameters'] == {}
    assert snapshots[explicit]['workflow']['id'] == second
    assert snapshots[inherited]['workflow']['id'] == second
    assert snapshots[inherited]['card']['workflow_id'] is None
    assert snapshots[pinned]['workflow']['id'] == first
    assert snapshots[pinned]['card']['parameters'] == {'seed': 42}
    assert client.put('/api/settings', json={**config, 'comfyui_workflow': 'missing'}).status_code == 400


def _uploaded_edit(client, project, card):
    asset = client.post(
        f'/api/projects/{project}/cards/{card}/image',
        files={'file': ('portrait.png', _png_bytes(), 'image/png')},
    ).json()['asset_id']
    runs = client.get(f'/api/projects/{project}').json()['runs']
    run = next(r for r in runs if asset in r['outputs'])
    return f"/api/runs/{run['id']}", {'asset_id': asset, 'feedback': 'Blue cloak', 'request_only': True}


@pytest.fixture
def local_editor(client):
    workflow = client.post('/api/workflows', json={
        'name': 'Local edit',
        'graph': {'1': {'class_type': 'Text', 'inputs': {'text': ''}},
                  '2': {'class_type': 'LoadImage', 'inputs': {'image': ''}}},
        'mappings': {'prompt': ['1', 'text'], 'source': ['2', 'image']}, 'outputs': ['1'],
    }).json()['id']
    config = client.get('/api/settings').json()
    config.update(comfyui_workflow=workflow, comfyui_url='http://localhost:8188')
    assert client.put('/api/settings', json=config).is_success
    return workflow


@pytest.mark.parametrize('change', ['provider', 'default', 'reference'])
def test_uploaded_edit_rechecks_review_before_queueing(client, monkeypatch, local_editor, change):
    monkeypatch.setenv('OPENAI_API_KEY', 'mock-only')
    monkeypatch.setenv('OPENAI_IMAGE_MODEL', 'gpt-image-2.6-sunburst')
    project = _project(client)
    card = _card(client, project, provider='comfyui' if change == 'provider' else 'openai', parameters={})
    path, edit = _uploaded_edit(client, project, card)
    edit['request_only'] = change != 'reference'
    preview = path + '/edit-options'
    review = client.get(preview, params={'request_only': edit['request_only']}).json()
    assert not review['reason']
    assert review['provider_id'] == ('comfyui' if change == 'provider' else 'openai')
    if change == 'provider':
        assert review['label'] == 'Local edit'
        assert client.put(f'/api/projects/{project}/cards/{card}', json={
            'title': 'Portrait', 'provider': 'openai', 'parameters': {},
        }).is_success
    elif change == 'default':
        config = client.get('/api/settings').json()
        config['openai_model'] = 'gpt-image-2.6-flare'
        assert client.put('/api/settings', json=config).is_success
    else:
        _asset(client, project, 'style')

    stale = client.post(path + '/revise', json={**edit, 'review_version': review['review_version']})
    assert stale.status_code == 409
    current = client.get(f'/api/projects/{project}').json()
    assert len(current['runs']) == 1
    assert current['cards'][0]['main_image_id'] == edit['asset_id']
    fresh = client.get(preview, params={'request_only': edit['request_only']}).json()
    revised = client.post(path + '/revise', json={**edit, 'review_version': fresh['review_version']})
    assert revised.status_code == 201, revised.text
    snap = revised.json()['snapshot']
    assert snap['provider'] == 'openai'
    assert snap['model'] == ('gpt-image-2.6-flare' if change == 'default' else 'gpt-image-2.6-sunburst')
    assert [r['role'] for r in snap['references']] == fresh['roles']


def test_uploaded_edit_can_replace_missing_default_and_rechecks_endpoint(client, monkeypatch, local_editor):
    monkeypatch.delenv('OPENAI_IMAGE_MODEL', raising=False)
    monkeypatch.setitem(model_catalog.get_catalog()['providers'], 'openai', {'models': [
        {'id': 'writer', 'active': True, 'capabilities': {'text_output': True}},
    ]})
    project = _project(client)
    card = _card(client, project, parameters={})
    path, edit = _uploaded_edit(client, project, card)
    preview = path + '/edit-options?request_only=true'
    response = client.get(preview)
    assert response.status_code == 200, response.text
    review = response.json()
    assert review['reason']
    choice, = review['choices']
    assert choice['target'] == {'provider': 'comfyui', 'model': local_editor}
    assert client.post(path + '/revise', json=edit).status_code == 400
    config = client.get('/api/settings').json()
    config['comfyui_url'] = 'http://localhost:8189'
    assert client.put('/api/settings', json=config).is_success
    edit['replacement'] = choice['target']
    assert client.post(path + '/revise', json={**edit, 'review_version': choice['review_version']}).status_code == 409
    fresh = client.get(preview).json()['choices'][0]
    revised = client.post(path + '/revise', json={**edit, 'review_version': fresh['review_version']})
    assert revised.status_code == 201, revised.text
    snap = revised.json()['snapshot']
    assert snap['workflow']['id'] == local_editor
    assert snap['comfyui_url'] == config['comfyui_url']
    assert snap['model'] is None and snap['card']['parameters'] == {}


def test_revision_respects_provider_source_limit(client, monkeypatch, local_editor):
    calls = []

    def adapter(target, snapshot, progress, cancelled):
        calls.append(target.operation)
        return [_png_bytes()]

    spec = model_resolution.ProviderSpec(
        id='style_only', name='Style Only', operations=model_resolution.IMAGE_OPERATIONS,
        reference_role_limits={'source': 0, 'style': 1}, catalog_fallback_default='style-v1',
        credential_resolver=lambda: ('dummy', None), image_adapter=adapter,
    )
    monkeypatch.setitem(model_resolution._PROVIDERS, spec.id, spec)
    project = _project(client)
    card = _card(client, project, provider=spec.id, parameters={})
    assert client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]}).status_code == 201
    assert tick()
    run = client.get(f'/api/projects/{project}').json()['runs'][0]
    response = client.post(
        f"/api/runs/{run['id']}/revise",
        json={'asset_id': run['selected'], 'feedback': 'More red', 'request_only': True},
    )
    assert response.status_code == 400
    assert 'source' in response.text
    assert not tick()
    assert calls == [model_resolution.IMAGE_GENERATION]

    monkeypatch.setenv('OPENAI_API_KEY', 'mock-only')
    path = f"/api/runs/{run['id']}"
    review = client.get(path + '/edit-options?request_only=true').json()
    assert 'source' in review['reason']
    assert review['roles'] == ['source']
    replacement = next(c for c in review['choices'] if c['target']['provider'] == 'openai')
    edit = {'asset_id': run['selected'], 'feedback': 'More red', 'request_only': True}
    invalid = {'provider': 'openai', 'model': 'unapproved'}
    assert client.post(path + '/revise', json={**edit, 'replacement': invalid}).status_code == 400
    revised = client.post(path + '/revise', json={**edit, 'replacement': replacement['target']})
    assert revised.status_code == 201, revised.text
    result = revised.json()
    assert result['revision_of'] == run['id'] and result['series_id'] == run['series_id']
    assert result['snapshot']['provider'] == 'openai'
    assert result['snapshot']['model'] == replacement['target']['model']
    assert result['snapshot']['card']['parameters'] == replacement['parameters']
    assert result['snapshot']['prompt'] == 'More red'
    assert 'mock-only' not in revised.text
    local = next(c for c in review['choices'] if c['target']['provider'] == 'comfyui')
    assert local['target']['model'] == local_editor
    switch = {**edit, 'replacement': local['target']}
    wrong_choice = client.post(path + '/revise', json={**switch, 'review_version': replacement['review_version']})
    assert wrong_choice.status_code == 409
    switched = client.post(path + '/revise', json={**switch, 'review_version': local['review_version']})
    assert switched.status_code == 201, switched.text
    snap = switched.json()['snapshot']
    assert snap['workflow']['id'] == local_editor
    assert snap['model'] is None and 'model_metadata' not in snap
    assert snap['card']['parameters'] == {} and snap['card']['workflow_id'] == local_editor
    current = client.get(f'/api/projects/{project}').json()
    assert current['cards'][0]['provider'] == spec.id
    assert next(r for r in current['runs'] if r['id'] == run['id'])['snapshot'] == run['snapshot']
    assert calls == [model_resolution.IMAGE_GENERATION]


@pytest.mark.parametrize('gemini_enabled', [False, True])
def test_wand_image_flag_requires_provider_support(client, monkeypatch, gemini_enabled):
    if gemini_enabled:
        monkeypatch.setenv('GEMINI_API_KEY', 'test-google-key')
    spec = model_resolution.ProviderSpec(
        id='writer', name='Writer', operations=frozenset({model_resolution.TEXT_OUTPUT}),
        credential_resolver=lambda: ('dummy', None), text_adapter=lambda *_: pytest.fail('unexpected call'),
        endpoint_resolver=lambda *_: (httpx.URL('https://example.test'), None),
    )
    monkeypatch.setitem(model_resolution._PROVIDERS, spec.id, spec)
    monkeypatch.setenv('PROMPT_PROVIDER', spec.id)
    monkeypatch.setenv('PROMPT_MODEL', 'writer-v1')
    monkeypatch.setenv('PROMPT_ALLOW_IMAGES', 'true')
    config = client.get('/api/frontend-config').json()
    assert config['prompt_assistance']
    # Gemini enables images globally, but the selected text-only writer still rejects them.
    assert config['prompt_images'] is gemini_enabled
    info = next(p for p in client.get('/api/providers').json() if p['id'] == spec.id)
    assert not info['operations']['text_with_image_input']['available']
    assert not info['prompt_capabilities']['image_input']
    response = client.post('/api/prompt-suggestion', json={'kind': 'image', 'prompt': '', 'image': _jpeg_b64()})
    assert response.status_code == 400


@pytest.mark.parametrize('field', ['model', 'prompt', 'image', 'image[]'])
def test_openai_reserves_request_fields_even_if_catalog_allows_them(client, monkeypatch, field):
    catalog = model_catalog.get_catalog()['providers']['openai']
    monkeypatch.setitem(catalog['custom_model_parameters'], field, {'type': 'string'})
    project = _project(client)
    card = _card(client, project, model_override='custom-image', parameters={field: 'writer'})
    result = client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]})
    assert result.status_code == 400
    assert 'reserved' in result.json()['detail'] and field in result.json()['detail']
    assert not client.get(f'/api/projects/{project}').json()['runs']


def test_retry_rejects_stored_model_override_before_image_adapter(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'dummy')
    monkeypatch.setattr(providers, 'openai', lambda *args, **kwargs: pytest.fail('unexpected call'))
    # A previous catalog allowed a parameter that would replace the resolved edit model.
    snapshot = {
        'provider': 'openai', 'model': 'original-image',
        'model_metadata': {'parameters': {'model': {'type': 'string'}}},
        'card': {'provider': 'openai', 'parameters': {'model': 'writer'}},
        'references': [{'role': 'source', 'path': 'source.png'}],
    }
    with pytest.raises(model_resolution.UnsupportedOperationError, match='reserved.*model'):
        providers.generate(snapshot, lambda *_: None, lambda: False)


def test_preset_reset_uses_registered_image_providers(monkeypatch):
    spec = model_resolution.ProviderSpec(
        id='acme', name='Acme', operations=frozenset({model_resolution.IMAGE_EDITING}),
    )
    monkeypatch.setitem(model_resolution._PROVIDERS, spec.id, spec)
    proposal = {'setting': 'field:provider', 'reason': 'Change provider', 'action': 'replace'}
    assert PresetResetProposal(**proposal, value=spec.id).value == spec.id
    for invalid in ('custom_chat', 'unknown', None, [], {}):
        with pytest.raises(ValueError, match='valid replacement provider'):
            PresetResetProposal(**proposal, value=invalid)
