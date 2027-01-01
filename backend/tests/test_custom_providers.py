import base64
import functools
import io
import json
import os
import socket
import tempfile
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='forge-custom-provider-test-')

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import db, endpoint_policy, model_resolution, provider_credentials
from app.db import Base, Record, Session, engine
from app.main import app
from app.worker import tick

KEY = 'fake-custom-secret-key'
BEARER = ' '.join(('Bearer', KEY))
ORIGIN = 'http://localhost'


def _png() -> bytes:
    buffer = io.BytesIO()
    Image.new('RGB', (32, 32), (80, 140, 220)).save(buffer, format='PNG')
    return buffer.getvalue()


def _completion(text='Lantern glow'):
    return {'choices': [{'finish_reason': 'stop', 'message': {'content': text}}]}


def _images():
    return {'data': [{'b64_json': base64.b64encode(_png()).decode()}]}


class FakeServer(BaseHTTPRequestHandler):
    def _reply(self, status, payload, headers=None):
        body = json.dumps(payload).encode()
        self.send_response(status)
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.server.calls.append(('GET', self.path, self.headers.get('Authorization'), b''))
        if self.server.status != 200:
            self._reply(self.server.status, {'error': 'bad key ' + KEY}, {'Location': 'http://169.254.169.254/'})
        else:
            self._reply(200, {'data': getattr(self.server, 'models', [{'id': 'writer'}, {'id': 'painter'}, {'id': KEY}])})

    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length']))
        self.server.calls.append(('POST', self.path, self.headers.get('Authorization'), body))
        if self.path == '/v1/chat/completions':
            self._reply(200, _completion())
        else:
            self._reply(200, _images())

    def log_message(self, *args):
        pass


@pytest.fixture
def server():
    instance = ThreadingHTTPServer(('127.0.0.1', 0), FakeServer)
    instance.calls, instance.status = [], 200
    thread = threading.Thread(target=instance.serve_forever, daemon=True)
    thread.start()
    instance.url = f'http://127.0.0.1:{instance.server_port}/v1'
    yield instance
    instance.shutdown()
    instance.server_close()


@pytest.fixture
def client(monkeypatch):
    for name in (endpoint_policy.LOCAL_HOSTS_ENV, endpoint_policy.REMOTE_HOSTS_ENV, 'CHARFORGE_LOOPBACK_ONLY'):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv('_CHARFORGE_LAUNCHER_BIND', '127.0.0.1')
    Base.metadata.drop_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql('DROP TABLE IF EXISTS alembic_version')
    (db.DATA / 'provider_credentials.json').unlink(missing_ok=True)
    with TestClient(app, base_url=ORIGIN, client=('127.0.0.1', 50000)) as test_client:
        yield test_client


def _headers(client):
    token = client.get('/api/custom-providers').json()['csrf_token']
    return {'Origin': ORIGIN, 'X-CSRF-Token': token}


def _definition(server=None, **changes):
    return {
        'name': 'Studio box', 'network': 'local', 'base_url': server.url if server else 'http://localhost:1/v1',
        'auth': 'api_key', 'api_key': KEY, 'text_model': 'writer', 'generation_model': 'painter',
        'editing_model': 'retoucher', **changes,
    }


def _create(client, server=None, **changes):
    response = client.post('/api/custom-providers', json=_definition(server, **changes), headers=_headers(client))
    assert response.status_code == 200, response.text
    return response.json()


def _project(client):
    return client.post('/api/projects', json={'name': 'Aria', 'instructions': 'Ink wash.'}).json()['id']


def _card(client, project_id, provider_id, **extra):
    response = client.post(
        f'/api/projects/{project_id}/cards',
        json={'title': 'Portrait', 'prompt': 'Standing by a lantern', 'provider': provider_id, **extra},
    )
    assert response.status_code == 201, response.text
    return response.json()['id']


def _stored_text():
    with Session() as session:
        return json.dumps([row.body for row in session.query(Record).all()])


