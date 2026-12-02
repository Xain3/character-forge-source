import asyncio
import io
import json
import os
import tempfile
from concurrent.futures import ThreadPoolExecutor
from threading import Event

os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='forge-test-')

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app import main, providers, service, worker
from app.db import Base, Record, records


@pytest.fixture
def studio(tmp_path, monkeypatch):
    assets = tmp_path / 'assets'
    assets.mkdir()
    engine = create_engine(f'sqlite:///{tmp_path}/studio.db', connect_args={'check_same_thread': False, 'timeout': 10})
    @event.listens_for(engine, 'connect')
    def configure(conn, _):
        conn.execute('PRAGMA journal_mode=WAL')
    Base.metadata.create_all(engine)
    session = sessionmaker(engine, expire_on_commit=False)
    for module in (main, service, worker):
        monkeypatch.setattr(module, 'Session', session)
    monkeypatch.setattr(main, 'DATA', tmp_path)
    monkeypatch.setattr(worker, 'DATA', tmp_path)
    with TestClient(main.app, raise_server_exceptions=False) as client:
        yield client, session, assets
    engine.dispose()


def new_project(client):
    return client.post('/api/projects', json={'name': 'Original', 'instructions': 'Keep markings'}).json()['id']


def test_folder_scopes_names_memberships_and_safe_deletion(studio):
    client, session, _ = studio
    first = new_project(client)
    second = new_project(client)
    library = client.post('/api/folders/characters', json={'name': '  Campaign  '})
    assert library.status_code == 201
    library_id = library.json()['id']
    assert library.json()['name'] == 'Campaign'
    assert client.post('/api/folders/characters', json={'name': 'campaign'}).status_code == 400
    assert client.post('/api/folders/characters', json={'name': '  '}).status_code == 422
    other = client.post('/api/folders/characters', json={'name': 'Other'}).json()['id']
    assert client.patch(f'/api/folders/characters/{other}', json={'name': 'CAMPAIGN'}).status_code == 400
    gallery = client.post(f'/api/folders/{first}', json={'name': 'Campaign'}).json()['id']
    second_gallery = client.post(f'/api/folders/{second}', json={'name': 'campaign'}).json()['id']
    assert client.put(f'/api/folders/characters/items/{first}', json={'folder_ids': [library_id, other]}).status_code == 200
    folders = client.get('/api/folders/characters').json()
    assert all(first in folder['item_ids'] for folder in folders)
    assert client.put(f'/api/folders/characters/items/{first}', json={'folder_ids': [gallery]}).status_code == 400
    assert client.get('/api/folders/characters').json() == folders
    assert client.patch(f'/api/folders/characters/{other}', json={'name': ' Second '}).json()['name'] == 'Second'
    with session.begin() as s:
        s.add(Record(id='gallery-image', kind='asset', project_id=first, body={'role': 'source', 'name': 'image', 'path': 'image.png'}))
    assert client.put(f'/api/folders/{first}/items/gallery-image', json={'folder_ids': [gallery]}).status_code == 200
    assert client.put(f'/api/folders/{first}/items/gallery-image', json={'folder_ids': [second_gallery]}).status_code == 400
    assert client.put(f'/api/folders/{second}/items/gallery-image', json={'folder_ids': [second_gallery]}).status_code == 400
    assert client.get(f'/api/folders/{first}').json()[0]['item_ids'] == ['gallery-image']
    assert client.get(f'/api/folders/{second}').json()[0]['item_ids'] == []
    duplicate = client.post(f'/api/projects/{first}/duplicate', json={'name': 'Copy', 'include_references': False}).json()['id']
    assert all(duplicate not in folder['item_ids'] for folder in client.get('/api/folders/characters').json())
    assert client.delete(f'/api/folders/characters/{library_id}').status_code == 200
    assert client.get('/api/folders/characters').json()[0]['item_ids'] == [first]
    assert client.delete(f'/api/projects/{first}').status_code == 200
    assert client.put(f'/api/folders/characters/items/{first}', json={'folder_ids': []}).status_code == 404
    assert client.post(f'/api/projects/{first}/restore').status_code == 200
    assert client.get('/api/folders/characters').json()[0]['item_ids'] == [first]
    assert client.put(f'/api/folders/characters/items/{first}', json={'folder_ids': []}).status_code == 200
    assert client.get('/api/folders/characters').json()[0]['item_ids'] == []
    assert client.get(f'/api/projects/{first}').status_code == 200
    assert client.delete(f'/api/folders/{second}/{gallery}').status_code == 404
    assert client.delete(f'/api/folders/{first}/{gallery}').status_code == 200
    with session() as s:
        assert s.get(Record, 'gallery-image').body['role'] == 'source'


def test_folder_deletion_review_blocks_stale_and_active_character_batches(studio):
    client, session, _ = studio
    first, second = new_project(client), new_project(client)
    folder = client.post('/api/folders/characters', json={'name': 'Adventure'}).json()['id']
    other = client.post('/api/folders/characters', json={'name': 'Other'}).json()['id']
    client.put(f'/api/folders/characters/items/{first}', json={'folder_ids': [folder, other]})
    client.put(f'/api/folders/characters/items/{second}', json={'folder_ids': [folder]})
    review = {'expected_members': [first, second], 'expected_shared': [first],
              'delete_item_ids': [first, second], 'retain_item_ids': []}
    with session.begin() as s:
        s.add(Record(id='active-run', kind='run', project_id=second, body={'status': 'running'}))
    response = client.post(f'/api/folders/characters/{folder}/delete', json=review)
    assert response.status_code == 409
    assert client.get('/api/folders/characters').json()[0]['item_ids'] == [first, second]
    assert len(client.get('/api/projects').json()) == 2
    with session.begin() as s:
        s.get(Record, 'active-run').body = {'status': 'completed'}
    stale = {**review, 'expected_shared': []}
    assert client.post(f'/api/folders/characters/{folder}/delete', json=stale).status_code == 409
    incomplete = {**review, 'delete_item_ids': [second]}
    assert client.post(f'/api/folders/characters/{folder}/delete', json=incomplete).status_code == 409
    review['delete_item_ids'], review['retain_item_ids'] = [second], [first]
    assert client.post(f'/api/folders/characters/{folder}/delete', json=review).status_code == 200
    assert client.get('/api/folders/characters').json()[0]['item_ids'] == [first]
    assert [row['id'] for row in client.get('/api/projects/trash').json()] == [second]
    assert client.get(f'/api/projects/{first}').status_code == 200


def test_folder_deletion_preserves_protected_images_and_saved_history(studio):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'Images'}).json()['id']
    for asset_id, role in [('output-image', 'output'), ('source-image', 'source'), ('finished-image', 'finished')]:
        (assets / f'{asset_id}.png').write_bytes(b'image')
        with session.begin() as s:
            s.add(Record(id=asset_id, kind='asset', project_id=project, body={'role': role, 'path': f'{asset_id}.png', 'name': asset_id}))
        assert client.put(f'/api/folders/{project}/items/{asset_id}', json={'folder_ids': [folder]}).status_code == 200
    with session.begin() as s:
        s.add(Record(id='saved-run', kind='run', project_id=project, body={'status': 'completed', 'outputs': ['output-image'], 'selected': 'output-image', 'preview': 'preview.png', 'snapshot': {'references': [{'id': 'source-image', 'path': 'source-image.png'}]}}))
    members = ['output-image', 'source-image', 'finished-image']
    review = {'expected_members': members, 'expected_shared': [], 'delete_item_ids': members, 'retain_item_ids': []}
    response = client.post(f'/api/folders/{project}/{folder}/delete', json=review)
    assert response.status_code == 400
    assert 'saved generation' in response.json()['detail']
    assert set(client.get(f'/api/folders/{project}').json()[0]['item_ids']) == set(members)
    with session() as s:
        assert all(s.get(Record, asset_id).body['role'] != 'deleted' for asset_id in members)
        assert s.get(Record, 'saved-run').body['outputs'] == ['output-image']
    assert all((assets / f'{asset_id}.png').exists() for asset_id in members)
    review['delete_item_ids'], review['retain_item_ids'] = ['output-image', 'finished-image'], ['source-image']
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 200
    with session() as s:
        assert s.get(Record, 'saved-run').body['outputs'] == []
        assert s.get(Record, 'saved-run').body['selected'] is None
        assert s.get(Record, 'saved-run').body['snapshot']['references'][0]['id'] == 'source-image'
        assert s.get(Record, 'source-image').body['role'] == 'source'
        assert s.get(Record, 'finished-image').body['role'] == 'deleted'
    assert (assets / 'source-image.png').exists()
    assert not (assets / 'output-image.png').exists()
    assert not (assets / 'finished-image.png').exists()


