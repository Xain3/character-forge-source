"""Offline coverage of the bundled Qwen presets against a mocked ComfyUI server."""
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

MODEL_FIELDS = {'unet_name', 'clip_name', 'vae_name'}
GENERATE = 'qwen-image-2512'
SOURCE_EDIT = 'qwen-image-edit-2511'
ONE_CHARACTER = 'qwen-image-edit-2511-character'
TWO_CHARACTERS = 'qwen-image-edit-2511-two-characters'
PROMPT = '一只戴着红色围巾的狐狸, holding a sign that says “Bienvenue” — Ж'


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
    return {preset['id']: preset for preset in client.get('/api/workflow-presets').json()
            if preset['id'].startswith('qwen-')}


def import_preset(client, preset):
    body = {key: preset[key] for key in ('name', 'graph', 'mappings', 'outputs', 'parameters')}
    response = client.post('/api/workflows', json=body)
    assert response.status_code == 201, response.text
    return response.json()['id']


def node_of(preset, class_type):
    return next(key for key, node in preset['graph'].items() if node['class_type'] == class_type)


class ComfyServer:
    """Answer the ComfyUI HTTP API with the nodes and files that the presets declare."""

    def __init__(self, monkeypatch, all_presets):
        self.prompts, self.uploads, self.deleted = [], [], []
        self.failure = None
        self.info, self.output_nodes = {}, set()
        models = {}
        for preset in all_presets.values():
            self.output_nodes.update(preset['outputs'])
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
                    elif not field.startswith('image'):  # Qwen's extra images are optional inputs.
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
            self.prompts.append(json.loads(request.read())['prompt'])
            return httpx.Response(200, json={'prompt_id': 'job'})
        if path == '/queue':
            self.deleted += json.loads(request.read())['delete']
            return httpx.Response(200)
        if path == '/history/job':
            if self.failure:
                status = {'status_str': 'error', 'messages': [
                    ['execution_start', {}], ['execution_error', self.failure]]}
                return httpx.Response(200, json={'job': {'status': status, 'outputs': {}}})
            outputs = {node: {'images': [{'filename': 'out.png'}]} for node in self.output_nodes}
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


