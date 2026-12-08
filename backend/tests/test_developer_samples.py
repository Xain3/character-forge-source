import os
import tempfile
os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='forge-developer-samples-')
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.db import Base, engine, Session, Record, DATA
from app.services.developer_samples import developer_sample_definitions, developer_sample_ids

@pytest.fixture
def client():
    Base.metadata.drop_all(engine)
    with engine.begin() as conn:
        conn.exec_driver_sql('DROP TABLE IF EXISTS alembic_version')
    with TestClient(app) as c:
        c.app.state.developer_mode = True
        yield c

def toggle(client, action):
    status = client.get('/api/developer/sample-characters').json()
    return client.post('/api/developer/sample-characters/toggle', json={'action': action, 'expected_version': status['version']})

def test_developer_samples_toggle_seeds_and_hard_removes_only_the_seeded_projects(client):
    samples = developer_sample_definitions()
    ids = developer_sample_ids(samples)
    with Session.begin() as session:
        user_project = Record(kind='project', body={'name': 'My character', 'instructions': ''})
        session.add(user_project)
    status = client.get('/api/developer/sample-characters')
    assert status.status_code == 200
    assert status.json() == {'seeded': False, 'count': 0, 'total': 10, 'project_ids': [], 'version': status.json()['version']}

    seeded = toggle(client, 'seed')
    assert seeded.status_code == 200
    assert {k: seeded.json()[k] for k in ('seeded', 'count', 'changed', 'total')} == {'seeded': True, 'count': 10, 'changed': 10, 'total': 10}
    assert set(seeded.json()['project_ids']) == set(ids)
    projects = client.get('/api/projects').json()
    assert len(projects) == 11
    assert {project['id'] for project in projects if project['id'] in ids} == set(ids)
    with Session() as session:
        cards = session.query(Record).filter_by(kind='card').all()
        assert len(cards) == 30

    removed = toggle(client, 'remove')
    assert removed.status_code == 200
    assert {k: removed.json()[k] for k in ('seeded', 'count', 'changed', 'total')} == {'seeded': False, 'count': 0, 'changed': 10, 'total': 10}
    assert [project['name'] for project in client.get('/api/projects').json()] == ['My character']
    with Session() as session:
        assert session.query(Record).filter_by(kind='card').count() == 0

def test_developer_samples_hard_remove_project_assets_and_run_previews(client):
    assert toggle(client, 'seed').status_code == 200
    project_id = developer_sample_ids(developer_sample_definitions())[0]
    asset_path = 'seeded-image.png'
    preview_path = 'seeded-preview.png'
    (DATA / 'assets' / asset_path).write_bytes(b'asset')
    (DATA / 'assets' / preview_path).write_bytes(b'preview')
    with Session.begin() as session:
        session.add(Record(kind='asset', project_id=project_id, body={'path': asset_path, 'role': 'output'}))
        session.add(Record(kind='run', project_id=project_id, body={'status': 'completed', 'preview': preview_path}))

    response = toggle(client, 'remove')
    assert response.status_code == 200
    assert not (DATA / 'assets' / asset_path).exists()
    assert not (DATA / 'assets' / preview_path).exists()
    with Session() as session:
        assert session.query(Record).filter_by(project_id=project_id).count() == 0

def test_developer_samples_cannot_be_removed_while_a_run_is_active(client):
    assert toggle(client, 'seed').status_code == 200
    project_id = developer_sample_ids(developer_sample_definitions())[0]
    with Session.begin() as session:
        session.add(Record(kind='run', project_id=project_id, body={'status': 'queued'}))

    response = toggle(client, 'remove')
    assert response.status_code == 409
    assert response.json()['detail'] == 'Cancel or finish active runs before removing developer sample characters.'
    assert client.get('/api/developer/sample-characters').json()['count'] == 10

def test_developer_samples_routes_require_developer_mode(client):
    client.app.state.developer_mode = False

    assert client.get('/api/developer/sample-characters').status_code == 403
    assert client.post('/api/developer/sample-characters/toggle', json={'action':'seed', 'expected_version':''}).status_code == 403


def test_stale_seed_and_remove_requests_do_not_reverse_the_intended_action(client):
    empty = client.get('/api/developer/sample-characters').json()
    assert toggle(client, 'seed').status_code == 200
    seeded = client.get('/api/developer/sample-characters').json()
    response = client.post('/api/developer/sample-characters/toggle', json={'action':'seed', 'expected_version':empty['version']})
    assert response.status_code == 409
    assert client.get('/api/developer/sample-characters').json()['count'] == 10
    assert toggle(client, 'remove').status_code == 200
    assert toggle(client, 'seed').status_code == 200
    response = client.post('/api/developer/sample-characters/toggle', json={'action':'remove', 'expected_version':seeded['version']})
    assert response.status_code == 409
    assert client.get('/api/developer/sample-characters').json()['count'] == 10


def test_removing_samples_clears_folder_memberships_before_reseed(client):
    assert toggle(client, 'seed').status_code == 200
    sample = developer_sample_ids(developer_sample_definitions())[0]
    other = client.post('/api/projects', json={'name': 'Other'}).json()['id']
    folder = client.post('/api/folders/characters', json={'name': 'Favorites'}).json()['id']
    for item in (sample, other):
        assert client.put(f'/api/folders/characters/items/{item}', json={'folder_ids': [folder]}).status_code == 200
    assert toggle(client, 'remove').status_code == 200
    assert toggle(client, 'seed').status_code == 200
    assert client.get('/api/folders/characters').json()[0]['item_ids'] == [other]