def test_folder_deletion_rechecks_shared_membership_and_pending_work(studio):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'Images'}).json()['id']
    other = client.post(f'/api/folders/{project}', json={'name': 'Other'}).json()['id']
    (assets / 'image.png').write_bytes(b'image')
    with session.begin() as s:
        s.add(Record(id='image', kind='asset', project_id=project, body={'role': 'output', 'path': 'image.png', 'name': 'image'}))
        s.add(Record(id='parent', kind='run', project_id=project, body={'status': 'completed', 'outputs': ['image'], 'selected': 'image'}))
        s.add(Record(id='child', kind='run', project_id=project, body={'status': 'waiting', 'parent_run_id': 'parent'}))
    client.put(f'/api/folders/{project}/items/image', json={'folder_ids': [folder]})
    review = {'expected_members': ['image'], 'expected_shared': [], 'delete_item_ids': ['image'], 'retain_item_ids': []}
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 400
    assert (assets / 'image.png').exists()
    client.put(f'/api/folders/{project}/items/image', json={'folder_ids': [folder, other]})
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 409
    with session.begin() as s:
        s.get(Record, 'child').body = {'status': 'completed', 'parent_run_id': 'parent'}
        s.get(Record, 'image').body = {'role': 'archived', 'path': 'image.png', 'name': 'image'}
    review['expected_shared'] = ['image']
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 409
    review['delete_item_ids'], review['retain_item_ids'] = [], ['image']
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 200
    assert client.get(f'/api/folders/{project}').json()[0]['item_ids'] == ['image']
    assert (assets / 'image.png').exists()


def test_folder_deletion_database_failure_keeps_files_and_records(studio, monkeypatch):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'Images'}).json()['id']
    (assets / 'image.png').write_bytes(b'image')
    with session.begin() as s:
        s.add(Record(id='image', kind='asset', project_id=project, body={'role': 'source', 'path': 'image.png', 'name': 'image'}))
    client.put(f'/api/folders/{project}/items/image', json={'folder_ids': [folder]})
    def fail_edit(*args):
        raise RuntimeError('database update failed')
    monkeypatch.setattr(main, 'mark_project_edited', fail_edit)
    review = {'expected_members': ['image'], 'expected_shared': [], 'delete_item_ids': ['image'], 'retain_item_ids': []}
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 500
    assert (assets / 'image.png').read_bytes() == b'image'
    assert client.get(f'/api/folders/{project}').json()[0]['item_ids'] == ['image']
    with session() as s:
        assert s.get(Record, 'image').body['role'] == 'source'


def test_folder_deletion_retries_failed_file_cleanup(studio, monkeypatch):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'Images'}).json()['id']
    path = assets / 'image.png'
    path.write_bytes(b'image')
    with session.begin() as s:
        s.add(Record(id='image', kind='asset', project_id=project, body={'role': 'source', 'path': 'image.png', 'name': 'image'}))
    client.put(f'/api/folders/{project}/items/image', json={'folder_ids': [folder]})
    review = {'expected_members': ['image'], 'expected_shared': [], 'delete_item_ids': ['image'], 'retain_item_ids': []}
    unlink = type(path).unlink
    def fail_unlink(target, *args, **kwargs):
        if target == path: raise OSError('file is busy')
        return unlink(target, *args, **kwargs)
    with monkeypatch.context() as patch:
        patch.setattr(type(path), 'unlink', fail_unlink)
        assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 200
    with session() as s:
        assert s.get(Record, 'image').body['folder_cleanup_pending'] is True
    assert path.exists()
    main.cleanup_deleted_folder_assets()
    assert not path.exists()
    with session() as s:
        assert 'folder_cleanup_pending' not in s.get(Record, 'image').body


def new_card(client, project, **kwargs):
    return client.post(f'/api/projects/{project}/cards', json={'title': 'Pose', **kwargs}).json()['id']


def test_open_history_is_explicit_shared_and_not_copied(studio):
    client, _, _ = studio
    project = new_project(client)
    original = client.get(f'/api/projects/{project}').json()
    assert 'last_opened_at' not in original
    client.patch(f'/api/projects/{project}/name', json={'name': 'Renamed'})
    edited = client.get(f'/api/projects/{project}').json()
    assert 'last_opened_at' not in edited

    opened = client.post(f'/api/projects/{project}/open').json()
    assert opened['last_opened_at']
    assert opened['last_edited_at'] == edited['last_edited_at']
    assert client.get('/api/projects').json()[0]['last_opened_at'] == opened['last_opened_at']
    assert client.get(f'/api/projects/{project}').json()['last_opened_at'] == opened['last_opened_at']
    copy = client.post(f'/api/projects/{project}/duplicate', json={'name': 'Copy', 'include_references': False}).json()
    assert 'last_opened_at' not in copy
    assert client.delete(f'/api/projects/{project}').status_code == 200
    assert client.post(f'/api/projects/{project}/open').status_code == 404
    restored = client.post(f'/api/projects/{project}/restore').json()
    assert restored['last_opened_at'] == opened['last_opened_at']
    assert client.post('/api/projects/missing/open').status_code == 404


def image():
    data = io.BytesIO()
    Image.new('RGBA', (8, 8), 'red').save(data, format='PNG')
    return data.getvalue()


def upload(client, project, role):
    response = client.post(f'/api/projects/{project}/assets', files={'file': ('image.png', image(), 'image/png')}, data={'role': role})
    assert response.status_code == 201
    return response.json()


def test_primitive_preset_history_and_archive_are_independent_of_existing_cards(studio):
    client, _, _ = studio
    builtins = client.get('/api/primitive-presets').json()
    builtin = next(item for item in builtins if item['id'] == 'builtin:Pose')
    created = client.post('/api/primitive-presets', json=builtin['preset'])
    assert created.status_code == 201
    preset = created.json()
    assert preset['revision'] == 1 and not preset['builtin']
    project = new_project(client)
    card = new_card(client, project, prompt='User-authored prompt')
    update = {**preset['preset'], 'prompt': 'Updated prompt', 'base_revision': 1}
    response = client.put('/api/primitive-presets/' + preset['id'], json=update)
    assert response.status_code == 200 and response.json()['revision'] == 2
    assert response.json()['revisions'][0]['preset'] == builtin['preset']
    assert client.put('/api/primitive-presets/' + preset['id'], json=update).status_code == 409
    assert client.put('/api/primitive-presets/builtin:Pose', json=update).status_code == 403
    url = '/api/primitive-presets/' + preset['id']
    assert client.post(url + '/archive', json={'base_version': preset['edit_version']}).status_code == 409
    assert client.post(url + '/archive').json()['archived']
    assert preset['id'] not in [item['id'] for item in client.get('/api/primitive-presets').json()]
    assert preset['id'] in [item['id'] for item in client.get('/api/primitive-presets?include_archived=true').json()]
    assert client.put(url, json={**update, 'base_revision': 2}).status_code == 409
    assert not client.post(url + '/restore').json()['archived']
    assert next(item for item in client.get('/api/projects/' + project).json()['cards'] if item['id'] == card)['prompt'] == 'User-authored prompt'


def test_primitive_preset_requires_nonblank_title_and_prompt(studio):
    client, _, _ = studio
    for data in ({'title': ' ', 'prompt': 'Prompt'}, {'title': 'Title', 'prompt': '  '}, {'title': 'Title'}):
        assert client.post('/api/primitive-presets', json=data).status_code == 422


def test_preset_workflow_uses_comfyui_and_rejects_conflicting_provider(studio):
    client, _, _ = studio
    body = {'title': 'Workflow', 'prompt': 'Prompt', 'workflow_id': 'not-yet-imported'}
    response = client.post('/api/primitive-presets', json=body)
    assert response.status_code == 201 and response.json()['preset']['provider'] == 'comfyui'
    assert client.post('/api/primitive-presets', json={**body, 'provider': 'openai'}).status_code == 422


