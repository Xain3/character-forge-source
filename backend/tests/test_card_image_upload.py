import asyncio
import io
from threading import Event

from httpx import ASGITransport, AsyncClient
from PIL import Image
import pytest

from app.services import cards
from test_linked_card_actions import family
from test_project_lifecycle import new_project
from test_project_lifecycle import studio as studio


def image(color):
    data = io.BytesIO()
    Image.new('RGB', (12, 12), color).save(data, format='PNG')
    return data.getvalue()


def upload(client, project_id, card_id, content):
    return client.post(f'/api/projects/{project_id}/cards/{card_id}/image',
                       files={'file': ('portrait.png', content, 'image/png')})


def test_upload_preserves_versions_and_supplies_edit_reference(studio):
    client, _, assets = studio
    project_id = new_project(client)
    project_path = f'/api/projects/{project_id}'
    card_id = client.post(project_path + '/cards', json={'title': 'Portrait'}).json()['id']
    first = upload(client, project_id, card_id, image('red'))
    assert first.status_code == 201, first.text
    original = client.get(project_path).json()
    old_id = first.json()['asset_id']
    old_file = (assets / (old_id + '.png')).read_bytes()

    second = upload(client, project_id, card_id, image('blue'))
    assert second.status_code == 201, second.text
    current = client.get(project_path).json()
    new_id = second.json()['asset_id']
    assert current['cards'][0]['main_image_id'] == new_id
    assert current['assets'][0] == original['assets'][0]
    assert (assets / (old_id + '.png')).read_bytes() == old_file
    assert current['runs'][0] == original['runs'][0]
    new_version = current['runs'][1]
    assert new_version['series_id'] == original['runs'][0]['series_id']
    assert new_version['status'] == 'completed' and new_version['origin'] == 'upload'
    assert new_version['outputs'] == [new_id]

    failed = upload(client, project_id, card_id, b'invalid')
    assert failed.status_code == 400
    unchanged = client.get(project_path).json()
    for key in ('assets', 'runs', 'cards'):
        assert unchanged[key] == current[key]
    assert {file.name for file in assets.iterdir()} == {old_id + '.png', new_id + '.png'}

    main_path = f'{project_path}/cards/{card_id}/main-image'
    assert client.post(main_path, json={'asset_id': old_id}).status_code == 200
    assert client.get(project_path).json()['cards'][0]['main_image_id'] == old_id
    assert client.post(main_path, json={'asset_id': new_id}).status_code == 200

    edited = client.post(f"/api/runs/{new_version['id']}/revise",
                         json={'asset_id': new_id, 'feedback': 'Change cloak', 'request_only': True})
    assert edited.status_code < 300, edited.text
    revision = edited.json()
    assert revision['source_asset_id'] == new_id
    assert revision['snapshot']['references'] == [{'id': new_id, 'role': 'source', 'path': new_id + '.png'}]
    assert revision['snapshot']['prompt'] == 'Change cloak'
    assert 'origin' not in revision


def test_upload_stays_with_projected_card(studio):
    client, session, _ = studio
    root, child, grandchild, source = family(client, session)
    card = client.get(f'/api/projects/{child}').json()['cards'][1]
    rejected = upload(client, root, card['id'], image('green'))
    assert rejected.status_code == 404
    uploaded = upload(client, child, card['id'], image('green'))
    assert uploaded.status_code == 201, uploaded.text
    current = client.get(f'/api/projects/{child}').json()
    assert current['cards'][1]['main_image_id'] == uploaded.json()['asset_id']
    for project_id in (root, grandchild):
        other = client.get(f'/api/projects/{project_id}').json()
        assert 'main_image_id' not in other['cards'][1]
        assert not other['runs']
    assert client.get(f'/api/projects/{root}').json()['cards'][1]['id'] == source['id']