def test_configure_generate_edit_and_remove_a_local_provider(client, server):
    created = _create(client, server)
    assert created['has_key'] is True
    assert created['endpoint_label'] == server.url.removesuffix('/v1')
    assert 'api_key' not in created
    assert not server.calls, 'Saving settings must not contact the server.'
    assert (db.DATA / 'provider_credentials.json').stat().st_mode & 0o777 == 0o600

    listing = client.get('/api/custom-providers')
    assert listing.headers['cache-control'] == 'no-store'
    assert KEY not in listing.text
    inventory = client.get('/api/providers').json()
    entry = next(item for item in inventory if item['id'] == created['id'])
    assert entry['custom'] is True
    assert entry['endpoint_label'] == created['endpoint_label']
    assert entry['operation_models']['image_generation'] == 'painter'
    assert entry['operation_models']['image_editing'] == 'retoucher'
    assert not server.calls, 'Opening settings must not contact the server.'

    check = client.post(f"/api/custom-providers/{created['id']}/check", headers=_headers(client))
    assert check.json()['models'] == ['writer', 'painter']
    assert check.json()['missing_models'] == ['retoucher']
    assert set(check.json()['verification'].values()) == {'unknown'}
    assert server.calls == [('GET', '/v1/models', BEARER, b'')]
    server.calls.clear()

    suggestion = client.post('/api/prompt-suggestion', json={
        'kind': 'image', 'prompt': '', 'target': {'provider': created['id'], 'model': 'writer'},
    })
    assert suggestion.json() == {'prompt': 'Lantern glow'}, suggestion.text
    assert json.loads(server.calls[-1][3])['model'] == 'writer'

    project_id = _project(client)
    card_id = _card(client, project_id, created['id'])
    queued = client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]})
    assert queued.status_code == 201, queued.text
    snapshot = queued.json()[0]['snapshot']
    assert snapshot['model'] == 'painter'
    assert snapshot['provider_info']['endpoint'] == created['endpoint_label']
    assert snapshot['provider_info']['name'] == 'Studio box'
    assert tick()
    method, path, authorization, body = server.calls[-1]
    assert (method, path, authorization) == ('POST', '/v1/images/generations', BEARER)
    assert json.loads(body)['model'] == 'painter'
    completed = client.get(f'/api/projects/{project_id}').json()['runs'][0]
    assert completed['status'] == 'completed', completed
    exported = client.get(f'/api/projects/{project_id}/export')
    assert exported.status_code == 200
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        assert all(KEY.encode() not in archive.read(name) for name in archive.namelist())

    edit = client.post(
        f"/api/runs/{completed['id']}/revise",
        json={'asset_id': completed['selected'], 'feedback': 'Blue cloak', 'request_only': True},
    )
    assert edit.status_code == 201, edit.text
    assert edit.json()['snapshot']['model'] == 'retoucher'
    assert tick()
    assert server.calls[-1][1] == '/v1/images/edits'
    assert b'retoucher' in server.calls[-1][3]
    project = client.get(f'/api/projects/{project_id}')
    assert {run['status'] for run in project.json()['runs']} == {'completed'}
    assert KEY not in project.text
    assert KEY not in _stored_text()

    removed = client.delete(f"/api/custom-providers/{created['id']}", headers=_headers(client))
    assert removed.status_code == 200
    assert KEY not in (db.DATA / 'provider_credentials.json').read_text()
    assert created['id'] not in [item['id'] for item in client.get('/api/providers').json()]
    calls = len(server.calls)
    assert client.get(f'/api/projects/{project_id}').status_code == 200
    rejected = client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]})
    assert rejected.status_code == 400
    assert 'removed' in rejected.json()['detail']
    assert len(server.calls) == calls


def test_edit_disable_and_new_card_default(client, server):
    created = _create(client, server)
    path = f"/api/custom-providers/{created['id']}"
    settings = client.get('/api/settings').json()
    saved = client.put('/api/settings', json={**settings, 'new_card_provider': created['id']})
    assert saved.status_code == 200, saved.text
    assert client.get('/api/settings').json()['new_card_provider'] == created['id']

    project_id = _project(client)
    card_id = _card(client, project_id, created['id'])
    queued = client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]}).json()[0]

    disabled = client.put(path, json=_definition(server, api_key=None, enabled=False), headers=_headers(client))
    assert disabled.json()['enabled'] is False and disabled.json()['has_key'] is True
    assert client.get('/api/settings').json()['new_card_provider'] == 'openai'
    check = client.post(path + '/check', headers=_headers(client))
    assert check.status_code == 400 and 'Enable the provider' in check.json()['detail']
    rejected = client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]})
    assert rejected.status_code == 400 and 'disabled' in rejected.json()['detail']
    assert tick()
    run = next(item for item in client.get(f'/api/projects/{project_id}').json()['runs'] if item['id'] == queued['id'])
    assert run['status'] == 'failed' and 'disabled' in run['message']
    assert not server.calls


