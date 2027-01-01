"""Offline coverage of the bundled FLUX presets against a mocked ComfyUI server."""
import io
import json
import os
import tempfile
import zipfile

os.environ.setdefault('DATA_DIR', tempfile.mkdtemp(prefix='forge-test-'))
import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import providers
from app.db import Base, engine
from app.main import app
from app.worker import tick

MODEL_FIELDS = {'unet_name', 'clip_name', 'clip_name1', 'clip_name2', 'vae_name'}


@pytest.fixture
def client():
    Base.metadata.drop_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql('DROP TABLE IF EXISTS alembic_version')
    with TestClient(app) as test_client:
        yield test_client


def png(color):
    buffer = io.BytesIO()
    Image.new('RGB', (64, 64), color).save(buffer, format='PNG')
    return buffer.getvalue()


def presets(client):
    return {preset['id']: preset for preset in client.get('/api/workflow-presets').json()}


def import_preset(client, preset):
    body = {key: preset[key] for key in ('name', 'graph', 'mappings', 'outputs', 'parameters')}
    response = client.post('/api/workflows', json=body)
    assert response.status_code == 201, response.text
    return response.json()['id']


class ComfyServer:
    """Answer the ComfyUI HTTP API with the nodes and files that the presets declare."""

    def __init__(self, monkeypatch, all_presets):
        self.prompts, self.uploads, self.deleted = [], [], []
        self.rejection = None
        self.info = {}
        models = {}
        for preset in all_presets.values():
            for node in preset['graph'].values():
                for field, value in node['inputs'].items():
                    if field in MODEL_FIELDS:
                        models.setdefault((node['class_type'], field), set()).add(value)
        for preset in all_presets.values():
            for node in preset['graph'].values():
                cls = node['class_type']
                required = self.info.setdefault(
                    cls, {'input': {'required': {}}, 'output_node': cls == 'SaveImage'},
                )['input']['required']
                for field in node['inputs']:
                    if (cls, field) in models:
                        required[field] = [sorted(models[cls, field])]
                    elif cls == 'LoadImage':
                        required[field] = [['already-on-server.png']]
                    elif field == 'steps':
                        required[field] = ['INT', {'min': 1, 'max': 10000}]
                    else:
                        required[field] = ['*']
        real_client = httpx.Client
        monkeypatch.setattr(providers.httpx, 'Client', lambda **kw: real_client(
            transport=httpx.MockTransport(self.handle), **kw))
        monkeypatch.setattr(providers, 'connect', self.no_websocket)

    def no_websocket(self, *args, **kwargs):
        raise OSError('No websocket in tests')

    def handle(self, request):
        path = request.url.path
        if path == '/object_info':
            return httpx.Response(200, json=self.info)
        if path == '/upload/image':
            self.uploads.append(request.read())
            return httpx.Response(200, json={'name': f'upload-{len(self.uploads)}.png'})
        if path == '/prompt':
            if self.rejection:
                return httpx.Response(400, json=self.rejection)
            self.prompts.append(json.loads(request.read())['prompt'])
            return httpx.Response(200, json={'prompt_id': 'job'})
        if path == '/queue':
            self.deleted += json.loads(request.read())['delete']
            return httpx.Response(200)
        if path == '/history/job':
            outputs = {node: {'images': [{'filename': 'out.png'}]} for node in ('10', '13', '16')}
            return httpx.Response(200, json={'job': {'outputs': outputs}})
        if path == '/view':
            return httpx.Response(200, content=png((len(self.prompts) * 40, 0, 0)))
        raise AssertionError(path)


def new_project(client):
    return client.post('/api/projects', json={'name': 'Owlbear', 'instructions': 'Six legs.'}).json()['id']


def new_card(client, project_id, workflow_id, **fields):
    body = {'title': 'Pose', 'prompt': 'Rearing up', 'provider': 'comfyui',
            'parameters': {}, 'workflow_id': workflow_id, **fields}
    response = client.post(f'/api/projects/{project_id}/cards', json=body)
    assert response.is_success, response.text
    return response.json()['id']


def upload_reference(client, project_id, role, data):
    response = client.post(
        f'/api/projects/{project_id}/assets',
        files={'file': ('ref.png', data, 'image/png')}, data={'role': role},
    )
    assert response.is_success, response.text


def submit(client, project_id, card_id, **options):
    return client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id], **options})