def test_preset_source_survives_card_and_saved_layout_copies(studio):
    client, _, _ = studio
    preset = client.post('/api/primitive-presets', json={'title': 'Custom', 'prompt': 'Starting text'}).json()
    source = {'preset_id': preset['id'], 'revision': 1}
    project = new_project(client)
    response = client.post(f'/api/projects/{project}/cards', json={'title': 'Edited', 'prompt': 'My prompt', 'preset_source': source})
    assert response.status_code == 201
    card = response.json()
    assert card['preset_source'] == source
    assert client.put('/api/cards/' + card['id'], json={'title': 'Edited again', 'prompt': 'My prompt'}).json()['preset_source'] == source
    assert client.put('/api/cards/' + card['id'], json={'title': 'Edited', 'preset_source': {'preset_id': 'builtin:Pose', 'revision': 1}}).status_code == 400
    saved = client.post('/api/saved-cards', json={'card_id': card['id'], 'include_connection': False}).json()
    assert saved['card']['preset_source'] == source
    changed_source = {'preset_id': 'builtin:Pose', 'revision': 1}
    assert client.put('/api/saved-cards/' + saved['id'], json={'card': {**saved['card'], 'preset_source': changed_source}, 'base_revision': 1, 'source_revision': 1}).status_code == 400
    template = client.post('/api/card-templates', json={'name': 'Layout', 'project_id': project}).json()
    detail = client.get('/api/card-templates/' + template['id']).json()
    assert detail['cards'][0]['preset_source'] == source
    changed_card = {**detail['cards'][0], 'preset_source': changed_source}
    assert client.put('/api/card-templates/' + template['id'], json={'name': 'Layout', 'cards': [changed_card], 'base_revision': 1}).status_code == 400
    assert client.post('/api/projects/' + project + '/card-templates/' + template['id']).json()[0]['preset_source'] == source
    assert client.post(f'/api/projects/{project}/cards', json={'title': 'Bad', 'preset_source': {'preset_id': preset['id'], 'revision': 99}}).status_code == 400
    client.post('/api/primitive-presets/' + preset['id'] + '/archive')
    assert client.post(f'/api/projects/{project}/cards', json={'title': 'Bad', 'preset_source': source}).status_code == 400


def test_preset_update_reviews_conflicts_and_preserves_independent_copies(studio):
    client, _, _ = studio
    original = {'title': 'Original', 'prompt': 'Old prompt', 'parameters': {'quality': 'low', 'size': 'auto'}}
    preset = client.post('/api/primitive-presets', json=original).json()
    source = {'preset_id': preset['id'], 'revision': 1}
    project = new_project(client)
    card = client.post(f'/api/projects/{project}/cards', json={**original, 'prompt': 'My prompt', 'parameters': {'quality': 'high', 'size': 'auto', 'extra': 42}, 'preset_source': source}).json()
    saved = client.post('/api/saved-cards', json={'card_id': card['id'], 'include_connection': False}).json()
    template = client.post('/api/card-templates', json={'name': 'Layout', 'project_id': project}).json()
    url = '/api/primitive-presets/' + preset['id']
    second = {'title': 'Second', 'prompt': 'Middle', 'parameters': {'quality': 'medium', 'size': 'auto'}, 'base_revision': 1}
    assert client.put(url, json=second).status_code == 200
    latest = {'title': 'Latest', 'prompt': 'New prompt', 'parameters': {'quality': 'medium', 'new': 7}, 'base_revision': 2}
    assert client.put(url, json=latest).status_code == 200
    review_url = '/api/preset-updates/card/' + card['id']
    preview = client.get(review_url).json()
    changes = {item['key']: item for item in preview['changes']}
    assert preview['source_revision'] == 1 and preview['target_revision'] == 3
    assert changes['field:title']['default_apply']
    assert changes['field:prompt']['conflict'] and not changes['field:prompt']['default_apply']
    assert changes['parameter:quality']['conflict'] and not changes['parameter:quality']['default_apply']
    assert changes['parameter:new']['conflict'] and not changes['parameter:new']['default_apply']
    assert changes['parameter:size']['removed'] and not changes['parameter:size']['proposed_specified']
    request = {'base_version': preview['base_version'], 'preset_version': preview['preset_version'], 'target_revision': 3, 'selected': ['field:title', 'parameter:new']}
    assert client.post(review_url, json={**request, 'selected': ['parameter:size']}).status_code == 400
    updated = client.post(review_url, json=request)
    assert updated.status_code == 200
    data = updated.json()
    assert data['title'] == 'Latest' and data['prompt'] == 'My prompt'
    assert data['parameters'] == {'quality': 'high', 'size': 'auto', 'extra': 42, 'new': 7}
    assert data['preset_source']['revision'] == 3
    assert client.post(review_url, json=request).status_code == 409
    assert client.get('/api/saved-cards/' + saved['id']).json()['revision'] == 1
    assert client.get('/api/card-templates/' + template['id']).json()['revision'] == 1
    for kind, id, suffix in [('saved', saved['id'], ''), ('template', template['id'], '?card_id=' + card['id'])]:
        target = f'/api/preset-updates/{kind}/{id}' + suffix
        preview = client.get(target).json()
        assert client.post(target, json={'base_version': preview['base_version'], 'preset_version': preview['preset_version'], 'target_revision': 3, 'selected': ['field:prompt']}).status_code == 200
        assert client.post(target, json={'base_version': preview['base_version'], 'preset_version': preview['preset_version'], 'target_revision': 3, 'selected': []}).status_code == 409
    assert client.get('/api/saved-cards/' + saved['id']).json()['revision'] == 2
    assert client.get('/api/card-templates/' + template['id']).json()['revision'] == 2
    assert client.get('/api/projects/' + project).json()['cards'][0]['prompt'] == 'My prompt'


def test_preset_update_rejects_retained_workflow_with_openai(studio):
    client, _, _ = studio
    original = {'title': 'Workflow', 'prompt': 'Old', 'provider': 'comfyui', 'workflow_id': 'workflow'}
    preset = client.post('/api/primitive-presets', json=original).json()
    project = new_project(client)
    card = client.post(f'/api/projects/{project}/cards', json={**original, 'preset_source': {'preset_id': preset['id'], 'revision': 1}}).json()
    assert client.put('/api/primitive-presets/' + preset['id'], json={'title': 'Workflow', 'prompt': 'New', 'provider': 'openai', 'base_revision': 1}).status_code == 200
    target = '/api/preset-updates/card/' + card['id']
    review = client.get(target).json()
    request = {'base_version': review['base_version'], 'preset_version': review['preset_version'], 'target_revision': 2, 'selected': ['field:provider']}
    response = client.post(target, json=request)
    assert response.status_code == 400 and 'explicitly reset the workflow' in response.text
    unchanged = client.get('/api/projects/' + project).json()['cards'][0]
    assert unchanged['provider'] == 'comfyui' and unchanged['workflow_id'] == 'workflow' and unchanged['preset_source']['revision'] == 1
    assert client.post(target, json={**request, 'selected': ['field:prompt']}).status_code == 200