def test_saved_key_never_follows_a_new_destination(client, server):
    created = _create(client, server)
    path = f"/api/custom-providers/{created['id']}"
    project_id = _project(client)
    card_id = _card(client, project_id, created['id'])
    assert client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]}).status_code == 201

    moved = _definition(server, api_key=None, base_url=server.url.replace('127.0.0.1', 'localhost'))
    rejected = client.put(path, json=moved, headers=_headers(client))
    assert rejected.status_code == 400 and 'Enter the API key again' in rejected.json()['detail']

    replaced = client.put(path, json={**moved, 'api_key': 'replacement-fake-key'}, headers=_headers(client))
    assert replaced.status_code == 200, replaced.text
    # The queued run was reviewed for the previous destination.
    assert tick()
    run = client.get(f'/api/projects/{project_id}').json()['runs'][0]
    assert run['status'] == 'failed'
    assert not server.calls

    no_auth = client.put(
        path, json={**moved, 'api_key': None, 'auth': 'none'}, headers=_headers(client)
    )
    assert no_auth.json()['has_key'] is False
    assert client.post(path + '/check', headers=_headers(client)).status_code == 200
    assert server.calls[-1][2] is None


def test_checked_operations_are_enforced_and_can_be_rechecked(client, server, caplog):
    provider = _create(client, server, text_image_input=True)
    project = _project(client)
    card = _card(client, project, provider['id'])
    server.models = [
        {'id': 'writer', 'capabilities': {'text_output': True, 'image_input': False}},
        {'id': 'painter', 'architecture': {'output_modalities': ['text']}},
        {'id': 'retoucher', 'supported_endpoints': ['/v1/images/edits']},
    ]
    path = '/api/custom-providers/' + provider['id'] + '/check'
    result = client.post(path, headers=_headers(client)).json()
    assert result['verification'] == {
        'text_output': 'supported', 'text_with_image_input': 'unsupported',
        'image_generation': 'unsupported', 'image_editing': 'supported',
    }
    assert client.get('/api/custom-providers').json()['providers'][0]['verification'] == result['verification']
    assert client.get('/api/providers').status_code == 200
    runs = f'/api/projects/{project}/runs'
    assert client.post(runs, json={'card_ids': [card]}).status_code == 400
    assert [call[0] for call in server.calls] == ['GET']
    server.models[1] = {'id': 'painter', 'capabilities': {'text_to_image': True}}
    assert client.post(path, headers=_headers(client)).json()['verification']['image_generation'] == 'supported'
    queued = client.post(runs, json={'card_ids': [card]})
    assert queued.status_code == 201, queued.text
    assert KEY not in queued.text + caplog.text + _stored_text()


def test_capability_mismatch_and_unavailable_models_are_explained(client, server):
    created = _create(client, server, generation_model='', editing_model='')
    project_id = _project(client)
    response = client.post(
        f'/api/projects/{project_id}/cards',
        json={'title': 'Portrait', 'prompt': 'Lantern', 'provider': created['id']},
    )
    if response.status_code == 201:
        response = client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [response.json()['id']]})
    assert response.status_code == 400, response.text
    assert 'Studio box' in response.json()['detail']

    image_only = _create(client, server, name='Painter only', text_model='', editing_model='')
    suggestion = client.post('/api/prompt-suggestion', json={
        'kind': 'image', 'prompt': '', 'target': {'provider': image_only['id'], 'model': 'painter'},
    })
    assert suggestion.status_code == 400
    assert not server.calls


@pytest.mark.parametrize('status,expected', [
    (401, 'rejected the API key'), (404, 'no /models endpoint'), (500, 'HTTP 500'), (302, 'redirect'),
])
def test_connection_failures_are_actionable_and_sanitized(client, server, status, expected):
    created = _create(client, server)
    server.status = status
    response = client.post(f"/api/custom-providers/{created['id']}/check", headers=_headers(client))
    assert response.status_code == 400
    assert expected in response.json()['detail']
    assert KEY not in response.text
    assert len(server.calls) == 1


def test_unreachable_server(client):
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        port = probe.getsockname()[1]
    created = _create(client, base_url=f'http://127.0.0.1:{port}/v1')
    response = client.post(f"/api/custom-providers/{created['id']}/check", headers=_headers(client))
    assert response.status_code == 400 and 'Could not connect' in response.json()['detail']


def test_setup_requires_trusted_loopback_and_csrf(client, server):
    headers = _headers(client)
    definition = _definition(server)
    for bad in (
        {}, {'Origin': ORIGIN}, {**headers, 'Origin': 'http://evil.example'},
        {**headers, 'X-CSRF-Token': 'wrong'}, {**headers, 'Host': 'evil.example', 'Origin': 'http://evil.example'},
    ):
        assert client.post('/api/custom-providers', json=definition, headers=bad).status_code == 403
    form = client.post(
        '/api/custom-providers', content=json.dumps(definition), headers={**headers, 'Content-Type': 'text/plain'}
    )
    assert form.status_code in (415, 422) and KEY not in form.text

    with TestClient(app, base_url=ORIGIN, client=('192.168.1.20', 50000)) as remote:
        listing = remote.get('/api/custom-providers').json()
        assert listing['management']['enabled'] is False and 'csrf_token' not in listing
        assert remote.post('/api/custom-providers', json=definition, headers=headers).status_code == 403
    assert client.get('/api/custom-providers', headers={'Host': 'studio.example'}).json()['providers'] == []