def run_by_id(client, project_id, run_id):
    runs = client.get(f'/api/projects/{project_id}').json()['runs']
    return next(run for run in runs if run['id'] == run_id)


def complete(client, project_id, run_id):
    assert tick()
    run = run_by_id(client, project_id, run_id)
    assert run['status'] == 'completed', run['message']
    return run


def test_presets_import_and_expose_only_supported_controls(client):
    all_presets = presets(client)
    assert {preset['license'] for preset in all_presets.values()} == {
        'Apache-2.0', 'FLUX.1 [dev] Non-Commercial License'}
    ids = {name: import_preset(client, preset) for name, preset in all_presets.items()}
    comfy = next(p for p in client.get('/api/providers').json() if p['id'] == 'comfyui')
    workflows = {workflow['id']: workflow for workflow in comfy['workflows']}

    schnell = workflows[ids['flux1-schnell']]
    assert set(schnell['parameters']) == {'n', 'width', 'height', 'steps', 'seed'}
    assert schnell['parameters']['width']['values'][0] == 512
    assert schnell['capabilities']['reference_roles'] == []
    kontext = workflows[ids['flux1-kontext-dev-edit']]
    assert set(kontext['parameters']) == {'n', 'steps', 'guidance', 'seed'}
    assert kontext['capabilities']['reference_roles'] == ['source']
    contextual = workflows[ids['flux2-klein-4b-contextual-edit']]
    assert contextual['capabilities']['reference_roles'] == ['character1', 'source']


@pytest.mark.parametrize('parameters', [{'n': 5}, {'width': 1000}, {'steps': 9}, {'guidance': 2}, {'seed': -1}])
def test_unsupported_card_overrides_are_rejected_before_submission(client, parameters):
    workflow_id = import_preset(client, presets(client)['flux1-schnell'])
    project_id = new_project(client)
    card_id = new_card(client, project_id, workflow_id, parameters=parameters)
    assert submit(client, project_id, card_id).status_code == 400
    assert not client.get(f'/api/projects/{project_id}').json()['runs']


@pytest.mark.parametrize('parameters,message', [
    ({'width': {'type': 'integer'}}, 'Map parameter'),
    ({'steps': {'type': 'size'}}, 'unsupported type'),
    ({'steps': {'type': 'number', 'randomize': True}}, 'randomized'),
])
def test_invalid_parameter_definitions_are_rejected(client, parameters, message):
    preset = presets(client)['flux1-schnell']
    mappings = {key: value for key, value in preset['mappings'].items() if key != 'param:width'}
    response = client.post('/api/workflows', json={
        'name': 'Bad', 'graph': preset['graph'], 'mappings': mappings,
        'outputs': preset['outputs'], 'parameters': parameters,
    })
    assert response.status_code == 400 and message in response.text