def upload_reference(client, project_id, role, color):
    response = client.post(
        f'/api/projects/{project_id}/assets',
        files={'file': ('ref.png', png(color), 'image/png')}, data={'role': role},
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


def test_presets_import_with_supported_controls_and_reference_roles(client):
    all_presets = presets(client)
    assert {name: preset['license'] for name, preset in all_presets.items()} == dict.fromkeys(
        (GENERATE, SOURCE_EDIT, ONE_CHARACTER, TWO_CHARACTERS), 'Apache-2.0')
    for preset in all_presets.values():
        loaded = {value for node in preset['graph'].values()
                  for field, value in node['inputs'].items() if field in MODEL_FIELDS}
        assert {path.split('/')[1] for path in preset['files']} == loaded

    ids = {name: import_preset(client, preset) for name, preset in all_presets.items()}
    comfy = next(p for p in client.get('/api/providers').json() if p['id'] == 'comfyui')
    workflows = {workflow['id']: workflow for workflow in comfy['workflows']}
    generate = workflows[ids[GENERATE]]
    assert set(generate['parameters']) == {'width', 'height', 'steps', 'cfg', 'seed'}
    assert generate['parameters']['width']['values'] == [928, 1056, 1104, 1328, 1472, 1584, 1664]
    for name, roles in [(GENERATE, []), (SOURCE_EDIT, ['source']),
                        (ONE_CHARACTER, ['character1', 'source']),
                        (TWO_CHARACTERS, ['character1', 'character2', 'source'])]:
        assert workflows[ids[name]]['capabilities']['reference_roles'] == roles


@pytest.mark.parametrize('parameters', [{'width': 1024}, {'steps': 101}, {'cfg': 0}, {'seed': -1}])
def test_unsupported_dimensions_and_settings_are_rejected(client, parameters):
    workflow_id = import_preset(client, presets(client)[GENERATE])
    project_id = new_project(client)
    card_id = new_card(client, project_id, workflow_id, parameters=parameters)
    assert submit(client, project_id, card_id).status_code == 400
    assert not client.get(f'/api/projects/{project_id}').json()['runs']


@pytest.mark.parametrize('preset,references', [
    (GENERATE, ['source']),
    (SOURCE_EDIT, []),
    (SOURCE_EDIT, ['source', 'character']),
    (TWO_CHARACTERS, ['source', 'character']),
    (TWO_CHARACTERS, ['source', 'character', 'character', 'character']),
])
def test_reference_counts_must_match_the_preset(client, preset, references):
    workflow_id = import_preset(client, presets(client)[preset])
    project_id = new_project(client)
    for index, role in enumerate(references):
        upload_reference(client, project_id, role, (0, index * 40, 0))
    assert submit(client, project_id, new_card(client, project_id, workflow_id)).status_code == 400


def test_studio_default_generation_ordered_edits_retry_and_export(client, monkeypatch):
    all_presets = presets(client)
    server = ComfyServer(monkeypatch, all_presets)
    generate = import_preset(client, all_presets[GENERATE])
    source_edit = import_preset(client, all_presets[SOURCE_EDIT])
    two_characters = import_preset(client, all_presets[TWO_CHARACTERS])
    studio = client.get('/api/settings').json()
    saved = client.put('/api/settings', json={**studio, 'comfyui_workflow': generate})
    assert saved.is_success, saved.text

    # The Studio default workflow applies to a card without its own selection.
    project_id = new_project(client)
    parent = new_card(client, project_id, None, prompt=PROMPT, parameters={'width': 928})
    parent_run = submit(client, project_id, parent).json()[0]
    parent_run = complete(client, project_id, parent_run['id'])
    graph = server.prompts[-1]
    assert PROMPT in graph[all_presets[GENERATE]['mappings']['prompt'][0]]['inputs']['text']
    assert graph[node_of(all_presets[GENERATE], 'EmptySD3LatentImage')]['inputs'] == {
        'width': 928, 'height': 1328, 'batch_size': 1}
    assert graph['8']['inputs']['seed'] == parent_run['snapshot']['generated_parameters']['seed']

    # A card's own workflow overrides the default and edits the parent's result.
    child = new_card(client, project_id, source_edit, parent_id=parent)
    child_run = next(run for run in submit(client, project_id, child, pipeline=True, missing_only=True).json()
                     if run['card_id'] == child)
    child_run = complete(client, project_id, child_run['id'])
    assert [ref['role'] for ref in child_run['snapshot']['references']] == ['source']
    assert client.get(f"/api/assets/{parent_run['outputs'][0]}/file").content in server.uploads[-1]

    # Multi-reference edits keep the order: source, first character, second character.
    third = new_card(client, project_id, two_characters, parent_id=parent)
    characters = [parent_run['outputs'][0], child_run['outputs'][0]]
    for asset_id in characters:
        assert client.post(f'/api/projects/{project_id}/assets/{asset_id}/reference',
                           json={'role': 'character', 'target_card_id': third}).is_success
    server.uploads.clear()
    third_run = next(run for run in submit(client, project_id, third, pipeline=True, missing_only=True).json()
                     if run['card_id'] == third)
    third_run = complete(client, project_id, third_run['id'])
    assert [ref['role'] for ref in third_run['snapshot']['references']] == [
        'source', 'character1', 'character2']
    for asset_id, upload in zip(characters, server.uploads[1:], strict=True):
        assert client.get(f'/api/assets/{asset_id}/file').content in upload
    graph = server.prompts[-1]
    positive = graph[node_of(all_presets[TWO_CHARACTERS], 'TextEncodeQwenImageEditPlus')]['inputs']
    first = graph[positive['image1'][0]]
    assert graph[first['inputs']['image'][0]]['inputs']['image'] == 'upload-1.png'
    assert graph[positive['image2'][0]]['inputs']['image'] == 'upload-2.png'
    assert graph[positive['image3'][0]]['inputs']['image'] == 'upload-3.png'
    text = graph[positive['prompt'][0]]['inputs']
    assert text['string_a'].startswith('Picture 1') and 'Rearing up' in text['string_b']

    # Retry keeps the workflow, ordered references, parameters and random seed.
    revision = client.post(f"/api/runs/{third_run['id']}/revise",
                           json={'asset_id': third_run['outputs'][0], 'feedback': 'Smile'})
    assert revision.is_success, revision.text
    frozen = revision.json()['snapshot']
    assert client.post(f"/api/runs/{revision.json()['id']}/cancel").is_success
    assert not tick()
    assert client.put('/api/settings', json={**studio, 'comfyui_workflow': source_edit}).is_success
    assert client.post(f"/api/runs/{revision.json()['id']}/retry").is_success
    retried = complete(client, project_id, revision.json()['id'])
    assert retried['snapshot'] == frozen

    export = client.get(f'/api/projects/{project_id}/export')
    assert export.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(export.content)).namelist()
    for run in (parent_run, child_run, third_run, retried):
        assert any(run['outputs'][0][:8] in name for name in names)