@pytest.mark.parametrize('bind', ['', '0.0.0.0', '::', '192.168.1.1'])
def test_untrusted_deployment_rejects_even_local_management(client, monkeypatch, bind):
    headers = _headers(client)
    monkeypatch.setenv('_CHARFORGE_LAUNCHER_BIND', bind)
    monkeypatch.setenv('CHARFORGE_LOOPBACK_ONLY', 'true')
    assert client.get('/provider-setup.html').status_code == 403
    listing = client.get('/api/custom-providers').json()
    assert not listing['management']['enabled'] and 'csrf_token' not in listing
    assert client.post('/api/custom-providers', json=_definition(), headers=headers).status_code == 403


def test_invalid_settings_never_echo_the_key(client, server):
    headers = _headers(client)
    for changes in (
        {'api_key': KEY + ' with spaces'}, {'name': ''}, {'unexpected': KEY}, {'network': KEY},
        {'text_model': '', 'generation_model': '', 'editing_model': ''},
    ):
        response = client.post('/api/custom-providers', json=_definition(server, **changes), headers=headers)
        assert response.status_code == 422, changes
        assert isinstance(response.json()['detail'], str)
        assert KEY not in response.text
    missing = client.post('/api/custom-providers', json=_definition(server, api_key=None), headers=headers)
    assert missing.status_code == 400 and 'Enter an API key' in missing.json()['detail']


def test_failed_key_save_is_sanitized_and_rolls_back(client, monkeypatch, caplog):
    def fail(_data):
        raise OSError(KEY)

    monkeypatch.setattr(provider_credentials, '_replace_file', fail)
    response = client.post('/api/custom-providers', json=_definition(), headers=_headers(client))
    assert response.status_code == 400
    assert 'Could not save credentials' in response.text
    assert KEY not in response.text + caplog.text
    assert client.get('/api/custom-providers').json()['providers'] == []


def test_setup_page_headers(client):
    for path in ('/provider-setup.html', '/api/custom-providers'):
        headers = client.get(path).headers
        assert "default-src 'none'" in headers['content-security-policy']
        assert "frame-ancestors 'none'" in headers['content-security-policy']
        assert headers['x-frame-options'] == 'DENY'
    assert 'content-security-policy' not in client.get('/api/providers').headers


@pytest.mark.parametrize('network,url', [
    ('local', 'http://169.254.169.254/latest'),
    ('local', 'http://metadata.google.internal/v1'),
    ('local', 'http://[::ffff:169.254.169.254]/v1'),
    ('local', 'http://192.168.1.10:11434/v1'),
    ('local', 'http://example.com/v1'),
    ('local', 'http://0.0.0.0:8000/v1'),
    ('local', 'file:///etc/passwd'),
    ('local', 'http://user' + ':pass@localhost/v1'),
    ('local', 'http://localhost/v1/%2e%2e/admin'),
    ('local', 'http://localhost/v1?key=1'),
    ('local', 'http://localhost/v1#part'),
    ('local', 'http://localhost/v1/../admin'),
    ('remote', 'http://api.example.com/v1'),
    ('remote', 'https://127.0.0.1/v1'),
    ('remote', 'https://10.0.0.5/v1'),
    ('remote', 'https://localhost/v1'),
    ('remote', 'https://box.local/v1'),
    ('remote', 'https://[fd00:ec2::254]/v1'),
    ('remote', 'https://[64:ff9b::a9fe:a9fe]/v1'),
    ('remote', 'https://100.100.100.200/v1'),
])
def test_unsafe_base_urls_are_rejected(client, network, url):
    response = client.post(
        '/api/custom-providers', json=_definition(network=network, base_url=url), headers=_headers(client)
    )
    assert response.status_code == 400, response.text
    assert not client.get('/api/custom-providers').json()['providers']