def test_verified_preset_revisions_flow_between_board_saved_cards_and_templates(studio):
    from app import saved_cards as library
    client, _, _ = studio
    preset = client.post('/api/primitive-presets', json={'title': 'Starter', 'prompt': 'Old'}).json()
    project = new_project(client)
    card = client.post(f'/api/projects/{project}/cards', json={'title': 'Starter', 'prompt': 'Old', 'preset_source': {'preset_id': preset['id'], 'revision': 1}}).json()
    saved = client.post('/api/saved-cards', json={'card_id': card['id'], 'include_connection': False}).json()
    other = client.post(f"/api/projects/{project}/saved-cards/{saved['id']}", json={}).json()
    template = client.post('/api/card-templates', json={'name': 'Layout', 'project_id': project}).json()
    assert client.put('/api/primitive-presets/' + preset['id'], json={'title': 'Starter', 'prompt': 'New', 'base_revision': 1}).status_code == 200
    target = '/api/preset-updates/card/' + card['id']
    review = client.get(target).json()
    assert client.post(target, json={'base_version': review['base_version'], 'preset_version': review['preset_version'], 'target_revision': 2, 'selected': ['field:prompt']}).status_code == 200
    board = next(item for item in client.get('/api/projects/' + project).json()['cards'] if item['id'] == card['id'])
    draft = {'card': library.content(board), 'card_id': card['id'], 'base_card_version': board['edit_version'], 'base_revision': 1, 'source_revision': 1}
    assert client.put('/api/saved-cards/' + saved['id'], json={**draft, 'base_card_version': 'stale'}).status_code == 409
    revised = client.put('/api/saved-cards/' + saved['id'], json=draft)
    assert revised.status_code == 200 and revised.json()['card']['preset_source']['revision'] == 2
    current = next(item for item in client.get('/api/projects/' + project).json()['cards'] if item['id'] == other['id'])
    updated = {**revised.json()['card'], 'base_version': current['edit_version'], 'saved_revision': 2}
    assert client.put('/api/cards/' + other['id'], json={**updated, 'base_version': 'stale'}).status_code == 409
    assert client.put('/api/cards/' + other['id'], json={**updated, 'saved_revision': 1}).status_code == 400
    assert client.put('/api/cards/' + other['id'], json=updated).json()['preset_source']['revision'] == 2
    detail = client.get('/api/card-templates/' + template['id']).json()
    cards = detail['cards']
    item = next(item for item in cards if item['id'] == card['id'])
    item.update(revised.json()['card'])
    item['saved_source']['revision'] = 2
    payload = {'name': 'Layout', 'cards': cards, 'base_revision': detail['revision']}
    forged = [{**entry, 'preset_source': {'preset_id': preset['id'], 'revision': 99}} if entry['id'] == card['id'] else entry for entry in cards]
    assert client.put('/api/card-templates/' + template['id'], json={**payload, 'cards': forged}).status_code == 400
    assert client.put('/api/card-templates/' + template['id'], json={**payload, 'base_revision': 99}).status_code == 409
    response = client.put('/api/card-templates/' + template['id'], json=payload)
    assert response.status_code == 200 and next(entry for entry in response.json()['cards'] if entry['id'] == card['id'])['preset_source']['revision'] == 2


def test_preset_update_rejects_stale_preview_and_keeps_archived_history_available(studio):
    client, _, _ = studio
    original = {'title': 'Original', 'prompt': 'Old'}
    preset = client.post('/api/primitive-presets', json=original).json()
    project = new_project(client)
    card = client.post(f'/api/projects/{project}/cards', json={**original, 'preset_source': {'preset_id': preset['id'], 'revision': 1}}).json()
    url = '/api/primitive-presets/' + preset['id']
    assert client.put(url, json={'title': 'Next', 'prompt': 'Next', 'base_revision': 1}).status_code == 200
    review_url = '/api/preset-updates/card/' + card['id']
    preview = client.get(review_url).json()
    assert client.put(url, json={'title': 'Latest', 'prompt': 'Latest', 'base_revision': 2}).status_code == 200
    old_request = {'base_version': preview['base_version'], 'preset_version': preview['preset_version'], 'target_revision': 2, 'selected': ['field:prompt']}
    assert client.post(review_url, json=old_request).status_code == 409
    assert client.get('/api/projects/' + project).json()['cards'][0]['prompt'] == 'Old'
    assert client.post(url + '/archive').status_code == 200
    preview = client.get(review_url).json()
    assert preview['target_revision'] == 3
    assert client.post(review_url, json={'base_version': preview['base_version'], 'preset_version': preview['preset_version'], 'target_revision': 3, 'selected': ['field:prompt']}).json()['prompt'] == 'Latest'


def test_preset_update_compares_parameter_types_without_coercion(studio):
    client, _, _ = studio
    preset = client.post('/api/primitive-presets', json={'title': 'Starter', 'prompt': 'Prompt', 'parameters': {'flag': 1}}).json()
    project = new_project(client)
    card = client.post(f'/api/projects/{project}/cards', json={'title': 'Starter', 'prompt': 'Prompt', 'parameters': {'flag': True}, 'preset_source': {'preset_id': preset['id'], 'revision': 1}}).json()
    client.put('/api/primitive-presets/' + preset['id'], json={'title': 'Starter', 'prompt': 'Prompt', 'parameters': {'flag': 2}, 'base_revision': 1})
    review = client.get('/api/preset-updates/card/' + card['id']).json()
    change = next(item for item in review['changes'] if item['key'] == 'parameter:flag')
    assert change['conflict'] and not change['default_apply']


def test_preset_updates_compare_tags_and_normalized_export_options(studio):
    client, _, _ = studio
    original = {'title': 'Starter', 'prompt': 'Prompt', 'tags': ['one'], 'export_options': {'format': 'png'}}
    preset = client.post('/api/primitive-presets', json=original).json()
    project = new_project(client)
    card = client.post(f'/api/projects/{project}/cards', json={**original, 'preset_source': {'preset_id': preset['id'], 'revision': 1}}).json()
    changed = {'title': 'Starter', 'prompt': 'Prompt', 'tags': ['two'], 'export_options': {'format': 'jpeg'}, 'base_revision': 1}
    assert client.put('/api/primitive-presets/' + preset['id'], json=changed).status_code == 200
    url = '/api/preset-updates/card/' + card['id']
    preview = client.get(url).json(); changes = {item['key']: item for item in preview['changes']}
    assert changes['field:tags']['default_apply'] and changes['field:export_options']['default_apply']
    updated = client.post(url, json={'base_version': preview['base_version'], 'preset_version': preview['preset_version'], 'target_revision': 2, 'selected': ['field:tags', 'field:export_options']}).json()
    assert updated['tags'] == ['two'] and updated['export_options']['format'] == 'jpeg' and updated['export_options']['quality'] == 90


def test_preset_update_requires_confirmation_for_skipped_compatibility_resets(studio):
    client, _, _ = studio
    preset = client.post('/api/primitive-presets', json={'title': 'Starter', 'prompt': 'Prompt', 'parameters': {'quality': 'low'}}).json()
    project = new_project(client)
    card = client.post(f'/api/projects/{project}/cards', json={'title': 'Starter', 'prompt': 'Prompt', 'parameters': {'quality': 'high'}, 'preset_source': {'preset_id': preset['id'], 'revision': 1}}).json()
    url = '/api/primitive-presets/' + preset['id']
    reset = {'setting': 'parameter:quality', 'reason': 'Old quality is incompatible', 'action': 'inherit'}
    assert client.put(url, json={'title': 'Starter', 'prompt': 'Prompt', 'parameters': {'quality': 'medium'}, 'base_revision': 1, 'reset_proposals': [reset]}).status_code == 200
    assert client.put(url, json={'title': 'Latest', 'prompt': 'Prompt', 'parameters': {'quality': 'medium'}, 'base_revision': 2}).status_code == 200
    target = '/api/preset-updates/card/' + card['id']
    preview = client.get(target).json()
    proposal = next(item for item in preview['changes'] if item.get('reset'))
    assert proposal['reset_revision'] == 2 and proposal['inherit'] and not proposal['default_apply']
    request = {'base_version': preview['base_version'], 'preset_version': preview['preset_version'], 'target_revision': 3, 'selected': [proposal['key']]}
    assert client.post(target, json=request).status_code == 400
    assert client.get('/api/projects/' + project).json()['cards'][0]['parameters']['quality'] == 'high'
    assert client.post(target, json={**request, 'selected': [proposal['key'], 'parameter:quality'], 'confirm_resets': True}).status_code == 400
    updated = client.post(target, json={**request, 'confirm_resets': True}).json()
    assert 'quality' not in updated['parameters'] and updated['preset_source']['revision'] == 3


