import json
from argparse import Namespace
from unittest.mock import AsyncMock

import httpx
import pytest

import manual_provider as runner


@pytest.fixture
def offline(monkeypatch, tmp_path):
    monkeypatch.setenv('DATA_DIR', str(tmp_path))
    monkeypatch.setenv('COMFYUI_URL', 'http://127.0.0.1:8188')
    monkeypatch.setenv('OPENAI_API_KEY', 'fake')
    monkeypatch.setattr(httpx.Client, 'send', lambda *a, **kw: pytest.fail('Unexpected HTTP'))
    monkeypatch.setattr(httpx.AsyncClient, 'send', lambda *a, **kw: pytest.fail('Unexpected HTTP'))
    monkeypatch.setattr('builtins.input', lambda _: pytest.fail('Unexpected confirmation'))


@pytest.mark.parametrize('output,has_input', [(False, True), (True, False), (True, True)])
def test_comfy_preflight(offline, tmp_path, monkeypatch, output, has_input):
    path = tmp_path / 'workflow.json'
    inputs = {'text': 'test'}
    if has_input:
        inputs['seed'] = 1
    path.write_text(json.dumps({
        'name': 'test', 'graph': {'1': {'class_type': 'Example', 'inputs': inputs}},
        'mappings': {'prompt': ['1', 'text']}, 'outputs': ['1'],
    }))
    info = {'Example': {'output_node': output, 'input': {
        'required': {'text': ['STRING'], 'seed': ['INT']},
    }}}

    def send(self, request, **kwargs):
        assert request.method == 'GET' and request.url.path == '/object_info'
        return httpx.Response(200, request=request, json=info)

    monkeypatch.setattr(httpx.Client, 'send', send)
    args = Namespace(provider='comfyui', kind='image', model=str(path), size=None, ratio=None, generate=False)
    if output and has_input:
        runner.run(args)
    else:
        with pytest.raises(SystemExit, match='workflow'):
            runner.run(args)


@pytest.mark.parametrize('case', ['missing', 'denied', 'lookup', 'cancel', 'confirmed'])
def test_submission_guard(offline, monkeypatch, case):
    from app import model_resolution as models

    adapter = AsyncMock(return_value='A fox.')
    monkeypatch.setattr(models, 'get_provider', _provider_with_adapter(models, adapter))
    model = 'gpt-4o-mini'
    args = Namespace(provider='openai', kind='text', model=model, size=None, ratio=None,
                     generate=case != 'lookup')

    def get(url, **kwargs):
        assert case != 'missing'
        assert kwargs['headers']['Authorization'] == 'Bearer fake'
        return httpx.Response(401 if case == 'denied' else 200, json={'id': model})

    monkeypatch.setattr(httpx, 'get', get)
    if case == 'missing':
        monkeypatch.delenv('OPENAI_API_KEY')
    if case in ('cancel', 'confirmed'):
        monkeypatch.setattr('builtins.input', lambda _: model if case == 'confirmed' else 'no')
    if case in ('lookup', 'confirmed'):
        runner.run(args)
    else:
        with pytest.raises((SystemExit, models.ResolutionError)):
            runner.run(args)
    assert adapter.await_count == int(case == 'confirmed')


def _provider_with_adapter(models, adapter):
    from dataclasses import replace

    spec = replace(models.get_provider('openai'), text_adapter=adapter)
    return lambda provider: spec