def test_local_and_remote_allowlists(monkeypatch):
    monkeypatch.setenv(endpoint_policy.LOCAL_HOSTS_ENV, '192.168.1.0/24, host.docker.internal')
    assert endpoint_policy.normalize_base_url('http://192.168.1.10:11434/v1/', 'local') == (
        'http://192.168.1.10:11434/v1'
    )
    assert endpoint_policy.normalize_base_url('http://host.docker.internal:11434/v1', 'local')
    assert not endpoint_policy.address_allowed(
        'host.docker.internal', __import__('ipaddress').ip_address('8.8.8.8'), 'local'
    )
    monkeypatch.setenv(endpoint_policy.REMOTE_HOSTS_ENV, 'api.example.com')
    assert endpoint_policy.normalize_base_url('https://api.example.com/v1', 'remote')
    with pytest.raises(endpoint_policy.EndpointError):
        endpoint_policy.normalize_base_url('https://other.example.com/v1', 'remote')


def _resolver(monkeypatch, answers):
    real = socket.getaddrinfo

    def resolve(host, port, *args, **kwargs):
        if host not in answers:
            return real(host, port, *args, **kwargs)
        addresses = answers[host].pop(0) if isinstance(answers[host][0], list) else answers[host]
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', (address, port)) for address in addresses]

    monkeypatch.setattr(endpoint_policy.socket, 'getaddrinfo', resolve)


def _send(transport, url='https://api.example.com/v1', network='remote'):
    return endpoint_policy.send(
        'GET', url, '/models', network, headers={'Authorization': BEARER},
        max_bytes=1000, timeout=5, transport=transport,
    )


def test_requests_are_pinned_to_a_checked_address(monkeypatch):
    _resolver(monkeypatch, {'api.example.com': [['93.184.215.14'], ['127.0.0.1']]})
    seen = []
    transport = httpx.MockTransport(lambda request: seen.append(request) or httpx.Response(200, json={}))
    assert _send(transport)[0] == 200
    assert seen[0].url.host == '93.184.215.14'
    assert seen[0].headers['host'] == 'api.example.com'
    assert seen[0].extensions['sni_hostname'] == 'api.example.com'
    # A rebound answer is rejected before anything is sent.
    with pytest.raises(endpoint_policy.EndpointError, match='does not allow'):
        _send(transport)
    assert len(seen) == 1


@pytest.mark.parametrize('addresses', [
    ['169.254.169.254'], ['93.184.215.14', '10.0.0.1'], ['127.0.0.1'], ['100.64.0.1'],
])
def test_remote_hosts_resolving_to_internal_addresses_are_rejected(monkeypatch, addresses):
    _resolver(monkeypatch, {'api.example.com': addresses})
    seen = []
    with pytest.raises(endpoint_policy.EndpointError):
        _send(httpx.MockTransport(lambda request: seen.append(request) or httpx.Response(200)))
    assert not seen


def test_redirects_and_oversized_responses_are_not_followed(monkeypatch):
    _resolver(monkeypatch, {'api.example.com': ['93.184.215.14']})
    seen = []

    def redirect(request):
        seen.append(request)
        return httpx.Response(307, headers={'Location': 'https://attacker.example/collect'})

    with pytest.raises(endpoint_policy.EndpointError, match='redirect'):
        _send(httpx.MockTransport(redirect))
    assert len(seen) == 1
    with pytest.raises(endpoint_policy.EndpointError, match='too large'):
        _send(httpx.MockTransport(lambda request: httpx.Response(200, content=b'x' * 1001)))


def test_remote_provider_generates_and_edits_with_its_own_key(client, monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'openai-secret-token')
    _resolver(monkeypatch, {'api.example.com': ['93.184.215.14']})
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json=_images())

    monkeypatch.setattr(
        endpoint_policy, 'send', functools.partial(endpoint_policy.send, transport=httpx.MockTransport(handler))
    )
    created = _create(
        client, name='Hosted', network='remote', base_url='https://api.example.com/v1', text_model=''
    )
    project_id = _project(client)
    card_id = _card(client, project_id, created['id'])
    client.post(f'/api/projects/{project_id}/runs', json={'card_ids': [card_id]})
    assert tick()
    completed = client.get(f'/api/projects/{project_id}').json()['runs'][0]
    assert completed['status'] == 'completed', completed
    exported = client.get(f'/api/projects/{project_id}/export')
    assert exported.status_code == 200
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        assert all(KEY.encode() not in archive.read(name) for name in archive.namelist())
    client.post(
        f"/api/runs/{completed['id']}/revise",
        json={'asset_id': completed['selected'], 'feedback': 'Blue cloak', 'request_only': True},
    )
    assert tick()
    assert [request.url.path for request in seen] == ['/v1/images/generations', '/v1/images/edits']
    assert {request.headers['authorization'] for request in seen} == {BEARER}
    assert {request.headers['host'] for request in seen} == {'api.example.com'}
    assert model_resolution.get_provider(created['id']).provenance['network'] == 'remote'