def test_replacement_reset_is_normalized_and_its_preview_matches_result(studio):
    client, _, _ = studio
    preset = client.post('/api/primitive-presets', json={'title': 'Starter', 'prompt': 'Prompt'}).json()
    project = new_project(client)
    card = client.post(f'/api/projects/{project}/cards', json={'title': 'Starter', 'prompt': 'Prompt', 'preset_source': {'preset_id': preset['id'], 'revision': 1}}).json()
    url = '/api/primitive-presets/' + preset['id']
    reset = {'setting': 'field:export_options', 'reason': 'New format needed', 'action': 'replace', 'value': {'format': 'png'}}
    assert client.put(url, json={'title': 'Starter', 'prompt': 'Prompt', 'base_revision': 1, 'reset_proposals': [reset]}).status_code == 200
    target = '/api/preset-updates/card/' + card['id']
    preview = client.get(target).json()
    proposal = next(item for item in preview['changes'] if item.get('reset'))
    assert proposal['proposed']['format'] == 'png' and proposal['proposed']['quality'] == 90
    updated = client.post(target, json={'base_version': preview['base_version'], 'preset_version': preview['preset_version'], 'target_revision': 2, 'selected': [proposal['key']], 'confirm_resets': True}).json()
    assert updated['export_options'] == proposal['proposed']


def test_developer_builtin_catalog_is_guarded_versioned_and_updates_basic(studio, tmp_path, monkeypatch):
    from app import builtin_presets
    client, _, _ = studio
    path = tmp_path / 'builtin_presets.json'
    path.write_bytes(builtin_presets.PATH.read_bytes())
    monkeypatch.setattr(builtin_presets, 'PATH', path)
    monkeypatch.setattr(builtin_presets, 'LOCK', tmp_path / 'builtin.lock')
    monkeypatch.setattr(builtin_presets, 'available', lambda: True)
    before = path.read_bytes()
    url = '/api/primitive-presets/builtin:Pose'
    revision = {'title': 'New Pose', 'prompt': 'New prompt', 'base_revision': 1}
    assert client.put(url, json=revision).status_code == 403
    assert path.read_bytes() == before
    client.app.state.developer_mode = True
    builtin = next(item for item in client.get('/api/primitive-presets').json() if item['id'] == 'builtin:Pose')
    digest = builtin['catalog_hash']
    assert client.put(url, json={**revision, 'catalog_hash': digest, 'confirmed': False}).status_code == 400
    assert client.put(url, json={**revision, 'catalog_hash': 'stale', 'confirmed': True}).status_code == 409
    assert path.read_bytes() == before
    project = new_project(client)
    old = client.post(f'/api/projects/{project}/card-templates/basic').json()
    assert client.put(url, json={**revision, 'catalog_hash': digest, 'confirmed': True}).status_code == 200
    changed = next(item for item in client.get('/api/primitive-presets').json() if item['id'] == 'builtin:Pose')
    assert changed['revision'] == 2 and len(changed['revisions']) == 2
    assert client.get('/api/card-templates/basic').json()['cards'][0]['title'] == 'New Pose'
    assert client.get('/api/projects/' + project).json()['cards'][0]['title'] == old[0]['title']
    preview = client.get('/api/preset-updates/card/' + old[0]['id']).json()
    assert preview['target_revision'] == 2
    catalog_before = path.read_bytes()
    manually_edited = json.loads(catalog_before)
    manually_edited['presets'][0]['revisions'][-1]['preset']['prompt'] = 'Out-of-band edit'
    manually_edited['presets'][0]['revisions'][-1]['reset_proposals'] = [{'setting': 'field:export_options', 'reason': 'Compatibility', 'action': 'replace', 'value': {'format': 'png'}}]
    path.write_text(json.dumps(manually_edited), encoding='utf-8')
    stale = {'base_version': preview['base_version'], 'preset_version': preview['preset_version'], 'target_revision': 2, 'selected': ['field:prompt']}
    assert client.post('/api/preset-updates/card/' + old[0]['id'], json=stale).status_code == 409
    reread = client.get('/api/preset-updates/card/' + old[0]['id']).json()
    assert next(item for item in reread['changes'] if item.get('reset'))['proposed']['quality'] == 90
    path.write_bytes(catalog_before)
    assert client.post(url + '/archive', json={'catalog_hash': changed['catalog_hash'], 'confirmed': True}).status_code == 200
    assert len(client.get('/api/card-templates/basic').json()['cards']) == len(builtin_presets.items(True)) - 1
    archived = next(item for item in client.get('/api/primitive-presets?include_archived=true').json() if item['id'] == 'builtin:Pose')
    assert client.post(url + '/restore', json={'catalog_hash': archived['catalog_hash'], 'confirmed': True}).status_code == 200
    client.app.state.developer_mode = False
    normal = next(item for item in client.get('/api/primitive-presets').json() if item['id'] == 'builtin:Pose')
    assert len(normal['revisions']) == 1 and normal['revisions'][0]['revision'] == 2


def test_custom_preset_cleanup_retains_referenced_history(studio):
    client, _, _ = studio
    preset = client.post('/api/primitive-presets', json={'title': 'Starter', 'prompt': 'Prompt'}).json()
    project = new_project(client)
    card = client.post(f'/api/projects/{project}/cards', json={'title': 'Starter', 'preset_source': {'preset_id': preset['id'], 'revision': 1}}).json()
    url = '/api/primitive-presets/' + preset['id']
    archived = client.post(url + '/archive').json()
    assert client.post(url + '/cleanup', json={'base_version': archived['edit_version'], 'confirmed': False}).status_code == 400
    result = client.post(url + '/cleanup', json={'base_version': archived['edit_version'], 'confirmed': True}).json()
    assert result['history_retained']
    retained = next(item for item in client.get('/api/primitive-presets?include_archived=true').json() if item['id'] == preset['id'])
    assert retained['purged'] and retained['revisions'][0]['preset']['prompt'] == 'Prompt'
    assert client.post(url + '/restore').status_code == 409
    assert client.get('/api/projects/' + project).json()['cards'][0]['id'] == card['id']
    unused = client.post('/api/primitive-presets', json={'title': 'Unused', 'prompt': 'Prompt'}).json()
    unused_url = '/api/primitive-presets/' + unused['id']
    archived = client.post(unused_url + '/archive').json()
    assert not client.post(unused_url + '/cleanup', json={'base_version': archived['edit_version'], 'confirmed': True}).json()['history_retained']
    assert unused['id'] not in [item['id'] for item in client.get('/api/primitive-presets?include_archived=true').json()]


def test_promotion_requires_developer_confirmation_and_current_custom_revision(studio, tmp_path, monkeypatch):
    from app import builtin_presets
    client, _, _ = studio
    path = tmp_path / 'builtin_presets.json'; path.write_bytes(builtin_presets.PATH.read_bytes())
    monkeypatch.setattr(builtin_presets, 'PATH', path)
    monkeypatch.setattr(builtin_presets, 'LOCK', tmp_path / 'builtin.lock')
    monkeypatch.setattr(builtin_presets, 'available', lambda: True)
    custom = client.post('/api/primitive-presets', json={'title': 'Custom', 'prompt': 'Prompt'}).json()
    url = '/api/primitive-presets/' + custom['id'] + '/promote'
    request = {'catalog_hash': builtin_presets.read()[1], 'confirmed': True, 'source_revision': 1}
    assert client.post(url, json=request).status_code == 403
    client.app.state.developer_mode = True
    assert client.post(url, json={**request, 'confirmed': False}).status_code == 400
    assert client.post(url, json={**request, 'source_revision': 2}).status_code == 409
    monkeypatch.setattr(builtin_presets, 'available', lambda: False)
    assert client.post(url, json=request).status_code == 409
    monkeypatch.setattr(builtin_presets, 'available', lambda: True)
    promoted = client.post(url, json=request)
    assert promoted.status_code == 201
    id = promoted.json()['id']
    assert next(item for item in client.get('/api/primitive-presets').json() if item['id'] == id)['preset']['title'] == 'Custom'
    assert custom['id'] in [item['id'] for item in client.get('/api/primitive-presets').json()]


def test_cleanup_preserves_history_referenced_only_by_old_run_snapshot(studio):
    client, session, _ = studio
    preset = client.post('/api/primitive-presets', json={'title': 'Old', 'prompt': 'Prompt'}).json()
    with session.begin() as s:
        s.add(Record(kind='run', body={'snapshot': {'card': {'preset_source': {'preset_id': preset['id'], 'revision': 1}}}}))
    url = '/api/primitive-presets/' + preset['id']
    archived = client.post(url + '/archive').json()
    response = client.post(url + '/cleanup', json={'base_version': archived['edit_version'], 'confirmed': True})
    assert response.status_code == 200 and response.json()['history_retained']
    retained = next(item for item in client.get('/api/primitive-presets?include_archived=true').json() if item['id'] == preset['id'])
    assert retained['purged'] and retained['revisions'][0]['revision'] == 1
    assert client.post(url + '/cleanup', json={'base_version': retained['edit_version'], 'confirmed': True}).status_code == 409
    with session.begin() as s:
        s.query(Record).filter_by(kind='run').delete()
    response = client.post(url + '/cleanup', json={'base_version': retained['edit_version'], 'confirmed': True})
    assert response.status_code == 200 and not response.json()['history_retained']