def test_generation_source_edit_contextual_edit_retry_and_export(client, monkeypatch):
    all_presets = presets(client)
    server = ComfyServer(monkeypatch, all_presets)
    generate = import_preset(client, all_presets['flux1-schnell'])
    source_only = import_preset(client, all_presets['flux1-kontext-dev-edit'])
    contextual = import_preset(client, all_presets['flux2-klein-4b-contextual-edit'])
    project_id = new_project(client)
    parent = new_card(client, project_id, generate, parameters={'width': 768})
    child = new_card(client, project_id, source_only, parent_id=parent, parameters={'n': 2})

    pipeline = submit(client, project_id, child, pipeline=True).json()
    parent_run = next(run for run in pipeline if run['card_id'] == parent)
    child_run = next(run for run in pipeline if run['card_id'] == child)
    seed = parent_run['snapshot']['generated_parameters']['seed']
    assert parent_run['snapshot']['card']['parameters'] == {'width': 768}
    parent_run = complete(client, project_id, parent_run['id'])
    assert server.prompts[-1]['6']['inputs'] == {'width': 768, 'height': 1024, 'batch_size': 1}
    assert server.prompts[-1]['8']['inputs']['seed'] == seed
    parent_output = parent_run['outputs'][0]
    parent_bytes = client.get(f'/api/assets/{parent_output}/file').content

    child_run = complete(client, project_id, child_run['id'])
    assert server.prompts[-1]['14']['inputs']['amount'] == 2
    assert child_run['snapshot']['references'][0]['id'] == parent_output
    assert parent_bytes in server.uploads[-1]
    assert server.prompts[-1]['4']['inputs']['image'] == 'upload-1.png'

    # A contextual edit keeps the character reference; a source-only edit cannot use this workflow.
    third = new_card(client, project_id, contextual, parent_id=parent)
    assert client.post(
        f'/api/projects/{project_id}/assets/{parent_output}/reference',
        json={'role': 'character', 'target_card_id': third},
    ).is_success
    third_run = next(run for run in submit(client, project_id, third, pipeline=True, missing_only=True).json()
                     if run['card_id'] == third)
    third_run = complete(client, project_id, third_run['id'])
    assert [ref['role'] for ref in third_run['snapshot']['references']] == ['source', 'character1']
    revise = f"/api/runs/{third_run['id']}/revise"
    edit = {'asset_id': third_run['outputs'][0], 'feedback': 'Smile'}
    assert client.post(revise, json={**edit, 'request_only': True}).status_code == 400
    revision = client.post(revise, json=edit)
    assert revision.is_success, revision.text
    assert (revision.json()['snapshot']['generated_parameters']['seed']
            != third_run['snapshot']['generated_parameters']['seed'])

    # Cancellation and retry keep the saved settings, including the random seed.
    saved = revision.json()['snapshot']
    assert client.post(f"/api/runs/{revision.json()['id']}/cancel").is_success
    assert not tick()
    assert client.post(f"/api/runs/{revision.json()['id']}/retry").is_success
    retried = complete(client, project_id, revision.json()['id'])
    assert retried['snapshot'] == saved
    assert server.prompts[-1]['13']['inputs']['noise_seed'] == saved['generated_parameters']['seed']
    assert server.prompts[-1]['4']['inputs']['text'].endswith('Smile')

    export = client.get(f'/api/projects/{project_id}/export')
    assert export.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(export.content)).namelist()
    for output in [parent_output, *child_run['outputs'], *retried['outputs']]:
        assert any(output[:8] in name for name in names)


def test_cancelling_queued_remote_work_deletes_only_that_job(client, monkeypatch):
    all_presets = presets(client)
    server = ComfyServer(monkeypatch, all_presets)
    workflow_id = import_preset(client, all_presets['flux2-klein-4b'])
    project_id = new_project(client)
    snapshot = submit(client, project_id, new_card(client, project_id, workflow_id)).json()[0]['snapshot']
    checks = iter([False])  # Cancel only after the job has been submitted.
    with pytest.raises(providers.Cancelled):
        providers.generate(snapshot, lambda *args: None, lambda: next(checks, True))
    assert server.deleted == ['job']


@pytest.mark.parametrize('break_server,message', [
    (lambda server: server.info.pop('ReferenceLatent'), 'missing custom node ReferenceLatent'),
    (lambda server: server.info['UNETLoader']['input']['required'].update(unet_name=[['other.safetensors']]),
     'unavailable unet_name (flux1-dev-kontext_fp8_scaled.safetensors)'),
    (lambda server: server.info['VAELoader']['input']['required'].update(
        vae_name=['COMBO', {'options': ['other.safetensors']}]), 'unavailable vae_name (ae.safetensors)'),
    (lambda server: server.info['SaveImage'].update(output_node=False), 'not a verified output node'),
    (lambda server: server.info['KSampler']['input']['required'].update(
        steps=['INT', {'min': 1, 'max': 10}]), 'steps is outside the server limits (20)'),
    (lambda server: server.info['KSampler']['input']['required'].update(new_input=['FLOAT']),
     'missing required input new_input'),
    (lambda server: setattr(server, 'rejection', {'node_errors': {'11': {
        'class_type': 'KSampler', 'errors': [{'message': 'Value not in list', 'details': 'scheduler'}]}}}),
     'Node 11 (KSampler): Value not in list scheduler'),
])
def test_missing_dependencies_are_reported_before_generation(client, monkeypatch, break_server, message):
    all_presets = presets(client)
    server = ComfyServer(monkeypatch, all_presets)
    workflow_id = import_preset(client, all_presets['flux1-kontext-dev-edit'])
    project_id = new_project(client)
    upload_reference(client, project_id, 'source', png((0, 0, 200)))
    run = submit(client, project_id, new_card(client, project_id, workflow_id)).json()[0]
    break_server(server)
    assert tick()
    run = run_by_id(client, project_id, run['id'])
    assert run['status'] == 'failed' and message in run['message']
    assert not server.prompts
    if not server.rejection:
        assert not server.uploads