def test_uploaded_runs_allow_startup_cleanup_and_gallery_deletion(studio):
    from app.db import Record
    from app.services.projects import cleanup_incomplete_project_copies

    client, session, assets = studio
    project_id = new_project(client)
    card_id = client.post(f'/api/projects/{project_id}/cards', json={'title': 'Portrait'}).json()['id']
    uploaded = upload(client, project_id, card_id, image('red')).json()['asset_id']
    detail = client.get(f'/api/projects/{project_id}').json()
    run_id = detail['runs'][0]['id']
    with session.begin() as s:
        run = s.get(Record, run_id)
        run.body = {**run.body, 'snapshot': None}
    cleanup_incomplete_project_copies(assets.parent, session)
    response = client.delete(f'/api/assets/{uploaded}')
    assert response.status_code == 200, response.text


def test_card_upload_leaves_api_responsive_during_image_processing(studio, monkeypatch):
    client, _, _ = studio
    project_id = new_project(client)
    card_path = f'/api/projects/{project_id}/cards'
    card_id = client.post(card_path, json={'title': 'Portrait'}).json()['id']
    started, release = Event(), Event()
    normalize = cards.normalize_uploaded_image

    def pause_normalization(data):
        started.set()
        if not release.wait(timeout=5):
            raise RuntimeError('Image processing was not released.')
        return normalize(data)

    monkeypatch.setattr(cards, 'normalize_uploaded_image', pause_normalization)

    async def check_responsiveness():
        async with AsyncClient(transport=ASGITransport(app=client.app), base_url='http://testserver') as api:
            pending = asyncio.create_task(api.post(
                f'{card_path}/{card_id}/image',
                files={'file': ('portrait.png', image('red'), 'image/png')},
            ))
            try:
                assert await asyncio.to_thread(started.wait, 5)
                health = await asyncio.wait_for(api.get('/api/health'), timeout=2)
                assert health.status_code == 200
                assert not pending.done(), 'The health check must complete while image processing is paused.'
            finally:
                release.set()
                response = await pending
            assert response.status_code == 201, response.text

    asyncio.run(check_responsiveness())


def test_upload_records_pending_generations_for_later_status_updates(studio):
    from app.db import Record

    client, session, _ = studio
    project_id = new_project(client)
    project_path = f'/api/projects/{project_id}'
    card_id = client.post(project_path + '/cards', json={'title': 'Portrait'}).json()['id']
    generate_path = f'{project_path}/cards/{card_id}/generate'
    old_run, = client.post(generate_path).json()
    with session.begin() as s:
        old = s.get(Record, old_run['id'])
        old.body = {**old.body, 'status': 'failed'}
    active_run, = client.post(generate_path).json()

    response = upload(client, project_id, card_id, image('red'))
    assert response.status_code == 201, response.text
    with session.begin() as s:
        active = s.get(Record, active_run['id'])
        active.body = {**active.body, 'status': 'failed', 'message': 'Provider failed'}
    detail = client.get(project_path).json()
    uploaded_run = next(run for run in detail['runs'] if run.get('origin') == 'upload')
    assert uploaded_run['active_run_ids_at_upload'] == [active_run['id']]
    assert detail['cards'][0]['main_image_id'] == response.json()['asset_id']


@pytest.mark.parametrize('status', ['failed', 'interrupted'])
def test_upload_preserves_latest_unsuccessful_generation_across_uploads(studio, status):
    from app.db import Record

    client, session, _ = studio
    project_id = new_project(client)
    project_path = f'/api/projects/{project_id}'
    card_id = client.post(project_path + '/cards', json={'title': 'Portrait'}).json()['id']
    run, = client.post(f'{project_path}/cards/{card_id}/generate').json()
    with session.begin() as s:
        row = s.get(Record, run['id'])
        row.body = {**row.body, 'status': status, 'message': 'Generation stopped'}

    for color in ('red', 'blue'):
        assert upload(client, project_id, card_id, image(color)).status_code == 201
        latest = client.get(project_path).json()['runs'][-1]
        assert run['id'] in latest['active_run_ids_at_upload']