def test_save_selected_template_revision_cards_atomically(studio):
    client, _, _ = studio
    cards = [
        {'id': 'parent', 'title': 'Parent', 'prompt': 'Original'},
        {'id': 'child', 'title': 'Child', 'prompt': 'Child', 'parent_id': 'parent'},
    ]
    created = client.post('/api/card-templates/drafts', json={'name': 'Layout', 'cards': cards})
    assert created.status_code == 201
    template = created.json()['id']
    cards[0]['prompt'] = 'Updated'
    assert client.put(f'/api/card-templates/{template}', json={'name': 'Layout', 'cards': cards, 'base_revision': 1}).status_code == 200
    url = f'/api/card-templates/{template}/saved-cards'
    assert client.post(url, json={'card_ids': ['parent', 'missing'], 'revision': 1}).status_code == 400
    assert client.get('/api/saved-cards').json() == []
    response = client.post(url, json={'card_ids': ['parent', 'child'], 'revision': 1})
    assert response.status_code == 201
    saved = response.json()
    assert [card['card']['prompt'] for card in saved] == ['Original', 'Child']
    assert all(card['card']['parent_id'] is None for card in saved)
    assert all(card['connection_metadata'] is None for card in saved)
    assert client.post(url, json={'card_ids': ['parent'], 'revision': 9}).status_code == 404


def test_template_pending_saved_cards_are_atomic(studio):
    client, _, _ = studio
    cards = [{'id': 'a', 'title': 'A'}, {'id': 'b', 'title': 'B', 'parent_id': 'a'}]
    bad = client.post('/api/card-templates/drafts', json={'name': 'Broken', 'cards': cards, 'create_saved_card_ids': ['b', 'missing']})
    assert bad.status_code == 400
    assert client.get('/api/saved-cards').json() == []
    created = client.post('/api/card-templates/drafts', json={'name': 'Layout', 'cards': cards, 'create_saved_card_ids': ['b']})
    assert created.status_code == 201
    source = created.json()['cards'][1]['saved_source']
    assert client.get('/api/saved-cards/' + source['saved_card_id']).json()['card']['title'] == 'B'
    assert created.json()['cards'][1]['parent_id'] == 'a'
    conflict = client.put('/api/card-templates/' + created.json()['id'], json={'name': 'Layout', 'cards': cards, 'base_revision': 99, 'create_saved_card_ids': ['a']})
    assert conflict.status_code == 409
    assert len(client.get('/api/saved-cards').json()) == 1


def test_apply_selected_cards_from_requested_template_revision(studio):
    client, _, _ = studio
    project = new_project(client)
    original = [{'id': 'a', 'title': 'Parent'}, {'id': 'b', 'title': 'Child', 'parent_id': 'a'}]
    result = client.post('/api/card-templates/drafts', json={'name': 'Layout', 'cards': original})
    template = result.json()['id']
    assert client.put('/api/card-templates/' + template, json={'name': 'Layout', 'cards': [{'id': 'c', 'title': 'Later'}], 'base_revision': 1}).status_code == 200
    url = f'/api/projects/{project}/card-templates/{template}'
    assert client.post(url, json={'revision': 1, 'card_ids': ['b', 'missing']}).status_code == 400
    result = client.post(url, json={'revision': 1, 'card_ids': ['b']})
    assert result.status_code == 201
    assert result.json()[0]['title'] == 'Child'
    assert result.json()[0]['parent_id'] is None
    assert result.json()[0]['provenance']['revision'] == 1
    both = client.post(url, json={'revision': 1, 'card_ids': ['a', 'b']}).json()
    assert both[1]['parent_id'] == both[0]['id']
    assert client.post(url, json={'revision': 99, 'card_ids': ['a']}).status_code == 404


def test_duplicate_and_create_from_preserve_graph_without_history(studio, monkeypatch):
    client, session, assets = studio
    project = new_project(client)
    parent = new_card(client, project, prompt='Parent', tags=['one'])
    child = new_card(client, project, parent_id=parent, prompt='Child')
    archived = upload(client, project, 'source')
    source = upload(client, project, 'source')
    refs = [source, upload(client, project, 'character'), upload(client, project, 'style'), upload(client, project, 'frame')]
    monkeypatch.setattr(providers, 'generate', lambda *_: [image()])
    run = client.post(f'/api/projects/{project}/runs', json={'card_ids': [parent]}).json()[0]
    assert worker.tick()
    output = client.get(f'/api/projects/{project}').json()['runs'][0]['outputs'][0]
    client.post(f'/api/cards/{parent}/main-image', json={'asset_id': output})
    client.post(f'/api/cards/{parent}/preview/clear', json={'output_ids': [output]})
    before = client.get(f'/api/projects/{project}').json()

    for include in (True, False):
        response = client.post(f'/api/projects/{project}/duplicate', json={'name': ' Copy ', 'include_references': include})
        assert response.status_code == 201
        copy = client.get('/api/projects/' + response.json()['id']).json()
        assert copy['name'] == 'Copy' and copy['instructions'] == 'Keep markings'
        assert copy['runs'] == []
        assert len(copy['assets']) == (4 if include else 0)
        p, c = copy['cards']
        assert p['id'] != parent and c['id'] != child and c['parent_id'] == p['id']
        assert p['tags'] == ['one'] and p['prompt'] == 'Parent'
        assert 'main_image_id' not in p and 'cleared_output_ids' not in p
        for old, new in zip(refs, copy['assets']):
            assert new['id'] != old['id'] and new['path'] != old['path']
            assert (assets / new['path']).read_bytes() == (assets / old['path']).read_bytes()
        assert all(a['id'] != archived['id'] for a in copy['assets'])
    assert client.get(f'/api/projects/{project}').json() == before
    assert client.get(f'/api/runs/{run["id"]}/preview').status_code == 404


def test_lifecycle_rejects_access_without_destroying_saved_data(studio, monkeypatch):
    client, session, assets = studio
    project = new_project(client)
    card = new_card(client, project)
    source = upload(client, project, 'source')
    saved = client.post('/api/saved-cards', json={'card_id': card, 'include_connection': False}).json()
    monkeypatch.setattr(providers, 'generate', lambda *_: [image()])
    run = client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]}).json()[0]
    assert client.delete(f'/api/projects/{project}').status_code == 409
    assert worker.tick()
    before = client.get(f'/api/projects/{project}').json()
    assert client.patch(f'/api/projects/{project}/name', json={'name': ' Renamed '}).json()['instructions'] == 'Keep markings'
    assert client.delete(f'/api/projects/{project}').status_code == 200
    assert client.get('/api/projects').json() == []
    assert [p['id'] for p in client.get('/api/projects/trash').json()] == [project]
    assert client.get(f'/api/projects/{project}').status_code == 404
    assert client.get(f'/api/assets/{source["id"]}/file').status_code == 404
    assert client.post(f'/api/cards/{card}/generate').status_code == 404
    assert client.post(f'/api/runs/{run["id"]}/revise', json={'asset_id': before['runs'][0]['outputs'][0], 'feedback': 'edit'}).status_code == 404
    assert client.post(f'/api/runs/{run["id"]}/retry').status_code == 404
    assert client.get(f'/api/events/{project}').status_code == 404
    assert client.post(f'/api/projects/{project}/duplicate', json={'name': 'No', 'include_references': False}).status_code == 404
    assert client.get('/api/saved-cards').json()[0]['id'] == saved['id']
    assert (assets / source['path']).is_file()
    assert client.post(f'/api/projects/{project}/restore').status_code == 200
    restored = client.get(f'/api/projects/{project}').json()
    assert restored['name'] == 'Renamed' and restored['cards'] == before['cards']
    assert restored['runs'] == before['runs'] and restored['assets'] == before['assets']
    assert client.get(f'/api/assets/{source["id"]}/file').status_code == 200
    assert client.get('/api/projects/trash').json() == []