def test_cancelling_queued_remote_work_deletes_only_that_job(client, monkeypatch):
    all_presets = presets(client)
    server = ComfyServer(monkeypatch, all_presets)
    workflow_id = import_preset(client, all_presets[GENERATE])
    project_id = new_project(client)
    snapshot = submit(client, project_id, new_card(client, project_id, workflow_id)).json()[0]['snapshot']
    checks = iter([False])  # Cancel only after the job has been submitted.
    with pytest.raises(providers.Cancelled):
        providers.generate(snapshot, lambda *args: None, lambda: next(checks, True))
    assert server.deleted == ['job']


def failed_run(client, monkeypatch, break_server):
    all_presets = presets(client)
    server = ComfyServer(monkeypatch, all_presets)
    workflow_id = import_preset(client, all_presets[SOURCE_EDIT])
    project_id = new_project(client)
    upload_reference(client, project_id, 'source', (0, 0, 200))
    run = submit(client, project_id, new_card(client, project_id, workflow_id)).json()[0]
    break_server(server)
    assert tick()
    run = run_by_id(client, project_id, run['id'])
    assert run['status'] == 'failed'
    return server, run['message']


@pytest.mark.parametrize('break_server,message', [
    (lambda server: server.info.pop('TextEncodeQwenImageEditPlus'),
     'missing custom node TextEncodeQwenImageEditPlus'),
    (lambda server: server.info['UNETLoader']['input']['required'].update(unet_name=[['other.safetensors']]),
     'unavailable unet_name (qwen_image_edit_2511_fp8mixed.safetensors)'),
    (lambda server: server.info['CLIPLoader']['input']['required'].update(clip_name=[[]]),
     'unavailable clip_name (qwen_2.5_vl_7b_fp8_scaled.safetensors)'),
])
def test_missing_weights_and_nodes_stop_before_submission(client, monkeypatch, break_server, message):
    server, actual = failed_run(client, monkeypatch, break_server)
    assert message in actual
    assert not server.uploads and not server.prompts


@pytest.mark.parametrize('error,message', [
    ({'node_id': '15', 'node_type': 'KSampler', 'exception_type': 'torch.OutOfMemoryError',
      'exception_message': 'Allocation on device'}, 'ran out of memory at node 15 (KSampler)'),
    ({'node_id': '1', 'node_type': 'UNETLoader', 'exception_type': 'safetensors_rust.SafetensorError',
      'exception_message': 'Error while deserializing header'},
     'failed at node 1 (UNETLoader): Error while deserializing header'),
])
def test_execution_failures_are_actionable(client, monkeypatch, error, message):
    _, actual = failed_run(client, monkeypatch, lambda server: setattr(server, 'failure', error))
    assert message in actual