def test_event_stream_notifies_clients_when_project_is_trashed(studio):
    client, _, _ = studio
    project = new_project(client)

    class ConnectedRequest:
        async def is_disconnected(self):
            return False

    response = asyncio.run(main.events(project, ConnectedRequest()))
    assert client.delete(f'/api/projects/{project}').status_code == 200

    async def next_message():
        return await response.body_iterator.__anext__()

    assert asyncio.run(next_message()) == 'data: []\n\n'


def test_instruction_updates_do_not_overwrite_concurrent_rename(studio):
    client, session, _ = studio
    project = new_project(client)
    with session.begin() as s:
        row = s.get(Record, project)
        row.body = {**row.body, 'custom_setting': 'preserve'}
    assert client.patch(f'/api/projects/{project}/name', json={'name': 'New name'}).status_code == 200
    result = client.patch(f'/api/projects/{project}/instructions', json={'instructions': 'Updated'}).json()
    assert result['name'] == 'New name' and result['instructions'] == 'Updated'
    assert result['custom_setting'] == 'preserve'
    result = client.put(f'/api/projects/{project}', json={'name': 'New name', 'instructions': 'Again'}).json()
    assert result['custom_setting'] == 'preserve'


def test_duplicate_rolls_back_partial_files_and_database(studio, monkeypatch):
    client, session, assets = studio
    project = new_project(client)
    upload(client, project, 'source')
    upload(client, project, 'frame')
    before = set(assets.iterdir())
    real_copy = main.shutil.copyfileobj
    count = 0
    def fail_second(src, dst):
        nonlocal count
        count += 1
        real_copy(src, dst)
        if count == 2: raise OSError('copy failed')
    monkeypatch.setattr(main.shutil, 'copyfileobj', fail_second)
    assert client.post(f'/api/projects/{project}/duplicate', json={'name': 'Copy', 'include_references': True}).status_code == 500
    assert set(assets.iterdir()) == before
    assert len(client.get('/api/projects').json()) == 1
    with session() as s:
        assert len(records(s, 'asset')) == 2


def test_duplicate_cleans_files_if_commit_fails(studio):
    client, session, assets = studio
    project = new_project(client)
    upload(client, project, 'source')
    before = set(assets.iterdir())
    def fail_commit(_):
        raise RuntimeError('commit failed')
    event.listen(session, 'before_commit', fail_commit)
    try:
        assert client.post(f'/api/projects/{project}/duplicate', json={'name': 'Copy', 'include_references': True}).status_code == 500
    finally:
        event.remove(session, 'before_commit', fail_commit)
    assert set(assets.iterdir()) == before
    assert len(client.get('/api/projects').json()) == 1


def test_missing_reference_is_reported_and_partial_copy_removed(studio):
    client, session, assets = studio
    project = new_project(client)
    upload(client, project, 'source')
    frame = upload(client, project, 'frame')
    (assets / frame['path']).unlink()
    before = set(assets.iterdir())
    response = client.post(f'/api/projects/{project}/duplicate', json={'name': 'Copy', 'include_references': True})
    assert response.status_code == 400 and 'missing' in response.json()['detail']
    assert set(assets.iterdir()) == before
    assert len(client.get('/api/projects').json()) == 1


def test_startup_copy_cleanup_preserves_assets_and_snapshots(studio):
    client, session, assets = studio
    project = new_project(client)
    orphan = 'project-copy-' + 'a' * 32 + '.png'
    saved = 'project-copy-' + 'b' * 32 + '.png'
    reference = 'project-copy-' + 'c' * 32 + '.png'
    unrelated = 'other-file.png'
    for path in (orphan, saved, reference, unrelated):
        (assets / path).write_bytes(b'data')
    with session.begin() as s:
        s.add(Record(kind='asset', project_id=project, body={'path': saved, 'role': 'source'}))
        s.add(Record(kind='run', project_id=project, body={'status': 'completed', 'snapshot': {'references': [{'path': reference}]}}))
    main.cleanup_incomplete_project_copies()
    assert not (assets / orphan).exists()
    assert all((assets / path).exists() for path in (saved, reference, unrelated))


def test_revision_does_not_inherit_original_worker_claim(studio, monkeypatch):
    client, session, _ = studio
    project = new_project(client)
    card = new_card(client, project)
    monkeypatch.setattr(providers, 'generate', lambda *_: [image()])
    run = client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]}).json()[0]
    assert worker.tick()
    with session.begin() as s:
        original = s.get(Record, run['id'])
        output = original.body['outputs'][0]
        original.body = {**original.body, 'worker_in_flight': True}
    response = client.post(f'/api/runs/{run["id"]}/revise', json={'asset_id': output, 'feedback': 'change'})
    assert response.status_code == 201 and response.json()['worker_in_flight'] is False


def test_submit_refreshes_stale_identity_map_after_trash(studio):
    client, session, _ = studio
    project = new_project(client)
    card = new_card(client, project)
    with session() as stale:
        assert service.get(stale, project, 'project')
        assert service.get(stale, card, 'card')
        assert client.delete(f'/api/projects/{project}').status_code == 200
        with pytest.raises(HTTPException) as exc:
            service.submit(stale, project, [card])
        assert exc.value.status_code == 404
    with session() as s:
        assert records(s, 'run', project) == []


def test_refresh_dependencies_skips_project_lookups_for_completed_runs(studio):
    _, session, _ = studio
    project = 'completed-run-project'
    with session.begin() as s:
        s.add(Record(id=project, kind='project', body={}))
        s.add_all([
            Record(id=f'completed-run-{index}', kind='run', project_id=project, body={'status': 'completed'})
            for index in range(3)
        ])

    project_lookups = []

    def record_lookup(conn, cursor, statement, parameters, context, executemany):
        if 'FROM records' in statement and 'WHERE records.id = ?' in statement:
            project_lookups.append(statement)

    engine = session.kw['bind']
    event.listen(engine, 'before_cursor_execute', record_lookup)
    try:
        with session() as s:
            service.refresh_dependencies(s)
    finally:
        event.remove(engine, 'before_cursor_execute', record_lookup)

    assert project_lookups == []


def test_claim_and_submission_serialize_against_trash(studio, monkeypatch):
    client, session, _ = studio
    project = new_project(client)
    card = new_card(client, project)
    entered, release = Event(), Event()
    original_validate = service.validate
    def wait_validate(snapshot):
        entered.set()
        assert release.wait(5)
        original_validate(snapshot)
    monkeypatch.setattr(service, 'validate', wait_validate)
    with ThreadPoolExecutor(max_workers=2) as pool:
        submission = pool.submit(client.post, f'/api/projects/{project}/runs', json={'card_ids': [card]})
        assert entered.wait(5)
        deletion = pool.submit(client.delete, f'/api/projects/{project}')
        release.set()
        assert submission.result(timeout=10).status_code == 201
        assert deletion.result(timeout=10).status_code == 409
    entered.clear()
    release.clear()
    def generate(*_):
        entered.set()
        assert release.wait(5)
        return [image()]
    monkeypatch.setattr(providers, 'generate', generate)
    with ThreadPoolExecutor(max_workers=1) as pool:
        claim = pool.submit(worker.tick)
        assert entered.wait(5)
        assert client.delete(f'/api/projects/{project}').status_code == 409
        release.set()
        assert claim.result(timeout=10)
    assert client.delete(f'/api/projects/{project}').status_code == 200


def test_cancelled_worker_blocks_trash_and_retry_until_provider_returns(studio, monkeypatch):
    client, session, _ = studio
    project = new_project(client)
    card = new_card(client, project)
    run = client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]}).json()[0]
    entered, release = Event(), Event()
    def generate(_, progress, cancelled):
        entered.set()
        assert release.wait(5)
        assert cancelled()
        raise providers.Cancelled()
    monkeypatch.setattr(providers, 'generate', generate)
    with ThreadPoolExecutor(max_workers=1) as pool:
        claim = pool.submit(worker.tick)
        assert entered.wait(5)
        assert client.post(f'/api/runs/{run["id"]}/cancel').status_code == 200
        assert client.delete(f'/api/projects/{project}').status_code == 409
        assert client.post(f'/api/runs/{run["id"]}/retry').status_code == 400
        release.set()
        assert claim.result(timeout=10)
    assert client.delete(f'/api/projects/{project}').status_code == 200


def test_recover_clears_abandoned_worker_claims(studio):
    client, session, _ = studio
    project = new_project(client)
    with session.begin() as s:
        s.add_all([
            Record(id='running', kind='run', project_id=project, body={'status': 'running', 'worker_in_flight': True}),
            Record(id='cancelled', kind='run', project_id=project, body={'status': 'cancelled', 'worker_in_flight': True}),
        ])
    assert client.delete(f'/api/projects/{project}').status_code == 409
    worker.recover()
    with session() as s:
        assert s.get(Record, 'running').body['status'] == 'interrupted'
        assert not s.get(Record, 'running').body['worker_in_flight']
        assert s.get(Record, 'cancelled').body['status'] == 'cancelled'
        assert not s.get(Record, 'cancelled').body['worker_in_flight']
    assert client.delete(f'/api/projects/{project}').status_code == 200


@pytest.mark.parametrize('operation', ['retry', 'revise'])
def test_retry_and_revision_wait_for_trash_transaction(studio, monkeypatch, operation):
    client, session, _ = studio
    project = new_project(client)
    card = new_card(client, project)
    monkeypatch.setattr(providers, 'generate', lambda *_: [image()])
    run = client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]}).json()[0]
    assert worker.tick()
    output = client.get(f'/api/projects/{project}').json()['runs'][0]['outputs'][0]
    with session.begin() as s:
        row = s.get(Record, run['id'])
        row.body = {**row.body, 'status': 'failed'}
    started = Event()
    def request():
        started.set()
        if operation == 'retry':
            return client.post(f'/api/runs/{run["id"]}/retry')
        return client.post(f'/api/runs/{run["id"]}/revise', json={'asset_id': output, 'feedback': 'change'})
    with ThreadPoolExecutor(max_workers=1) as pool:
        with session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            future = pool.submit(request)
            assert started.wait(5)
            row = s.get(Record, project)
            row.body = {**row.body, 'trashed_at': '2026-01-01T00:00:00+00:00'}
        assert future.result(timeout=10).status_code == 404
    with session() as s:
        assert len(records(s, 'run', project)) == 1
        assert s.get(Record, run['id']).body['status'] == 'failed'


def test_worker_ignores_queued_runs_in_trashed_projects(studio, monkeypatch):
    client, session, _ = studio
    project = new_project(client)
    with session.begin() as s:
        row = s.get(Record, project)
        row.body = {**row.body, 'trashed_at': '2026-01-01T00:00:00+00:00'}
        s.add(Record(id='queued', kind='run', project_id=project, body={'status': 'queued'}))
    monkeypatch.setattr(providers, 'generate', lambda *_: pytest.fail('must not generate'))
    assert not worker.tick()
    with session() as s:
        assert s.get(Record, 'queued').body['status'] == 'queued'


def test_character_cover_selection_and_automatic_fallback(studio):
    client, _, assets = studio
    project = new_project(client)
    other = new_project(client)
    source = upload(client, project, 'source')
    reference = upload(client, project, 'character')
    foreign = upload(client, other, 'character')
    summary = lambda: next(p for p in client.get('/api/projects').json() if p['id'] == project)
    assert summary()['cover_asset_id'] == reference['id']
    options = client.get(f'/api/projects/{project}/cover-options').json()
    assert options['selected_asset_id'] is None and not options['selection_unavailable']
    assert {a['id'] for a in options['assets']} == {source['id'], reference['id']}
    assert client.patch(f'/api/projects/{project}/cover', json={'asset_id': foreign['id']}).status_code == 400
    assert client.patch(f'/api/projects/{project}/cover', json={'asset_id': source['id']}).status_code == 200
    assert summary()['cover_asset_id'] == source['id']
    assert client.get(f'/api/projects/{project}/cover-options').json()['selected_asset_id'] == source['id']
    (assets / source['path']).unlink()
    assert summary()['cover_asset_id'] == reference['id']
    options = client.get(f'/api/projects/{project}/cover-options').json()
    assert options['selection_unavailable'] and options['selected_asset_id'] == source['id']
    assert [a['id'] for a in options['assets']] == [reference['id']]
    assert client.patch(f'/api/projects/{project}/cover', json={'asset_id': None}).status_code == 200
    assert summary()['cover_asset_id'] == reference['id']
    assert client.delete(f'/api/assets/{reference["id"]}/reference').status_code == 200
    assert summary()['cover_asset_id'] is None
    assert client.get(f'/api/projects/{project}/cover-options').json()['assets'] == []


def test_generated_and_finished_covers_fall_back_when_unavailable(studio, monkeypatch):
    client, _, assets = studio
    project = new_project(client)
    card = new_card(client, project)
    monkeypatch.setattr(providers, 'generate', lambda *_: [image()])
    outputs = []
    for _ in range(2):
        run = client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]}).json()[0]
        assert worker.tick()
        outputs.append(next(item for item in client.get(f'/api/projects/{project}').json()['runs'] if item['id'] == run['id'])['outputs'][0])
    summary = lambda: next(p for p in client.get('/api/projects').json() if p['id'] == project)
    assert summary()['cover_asset_id'] == outputs[1]
    finished = client.post(f'/api/assets/{outputs[0]}/finish', json={'size': 64, 'frame_width': 0}).json()
    assert client.patch(f'/api/projects/{project}/cover', json={'asset_id': finished['id']}).status_code == 200
    assert summary()['cover_asset_id'] == finished['id']
    (assets / finished['path']).unlink()
    assert summary()['cover_asset_id'] == outputs[1]
    assert client.patch(f'/api/projects/{project}/cover', json={'asset_id': finished['id']}).status_code == 400
    assert client.delete(f'/api/assets/{outputs[1]}').status_code == 200
    assert summary()['cover_asset_id'] == outputs[0]
    reference = upload(client, project, 'character')
    assert summary()['cover_asset_id'] == reference['id']
    copy = client.post(f'/api/projects/{project}/duplicate', json={'name': 'Copy', 'include_references': False}).json()
    assert copy.get('cover_asset_id') is None
    assert next(p for p in client.get('/api/projects').json() if p['id'] == copy['id'])['cover_asset_id'] is None


def test_open_history_is_visible_between_independent_clients(studio):
    client, _, _ = studio
    first, second = new_project(client), new_project(client)
    with TestClient(main.app, raise_server_exceptions=False) as other:
        first_open = client.post(f'/api/projects/{first}/open').json()['last_opened_at']
        second_open = other.post(f'/api/projects/{second}/open').json()['last_opened_at']
        for browser in (client, other):
            shared = {p['id']: p for p in browser.get('/api/projects').json()}
            assert shared[first]['last_opened_at'] == first_open
            assert shared[second]['last_opened_at'] == second_open
        assert second_open >= first_open
        assert other.delete(f'/api/projects/{first}').status_code == 200
        assert client.post(f'/api/projects/{first}/open').status_code == 404
        assert client.post(f'/api/projects/{first}/restore').json()['last_opened_at'] == first_open


def test_character_cover_stops_checking_files_after_selected_or_first_available(studio, monkeypatch):
    from pathlib import Path
    client, session, _ = studio
    project = new_project(client)
    source = upload(client, project, 'source')
    reference = upload(client, project, 'character')
    other_ref = upload(client, project, 'character')
    checked = []
    original_is_file = Path.is_file
    def counting_is_file(path):
        checked.append(path.name)
        return original_is_file(path)
    monkeypatch.setattr(Path, 'is_file', counting_is_file)
    assert client.patch(f'/api/projects/{project}/cover', json={'asset_id': source['id']}).status_code == 200
    checked.clear()
    summary = next(p for p in client.get('/api/projects').json() if p['id'] == project)
    assert summary['cover_asset_id'] == source['id']
    assert checked == [source['path']]
    with session.begin() as s:
        row = s.get(Record, project)
        row.body = {k: v for k, v in row.body.items() if k != 'cover_asset_id'}
    checked.clear()
    summary = next(p for p in client.get('/api/projects').json() if p['id'] == project)
    assert summary['cover_asset_id'] == reference['id']
    assert checked == [reference['path']]
    assert other_ref['path'] not in checked

