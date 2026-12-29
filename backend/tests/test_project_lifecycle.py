from card_routes import card_api_path
import asyncio
import io
import json
import os
import shutil
import tempfile
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event

os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='forge-test-')

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app import main, providers, service, worker
from app.db import Base, Record, records
from app.routes import events as event_routes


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


def test_create_project_from_latest_template_remaps_cards(studio):
    client, session, _ = studio
    template = client.post('/api/card-templates/drafts', json={'name': 'Layout', 'cards': []}).json()['id']
    cards = [{'id': 'a', 'title': 'Portrait'}, {'id': 'b', 'title': 'Pose', 'parent_id': 'a'}]
    updated = client.put(f'/api/card-templates/{template}', json={'name': 'Layout', 'base_revision': 1, 'cards': cards})
    assert updated.status_code == 200
    payload = {'name': 'New', 'display_name': 'N', 'description': 'Blue', 'personality': 'Calm', 'instructions': 'Keep markings', 'template_id': template}
    response = client.post('/api/projects', json=payload)
    assert response.status_code == 201, response.text
    project = response.json()['id']
    assert response.json()['marker']
    for key in ('display_name', 'description', 'personality', 'instructions'):
        assert response.json()[key] == payload[key]
    assert 'template_id' not in response.json()
    with session() as s:
        assert 'template_id' not in s.get(Record, project).body
    parent, child = client.get(f'/api/projects/{project}').json()['cards']
    assert [parent['title'], child['title']] == ['Portrait', 'Pose']
    assert {parent['id'], child['id']}.isdisjoint({'a', 'b'})
    assert child['parent_id'] == parent['id']
    assert parent['provenance'] == child['provenance'] == {'template_id': template, 'revision': 2}
    assert client.put(f'/api/projects/{project}', json=payload).status_code == 422


def test_create_project_with_basic_or_no_template(studio):
    client, _, _ = studio
    assert client.get('/api/projects/' + new_project(client)).json()['cards'] == []
    response = client.post('/api/projects', json={'name': 'New', 'template_id': 'basic'})
    assert response.status_code == 201, response.text
    cards = client.get('/api/projects/' + response.json()['id']).json()['cards']
    basic = client.get('/api/card-templates/basic').json()['cards']
    assert cards and [card['preset_source'] for card in cards] == [card['preset_source'] for card in basic]
    assert all(card['provenance'] == {'template_id': 'basic', 'revision': 1} for card in cards)


def test_create_project_rolls_back_on_invalid_template(studio):
    client, session, _ = studio
    with session.begin() as s:
        cards = [{'id': 'a', 'title': 'Cycle', 'parent_id': 'a'}]
        s.add(Record(id='broken', kind='card_template', body={'name': 'Broken', 'cards': cards}))
    for template, status in [('missing', 404), ('broken', 400), (' ', 422), (42, 422)]:
        response = client.post('/api/projects', json={'name': 'New', 'template_id': template})
        assert response.status_code == status, response.text
    with session() as s:
        assert records(s, 'project') == []
        assert records(s, 'card') == []


def test_create_project_rejects_template_with_missing_parent(studio):
    client, session, _ = studio
    with session.begin() as s:
        s.add(Record(id='broken-parent', kind='card_template', body={
            'name': 'Broken',
            'cards': [{'id': 'child', 'title': 'Child', 'parent_id': 'missing'}],
        }))
    response = client.post('/api/projects', json={'name': 'New', 'template_id': 'broken-parent'})
    assert response.status_code == 400, response.text
    with session() as s:
        assert records(s, 'project') == []
        assert records(s, 'card') == []


def test_identity_markers_distinguish_copies_variants_and_trashed_characters(studio):
    client, _, _ = studio
    source = new_project(client)
    path = '/api/projects/' + source
    original = client.get(path).json()['marker']
    markers = [original]
    for route, options in [('duplicate', {'include_references': False}), ('independent-variants', {}),
                           ('linked-variants', {})]:
        copy = client.post(f'{path}/{route}', json={'name': 'Original', **options}).json()
        markers.append(copy['marker'])
    assert len({tuple(m['shapes']) for m in markers}) == len(markers)
    assert client.patch(path + '/name', json={'name': 'Renamed'}).json()['marker'] == original
    child_path = '/api/projects/' + copy['id']
    custom = {'shape': original['shapes'][0], 'color': original['color']}
    changed = client.patch(child_path + '/marker', json=custom).json()
    assert changed['shapes'][0] == custom['shape'] and len(changed['shapes']) == 2
    assert client.patch(child_path + '/marker', json={**custom, 'color': 'unknown'}).status_code == 422
    assert client.get(child_path).json()['marker'] == changed
    assert client.get(path).json()['marker'] == original
    assert client.delete(child_path).is_success
    another = new_project(client)
    assert client.patch(f'/api/projects/{another}/marker', json=custom).json()['shapes'] != changed['shapes']
    assert client.get('/api/projects/trash').json()[0]['marker'] == changed


def test_assign_legacy_markers_once_without_editing_the_characters(studio):
    from app.character_markers import assign_missing
    client, session, _ = studio
    with session.begin() as s:
        s.add_all(Record(kind='project', body={'name': 'Same'}) for _ in range(75))
    assign_missing(session)
    projects = client.get('/api/projects').json()
    assert len({tuple(p['marker']['shapes']) for p in projects}) == 75
    assert all('last_edited_at' not in p for p in projects)
    assign_missing(session)
    assert client.get('/api/projects').json() == projects


def test_independent_variant_copies_selected_assets_without_history(studio):
    client, session, assets = studio
    source = new_project(client)
    parent = client.post(f'/api/projects/{source}/cards', json={'title': 'Portrait', 'prompt': 'Red hair'}).json()
    client.post(f'/api/projects/{source}/cards', json={'title': 'Pose', 'parent_id': parent['id']}).json()
    for name in ('reference.png', 'generated.png', 'finished.png'):
        (assets / name).write_bytes(name.encode())
    with session.begin() as s:
        s.add_all([
            Record(id='source-ref', kind='asset', project_id=source, body={'role': 'source', 'path': 'reference.png', 'name': 'Reference'}),
            Record(id='source-output', kind='asset', project_id=source, body={'role': 'output', 'path': 'generated.png', 'name': 'Output', 'run_id': 'source-run', 'image_tag_ids': ['tag']}),
            Record(id='source-finished', kind='asset', project_id=source, body={'role': 'finished', 'path': 'finished.png', 'name': 'Finished', 'source_id': 'source-output'}),
        ])
    cases = [
        ({}, {'source'}),
        ({'copy_generated': False, 'copy_finished': False}, {'source'}),
        ({'copy_generated': True, 'copy_finished': False}, {'source', 'output'}),
        ({'copy_generated': False, 'copy_finished': True}, {'source', 'finished'}),
        ({'copy_generated': True, 'copy_finished': True}, {'source', 'output', 'finished'}),
    ]
    for index, (options, expected_roles) in enumerate(cases):
        response = client.post(f'/api/projects/{source}/independent-variants', json={'name': f'Winter {index}', **options})
        assert response.status_code == 201, response.text
        variant_id = response.json()['id']
        assert response.json()['variant'] == {'parent_id': source, 'mode': 'independent'}
        variant = client.get(f'/api/projects/{variant_id}').json()
        assert len(variant['cards']) == 2 and variant['cards'][1]['parent_id'] == variant['cards'][0]['id']
        assert variant['cards'][0]['id'] != parent['id']
        assert variant['runs'] == []
        copied = {asset['role']: asset for asset in variant['assets']}
        assert set(copied) == expected_roles, options
        if 'output' in copied:
            assert copied['output']['image_tag_ids'] == ['tag'] and 'run_id' not in copied['output']
        if 'finished' in copied:
            if 'output' in copied:
                assert copied['finished']['source_id'] == copied['output']['id']
            else:
                assert 'source_id' not in copied['finished']
    assert (assets / copied['source']['path']).read_bytes() == b'reference.png'
    assert client.delete(f'/api/projects/{source}').status_code == 200
    assert client.get(f'/api/projects/{variant_id}').status_code == 200
    duplicate = client.post(f'/api/projects/{variant_id}/duplicate', json={'name': 'Copy', 'include_references': False}).json()
    assert 'variant' not in duplicate


@pytest.mark.parametrize('route,options,keep_output', [
    ('duplicate', {'include_references': True}, False),
    ('independent-variants', {}, False),
    ('independent-variants', {'copy_generated': True}, True),
])
def test_project_copy_owns_reused_images_even_when_output_is_omitted(studio, route, options, keep_output):
    client, session, assets = studio
    source = new_project(client)
    card = new_card(client, source)
    (assets / 'output.png').write_bytes(b'output')
    with session.begin() as s:
        s.add_all([
            Record(kind='reference_link', project_id=source, body={'asset_id': 'output', 'role': 'style', 'card_id': card}),
            Record(id='output', kind='asset', project_id=source, body={'role': 'output', 'path': 'output.png'}),
        ])
    response = client.post(f'/api/projects/{source}/{route}', json={'name': 'Copy', **options})
    assert response.status_code == 201, response.text
    child = client.get('/api/projects/' + response.json()['id']).json()
    image, = child['assets']
    assert image['path'] != 'output.png' and (assets / image['path']).read_bytes() == b'output'
    if keep_output:
        link, = child['reference_links']
        assert image['role'] == 'output' and link['asset_id'] == image['id']
    else:
        assert not child['reference_links'] and 'asset_id' not in image
        link = image
    assert link['role'] == 'style' and link['card_id'] == child['cards'][0]['id']


def test_independent_variant_failure_removes_copied_files(studio):
    client, session, assets = studio
    source = new_project(client)
    (assets / 'reference.png').write_bytes(b'reference')
    with session.begin() as s:
        s.add_all([
            Record(id='good', kind='asset', project_id=source, body={'role': 'source', 'path': 'reference.png', 'name': 'Reference'}),
            Record(id='missing', kind='asset', project_id=source, body={'role': 'style', 'path': 'missing.png', 'name': 'Style'}),
        ])
    response = client.post(f'/api/projects/{source}/independent-variants', json={'name': 'Winter'})
    assert response.status_code == 400
    assert response.json()['detail'] == 'An image file is missing. Restore or remove it before creating a variant.'
    assert [project['id'] for project in client.get('/api/projects').json()] == [source]
    assert sorted(path.name for path in assets.iterdir()) == ['reference.png']


def test_gallery_batch_export_and_atomic_delete(studio):
    client, session, assets = studio
    project, foreign = new_project(client), new_project(client)
    for asset_id, role, owner in [('one', 'source', project), ('two', 'finished', project), ('other', 'output', foreign)]:
        Image.new('RGB', (12, 8), 'red').save(assets / f'{asset_id}.png')
        with session.begin() as s:
            s.add(Record(id=asset_id, kind='asset', project_id=owner, body={'role': role, 'path': f'{asset_id}.png', 'name': asset_id}))
    export = f'/api/projects/{project}/assets/batch-export'
    delete = f'/api/projects/{project}/assets/batch-delete'
    for url in (export, delete):
        assert client.post(url, json={'asset_ids': ['one', 'other']}).status_code == 409
        assert client.post(url, json={'asset_ids': ['one', 'one']}).status_code == 422
        assert client.post(url, json={'asset_ids': []}).status_code == 422
    result = client.post(export, json={'asset_ids': ['one', 'two']})
    assert result.status_code == 200
    with zipfile.ZipFile(io.BytesIO(result.content)) as archive:
        assert archive.namelist() == ['1-one.png', '2-two.png']
        assert archive.read('1-one.png') == (assets / 'one.png').read_bytes()
    result = client.post(export, json={'asset_ids': ['one', 'two'], 'options': {'format': 'jpeg', 'max_width': 6}})
    assert result.status_code == 200
    with zipfile.ZipFile(io.BytesIO(result.content)) as archive:
        assert len(archive.namelist()) == 2
        assert all(name.endswith('.jpg') for name in archive.namelist())
        assert Image.open(io.BytesIO(archive.read(archive.namelist()[0]))).size == (6, 4)
    with session.begin() as s:
        s.add(Record(id='protected', kind='run', project_id=project, body={'status': 'completed', 'snapshot': {'references': [{'id': 'two'}]}}))
    assert client.post(delete, json={'asset_ids': ['one', 'two']}).status_code == 400
    with session.begin() as s:
        assert s.get(Record, 'one').body['role'] == 'source'
        s.delete(s.get(Record, 'protected'))
    assert client.post(delete, json={'asset_ids': ['one', 'two']}).status_code == 200
    with session() as s:
        assert all(s.get(Record, asset_id).body['role'] == 'deleted' for asset_id in ('one', 'two'))
    assert not (assets / 'one.png').exists()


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


@pytest.mark.parametrize('role', ['source', 'output', 'finished'])
def test_delete_gallery_image_removes_file_and_folder_memberships(studio, role):
    client, session, assets = studio
    project = new_project(client)
    folders = [client.post(f'/api/folders/{project}', json={'name': name}).json()['id'] for name in ('One', 'Two')]
    (assets / 'image.png').write_bytes(b'image')
    with session.begin() as s:
        s.add(Record(id='image', kind='asset', project_id=project, body={'role': role, 'path': 'image.png', 'name': 'image'}))
    assert client.put(f'/api/folders/{project}/items/image', json={'folder_ids': folders}).status_code == 200
    assert client.delete('/api/assets/image').status_code == 200
    assert not (assets / 'image.png').exists()
    assert all(not folder['item_ids'] for folder in client.get(f'/api/folders/{project}').json())
    with session() as s:
        assert s.get(Record, 'image').body['role'] == 'deleted'


def test_delete_gallery_image_respects_saved_reference_and_shared_file(studio):
    client, session, assets = studio
    project = new_project(client)
    (assets / 'image.png').write_bytes(b'image')
    with session.begin() as s:
        s.add(Record(id='image', kind='asset', project_id=project, body={'role': 'source', 'path': 'image.png', 'name': 'image'}))
        s.add(Record(id='saved-run', kind='run', project_id=project, body={'status': 'completed', 'snapshot': {'references': [{'path': 'image.png'}]}}))
    response = client.delete('/api/assets/image')
    assert response.status_code == 400 and 'saved generation' in response.json()['detail']
    with session.begin() as s:
        s.delete(s.get(Record, 'saved-run'))
        s.add(Record(id='other', kind='asset', project_id=project, body={'role': 'finished', 'path': 'image.png', 'name': 'other'}))
    response = client.delete('/api/assets/image')
    assert response.status_code == 400 and 'another asset' in response.json()['detail']
    assert (assets / 'image.png').exists()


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


def add_image(session, assets, asset_id, project, role='output', path=None, write=True):
    path = path or f'{asset_id}.png'
    if write: (assets / path).write_bytes(b'image')
    with session.begin() as s:
        s.add(Record(id=asset_id, kind='asset', project_id=project, body={'role': role, 'path': path, 'name': asset_id}))


def delete_review(members, delete, retain, shared=()):
    return {'expected_members': members, 'expected_shared': list(shared), 'delete_item_ids': delete, 'retain_item_ids': retain}


def test_folder_name_validation_edges(studio):
    client, _, _ = studio
    assert client.post('/api/folders/characters', json={'name': 'x' * 120}).status_code == 201
    assert client.post('/api/folders/characters', json={'name': 'y' * 121}).status_code == 422
    assert client.post('/api/folders/characters', json={'name': ''}).status_code == 422
    assert client.post('/api/folders/characters', json={}).status_code == 422
    assert client.post('/api/folders/characters', json={'name': 'Extra', 'item_ids': []}).status_code == 422
    assert client.post('/api/folders/characters', json={'name': ' ' + 'z' * 120 + ' '}).status_code == 201
    assert client.post('/api/folders/characters', json={'name': 'Straße'}).status_code == 201
    assert client.post('/api/folders/characters', json={'name': 'STRASSE'}).status_code == 400
    own = client.post('/api/folders/characters', json={'name': 'Own'}).json()['id']
    assert client.patch(f'/api/folders/characters/{own}', json={'name': 'Own'}).status_code == 200
    assert client.patch(f'/api/folders/characters/{own}', json={'name': 'OWN'}).json()['name'] == 'OWN'


def test_folder_unknown_scopes_and_mismatched_ids_are_not_found(studio):
    client, _, _ = studio
    project = new_project(client)
    other = new_project(client)
    card = new_card(client, project)
    assert client.get('/api/folders/missing').status_code == 404
    assert client.post('/api/folders/missing', json={'name': 'A'}).status_code == 404
    assert client.get(f'/api/folders/{card}').status_code == 404
    library = client.post('/api/folders/characters', json={'name': 'Library'}).json()['id']
    gallery = client.post(f'/api/folders/{project}', json={'name': 'Gallery'}).json()['id']
    assert client.patch(f'/api/folders/{project}/{library}', json={'name': 'X'}).status_code == 404
    assert client.patch(f'/api/folders/characters/{gallery}', json={'name': 'X'}).status_code == 404
    assert client.patch(f'/api/folders/{other}/{gallery}', json={'name': 'X'}).status_code == 404
    assert client.patch(f'/api/folders/characters/{card}', json={'name': 'X'}).status_code == 404
    assert client.delete(f'/api/folders/characters/{card}').status_code == 404
    assert client.delete('/api/folders/characters/nope').status_code == 404
    assert client.post(f'/api/folders/characters/{gallery}/delete', json=delete_review([], [], [])).status_code == 404
    assert client.delete(f'/api/folders/characters/{library}').status_code == 200
    assert client.delete(f'/api/folders/characters/{library}').status_code == 404


def test_folder_membership_edge_cases(studio):
    client, session, assets = studio
    project = new_project(client)
    first = client.post('/api/folders/characters', json={'name': 'A'}).json()['id']
    assert client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': [first, first]}).status_code == 200
    assert client.get('/api/folders/characters').json()[0]['item_ids'] == [project]
    assert client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': ['missing']}).status_code == 400
    assert client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': [first, 'missing']}).status_code == 400
    assert client.get('/api/folders/characters').json()[0]['item_ids'] == [project]
    assert client.put(f'/api/folders/characters/items/{project}', json={}).status_code == 422
    assert client.put('/api/folders/characters/items/unknown', json={'folder_ids': []}).status_code == 404
    assert client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': [], 'extra': 1}).status_code == 422
    gallery = client.post(f'/api/folders/{project}', json={'name': 'G'}).json()['id']
    for asset_id, role in [('ref', 'character'), ('style', 'style'), ('gone', 'deleted'), ('misc', 'other')]:
        add_image(session, assets, asset_id, project, role)
        assert client.put(f'/api/folders/{project}/items/{asset_id}', json={'folder_ids': [gallery]}).status_code == 400
    assert client.put(f'/api/folders/{project}/items/{project}', json={'folder_ids': [gallery]}).status_code in (400, 404)
    assert client.get(f'/api/folders/{project}').json()[0]['item_ids'] == []


def test_folder_membership_remove_from_all_and_new_items_start_unfiled(studio):
    client, session, assets = studio
    project = new_project(client)
    one = client.post(f'/api/folders/{project}', json={'name': 'One'}).json()['id']
    two = client.post(f'/api/folders/{project}', json={'name': 'Two'}).json()['id']
    add_image(session, assets, 'a', project, 'finished')
    add_image(session, assets, 'b', project, 'source')
    assert client.put(f'/api/folders/{project}/items/a', json={'folder_ids': [one, two]}).status_code == 200
    assert client.put(f'/api/folders/{project}/items/b', json={'folder_ids': [two]}).status_code == 200
    assert client.put(f'/api/folders/{project}/items/a', json={'folder_ids': []}).status_code == 200
    members = {folder['id']: folder['item_ids'] for folder in client.get(f'/api/folders/{project}').json()}
    assert members == {one: [], two: ['b']}
    assert client.get(f'/api/projects/{project}').status_code == 200


def test_folder_deletion_review_rejects_malformed_partitions(studio):
    client, _, _ = studio
    first, second = new_project(client), new_project(client)
    folder = client.post('/api/folders/characters', json={'name': 'F'}).json()['id']
    client.put(f'/api/folders/characters/items/{first}', json={'folder_ids': [folder]})
    url = f'/api/folders/characters/{folder}/delete'
    assert client.post(url, json=delete_review([first], [first], [first])).status_code == 409
    assert client.post(url, json=delete_review([first], [], [])).status_code == 409
    assert client.post(url, json=delete_review([first], [first, second], [])).status_code == 409
    assert client.post(url, json=delete_review([first], [first], [second])).status_code == 409
    assert client.post(url, json=delete_review([], [first], [])).status_code == 409
    assert client.post(url, json={**delete_review([first], [first], []), 'extra': 1}).status_code == 422
    assert client.post(url, json={'expected_members': [first]}).status_code == 422
    assert [row['id'] for row in client.get('/api/projects/trash').json()] == []
    assert client.get('/api/folders/characters').json()[0]['item_ids'] == [first]


def test_empty_folder_deletion_review_succeeds(studio):
    client, _, _ = studio
    folder = client.post('/api/folders/characters', json={'name': 'Empty'}).json()['id']
    assert client.post(f'/api/folders/characters/{folder}/delete', json=delete_review([], [], [])).status_code == 200
    assert client.get('/api/folders/characters').json() == []


def test_character_folder_deletion_edge_cases(studio):
    client, session, _ = studio
    keep, trash, queued, in_flight = (new_project(client) for _ in range(4))
    folder = client.post('/api/folders/characters', json={'name': 'F'}).json()['id']
    other = client.post('/api/folders/characters', json={'name': 'O'}).json()['id']
    client.put(f'/api/folders/characters/items/{keep}', json={'folder_ids': [folder, other]})
    client.put(f'/api/folders/characters/items/{trash}', json={'folder_ids': [folder, other]})
    url = f'/api/folders/characters/{folder}/delete'
    review = delete_review([keep, trash], [trash], [keep], [keep, trash])
    assert client.post(url, json=review).status_code == 200
    by_id = {row['id']: row['item_ids'] for row in client.get('/api/folders/characters').json()}
    assert by_id == {other: [keep]}
    assert [row['id'] for row in client.get('/api/projects/trash').json()] == [trash]
    folder2 = client.post('/api/folders/characters', json={'name': 'Busy'}).json()['id']
    client.put(f'/api/folders/characters/items/{queued}', json={'folder_ids': [folder2]})
    client.put(f'/api/folders/characters/items/{in_flight}', json={'folder_ids': [folder2]})
    with session.begin() as s:
        s.add(Record(id='q', kind='run', project_id=queued, body={'status': 'queued'}))
        s.add(Record(id='f', kind='run', project_id=in_flight, body={'status': 'cancelled', 'worker_in_flight': True}))
    members = [queued, in_flight]
    url2 = f'/api/folders/characters/{folder2}/delete'
    assert client.post(url2, json=delete_review(members, [queued], [in_flight])).status_code == 409
    assert client.post(url2, json=delete_review(members, [in_flight], [queued])).status_code == 409
    assert client.post(url2, json=delete_review(members, [], members)).status_code == 200
    assert [row['id'] for row in client.get('/api/projects/trash').json()] == [trash]
    assert client.get(f'/api/projects/{queued}').status_code == 200


def test_character_folder_deletion_retaining_a_trashed_member_succeeds(studio):
    client, _, _ = studio
    project = new_project(client)
    folder = client.post('/api/folders/characters', json={'name': 'F'}).json()['id']
    client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': [folder]})
    client.delete(f'/api/projects/{project}')
    response = client.post(f'/api/folders/characters/{folder}/delete', json=delete_review([project], [], [project]))
    assert response.status_code == 200
    assert client.get('/api/folders/characters').json() == []
    assert [row['id'] for row in client.get('/api/projects/trash').json()] == [project]


def test_gallery_folder_deletion_blocked_batch_changes_nothing(studio):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'F'}).json()['id']
    for asset_id in ('free', 'used'):
        add_image(session, assets, asset_id, project)
        client.put(f'/api/folders/{project}/items/{asset_id}', json={'folder_ids': [folder]})
    with session.begin() as s:
        s.add(Record(id='r', kind='run', project_id=project, body={'status': 'completed', 'outputs': ['free'], 'selected': 'free', 'snapshot': {'references': [{'path': 'used.png'}]}}))
    review = delete_review(['free', 'used'], ['free', 'used'], [])
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 400
    with session() as s:
        assert s.get(Record, 'free').body['role'] == 'output'
        assert s.get(Record, 'r').body['outputs'] == ['free']
        assert s.get(Record, 'r').body['selected'] == 'free'
    assert (assets / 'free.png').exists() and (assets / 'used.png').exists()
    assert client.get(f'/api/folders/{project}').json()[0]['item_ids'] == ['free', 'used']


def test_gallery_folder_deletion_shared_path_and_cross_project_images(studio):
    client, session, assets = studio
    project, other = new_project(client), new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'F'}).json()['id']
    add_image(session, assets, 'one', project, path='same.png')
    add_image(session, assets, 'two', other, path='same.png', write=False)
    client.put(f'/api/folders/{project}/items/one', json={'folder_ids': [folder]})
    review = delete_review(['one'], ['one'], [])
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 400
    assert (assets / 'same.png').exists()
    with session.begin() as s:
        s.get(Record, 'two').body = {'role': 'deleted', 'path': 'same.png', 'name': 'two'}
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 200
    assert not (assets / 'same.png').exists()
    folder2 = client.post(f'/api/folders/{project}', json={'name': 'G'}).json()['id']
    add_image(session, assets, 'foreign', other)
    with session.begin() as s:
        s.get(Record, folder2).body = {'name': 'G', 'item_ids': ['foreign']}
    response = client.post(f'/api/folders/{project}/{folder2}/delete', json=delete_review(['foreign'], ['foreign'], []))
    assert response.status_code == 409
    assert (assets / 'foreign.png').exists()
    with session() as s:
        assert s.get(Record, 'foreign').body['role'] == 'output'


def test_gallery_folder_deletion_cleans_other_memberships_previews_and_multi_output_runs(studio):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'F'}).json()['id']
    other = client.post(f'/api/folders/{project}', json={'name': 'O'}).json()['id']
    for asset_id in ('gone', 'stays'):
        add_image(session, assets, asset_id, project)
    client.put(f'/api/folders/{project}/items/gone', json={'folder_ids': [folder, other]})
    client.put(f'/api/folders/{project}/items/stays', json={'folder_ids': [folder]})
    with session.begin() as s:
        s.add(Record(id='run', kind='run', project_id=project, body={'status': 'completed', 'outputs': ['gone', 'stays'], 'selected': 'stays', 'preview': 'p.png'}))
        s.add(Record(id='prev', kind='card_preview', project_id=project, body={'asset_id': 'gone'}))
        s.add(Record(id='prev2', kind='card_preview', project_id=project, body={'asset_id': 'stays'}))
    review = delete_review(['gone', 'stays'], ['gone'], ['stays'], ['gone'])
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 200
    assert client.get(f'/api/folders/{project}').json()[0]['item_ids'] == []
    with session() as s:
        run = s.get(Record, 'run').body
        assert run['outputs'] == ['stays'] and run['selected'] == 'stays' and run['preview'] == 'p.png'
        assert s.get(Record, 'prev') is None and s.get(Record, 'prev2') is not None
    assert not (assets / 'gone.png').exists() and (assets / 'stays.png').exists()


def test_gallery_folder_deletion_allows_finished_dependent_runs_and_blocks_all_pending_states(studio):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'F'}).json()['id']
    add_image(session, assets, 'image', project)
    client.put(f'/api/folders/{project}/items/image', json={'folder_ids': [folder]})
    review = delete_review(['image'], ['image'], [])
    with session.begin() as s:
        s.add(Record(id='parent', kind='run', project_id=project, body={'status': 'completed', 'outputs': ['image'], 'selected': 'image'}))
        s.add(Record(id='child', kind='run', project_id=project, body={'parent_run_id': 'parent', 'status': 'completed', 'worker_in_flight': True}))
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 400
    for status in ('queued', 'running', 'blocked'):
        with session.begin() as s:
            s.get(Record, 'child').body = {'parent_run_id': 'parent', 'status': status}
        assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 400
    with session.begin() as s:
        s.get(Record, 'child').body = {'parent_run_id': 'parent', 'status': 'failed'}
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code == 200


def test_deleted_folder_assets_cleanup_edge_cases(studio, tmp_path):
    client, session, assets = studio
    project = new_project(client)
    outside = tmp_path / 'outside.txt'
    outside.write_bytes(b'keep')
    main.cleanup_deleted_folder_assets()
    add_image(session, assets, 'missing-file', project, write=False)
    add_image(session, assets, 'traversal', project, path='../outside.txt', write=False)
    add_image(session, assets, 'referenced', project)
    add_image(session, assets, 'shared', project, path='shared.png')
    add_image(session, assets, 'live', project, path='shared.png', write=False)
    with session.begin() as s:
        for asset_id in ('missing-file', 'traversal', 'referenced', 'shared'):
            asset = s.get(Record, asset_id)
            asset.body = {**asset.body, 'role': 'deleted', 'folder_cleanup_pending': True}
        s.add(Record(id='old', kind='run', project_id=project, body={'status': 'completed', 'snapshot': {'references': [{'id': 'referenced'}]}}))
    main.cleanup_deleted_folder_assets()
    assert outside.read_bytes() == b'keep'
    assert (assets / 'referenced.png').exists() and (assets / 'shared.png').exists()
    with session() as s:
        assert 'folder_cleanup_pending' not in s.get(Record, 'missing-file').body
        assert s.get(Record, 'referenced').body['folder_cleanup_pending'] is True
        assert s.get(Record, 'shared').body['folder_cleanup_pending'] is True


def test_gallery_folders_are_isolated_per_character_and_survive_character_trash_cycles(studio):
    client, session, assets = studio
    first, second = new_project(client), new_project(client)
    folder = client.post(f'/api/folders/{first}', json={'name': 'Keep'}).json()['id']
    add_image(session, assets, 'img', first)
    client.put(f'/api/folders/{first}/items/img', json={'folder_ids': [folder]})
    assert client.get(f'/api/folders/{second}').json() == []
    client.delete(f'/api/projects/{first}')
    client.post(f'/api/projects/{first}/restore')
    assert client.get(f'/api/folders/{first}').json()[0]['item_ids'] == ['img']
    copy = client.post(f'/api/projects/{first}/duplicate', json={'name': 'Copy', 'include_references': True}).json()['id']
    assert client.get(f'/api/folders/{copy}').json() == []


def run_together(count, call):
    barrier = Barrier(count)
    def task(index):
        barrier.wait(5)
        return call(index)
    with ThreadPoolExecutor(max_workers=count) as pool:
        return [future.result(timeout=20) for future in [pool.submit(task, index) for index in range(count)]]


def widen_race(monkeypatch, name):
    original = getattr(main, name)
    def slow(*args, **kwargs):
        result = original(*args, **kwargs)
        time.sleep(0.1)
        return result
    monkeypatch.setattr(main, name, slow)


def test_concurrent_gallery_image_deletions_only_apply_once(studio, monkeypatch):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'Images'}).json()['id']
    (assets / 'image.png').write_bytes(b'image')
    with session.begin() as s:
        s.add(Record(id='image', kind='asset', project_id=project, body={'role': 'output', 'path': 'image.png', 'name': 'image'}))
        s.add(Record(id='run', kind='run', project_id=project, body={'status': 'completed', 'outputs': ['image'], 'selected': 'image'}))
    assert client.put(f'/api/folders/{project}/items/image', json={'folder_ids': [folder]}).status_code == 200
    widen_race(monkeypatch, 'delete_gallery_assets')
    codes = sorted(response.status_code for response in run_together(4, lambda _: client.delete('/api/assets/image')))
    assert codes == [200, 400, 400, 400]
    assert client.delete('/api/assets/image').status_code == 400
    assert client.get('/api/assets/image/file').status_code == 404
    assert not (assets / 'image.png').exists()
    assert client.get(f'/api/folders/{project}').json()[0]['item_ids'] == []
    with session() as s:
        assert s.get(Record, 'image').body['role'] == 'deleted'
        assert s.get(Record, 'run').body['outputs'] == []
        assert s.get(Record, 'run').body['selected'] is None


def test_concurrent_folder_creation_with_same_name_creates_one_folder(studio, monkeypatch):
    client, _, _ = studio
    widen_race(monkeypatch, 'folder_name_available')
    codes = sorted(r.status_code for r in run_together(4, lambda i: client.post('/api/folders/characters', json={'name': f'Same{" " * i}'.lower() if i % 2 else 'SAME'})))
    assert codes == [201, 400, 400, 400]
    assert len(client.get('/api/folders/characters').json()) == 1


def test_concurrent_rename_to_same_name_leaves_unique_names(studio, monkeypatch):
    client, _, _ = studio
    ids = [client.post('/api/folders/characters', json={'name': f'F{i}'}).json()['id'] for i in range(3)]
    widen_race(monkeypatch, 'folder_name_available')
    codes = sorted(r.status_code for r in run_together(3, lambda i: client.patch(f'/api/folders/characters/{ids[i]}', json={'name': 'Target'})))
    assert codes == [200, 400, 400]
    names = [folder['name'].casefold() for folder in client.get('/api/folders/characters').json()]
    assert len(names) == len(set(names))


def test_concurrent_memberships_for_different_items_do_not_lose_updates(studio, monkeypatch):
    client, _, _ = studio
    projects = [new_project(client) for _ in range(4)]
    folder = client.post('/api/folders/characters', json={'name': 'Shared'}).json()['id']
    widen_race(monkeypatch, 'scoped_folders')
    responses = run_together(4, lambda i: client.put(f'/api/folders/characters/items/{projects[i]}', json={'folder_ids': [folder]}))
    assert [r.status_code for r in responses] == [200] * 4
    assert sorted(client.get('/api/folders/characters').json()[0]['item_ids']) == sorted(projects)


def test_concurrent_rename_and_membership_change_keep_both_edits(studio, monkeypatch):
    client, _, _ = studio
    project = new_project(client)
    folder = client.post('/api/folders/characters', json={'name': 'Old'}).json()['id']
    widen_race(monkeypatch, 'scoped_folders')
    calls = [lambda: client.patch(f'/api/folders/characters/{folder}', json={'name': 'New'}),
             lambda: client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': [folder]})]
    assert [r.status_code for r in run_together(2, lambda i: calls[i]())] == [200, 200]
    result = client.get('/api/folders/characters').json()[0]
    assert result['name'] == 'New' and result['item_ids'] == [project]


def test_concurrent_membership_and_folder_delete_never_leave_orphans(studio, monkeypatch):
    client, _, _ = studio
    project = new_project(client)
    folder = client.post('/api/folders/characters', json={'name': 'Gone'}).json()['id']
    widen_race(monkeypatch, 'folder_by_id')
    calls = [lambda: client.delete(f'/api/folders/characters/{folder}'),
             lambda: client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': [folder]})]
    codes = [r.status_code for r in run_together(2, lambda i: calls[i]())]
    assert codes[0] == 200 and codes[1] in (200, 400)
    assert client.get('/api/folders/characters').json() == []
    assert client.get(f'/api/projects/{project}').status_code == 200


def test_concurrent_identical_character_folder_deletions_apply_once(studio):
    client, _, _ = studio
    project = new_project(client)
    folder = client.post('/api/folders/characters', json={'name': 'F'}).json()['id']
    client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': [folder]})
    url = f'/api/folders/characters/{folder}/delete'
    codes = sorted(r.status_code for r in run_together(3, lambda i: client.post(url, json=delete_review([project], [project], []))))
    assert codes == [200, 404, 404]
    assert [row['id'] for row in client.get('/api/projects/trash').json()] == [project]
    assert client.post(f'/api/projects/{project}/restore').status_code == 200


def test_membership_change_during_delete_review_makes_review_stale(studio, monkeypatch):
    client, _, _ = studio
    first, second = new_project(client), new_project(client)
    folder = client.post('/api/folders/characters', json={'name': 'F'}).json()['id']
    other = client.post('/api/folders/characters', json={'name': 'O'}).json()['id']
    client.put(f'/api/folders/characters/items/{first}', json={'folder_ids': [folder]})
    widen_race(monkeypatch, 'scoped_folders')
    review = delete_review([first], [first], [])
    calls = [lambda: client.post(f'/api/folders/characters/{folder}/delete', json=review),
             lambda: client.put(f'/api/folders/characters/items/{first}', json={'folder_ids': [folder, other]})]
    codes = [r.status_code for r in run_together(2, lambda i: calls[i]())]
    trash = [row['id'] for row in client.get('/api/projects/trash').json()]
    if codes[0] == 200:
        assert trash == [first]
        assert client.get(f'/api/projects/{second}').status_code == 200
        assert all(first not in f['item_ids'] for f in client.get('/api/folders/characters').json())
    else:
        assert codes == [409, 200] and trash == []
        assert client.get(f'/api/projects/{first}').status_code == 200
        assert client.get(f'/api/projects/{second}').status_code == 200


def test_character_folder_deletion_racing_with_run_submission_never_trashes_active_character(studio):
    client, session, _ = studio
    project = new_project(client)
    card = new_card(client, project)
    folder = client.post('/api/folders/characters', json={'name': 'F'}).json()['id']
    client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': [folder]})
    calls = [lambda: client.post(f'/api/folders/characters/{folder}/delete', json=delete_review([project], [project], [])),
             lambda: client.post(f'/api/projects/{project}/runs', json={'card_ids': [card]})]
    deletion, submission = run_together(2, lambda i: calls[i]())
    with session() as s:
        active = [r for r in records(s, 'run', project) if r.body.get('status') in service.ACTIVE]
    trashed = [row['id'] for row in client.get('/api/projects/trash').json()]
    assert not (trashed and active)
    assert (deletion.status_code, submission.status_code) in [(200, 400), (200, 404), (200, 409), (409, 201)]


def test_gallery_folder_deletion_blocked_while_worker_has_dependent_run_in_flight(studio, monkeypatch):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'F'}).json()['id']
    add_image(session, assets, 'image', project)
    client.put(f'/api/folders/{project}/items/image', json={'folder_ids': [folder]})
    with session.begin() as s:
        s.add(Record(id='parent', kind='run', project_id=project, body={'status': 'completed', 'outputs': ['image'], 'selected': 'image'}))
        s.add(Record(id='child', kind='run', project_id=project, body={'parent_run_id': 'parent', 'status': 'running', 'worker_in_flight': True}))
    review = delete_review(['image'], ['image'], [])
    for _ in range(3):
        codes = [r.status_code for r in run_together(3, lambda i: client.post(f'/api/folders/{project}/{folder}/delete', json=review))]
        assert codes == [400, 400, 400]
    assert (assets / 'image.png').exists()


def test_concurrent_gallery_deletions_and_cleanup_remove_file_once(studio):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'F'}).json()['id']
    add_image(session, assets, 'image', project)
    client.put(f'/api/folders/{project}/items/image', json={'folder_ids': [folder]})
    review = delete_review(['image'], ['image'], [])
    def call(index):
        if index == 0: return client.post(f'/api/folders/{project}/{folder}/delete', json=review).status_code
        main.cleanup_deleted_folder_assets()
        return 'cleanup'
    results = run_together(4, call)
    assert results.count(200) == 1 and all(r in (200, 404, 409, 'cleanup') for r in results)
    assert not (assets / 'image.png').exists()
    with session() as s:
        body = s.get(Record, 'image').body
        assert body['role'] == 'deleted' and 'folder_cleanup_pending' not in body


def test_concurrent_image_import_style_changes_keep_gallery_membership_consistent(studio, monkeypatch):
    client, session, assets = studio
    project = new_project(client)
    folders = [client.post(f'/api/folders/{project}', json={'name': f'F{i}'}).json()['id'] for i in range(2)]
    for asset_id in ('a', 'b'):
        add_image(session, assets, asset_id, project, 'source')
    widen_race(monkeypatch, 'scoped_folders')
    run_together(4, lambda i: client.put(f'/api/folders/{project}/items/{"ab"[i % 2]}', json={'folder_ids': [folders[(i // 2) % 2]]}))
    members = [m for folder in client.get(f'/api/folders/{project}').json() for m in folder['item_ids']]
    assert sorted(members) == ['a', 'b']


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
    assert client.put(card_api_path(client, card['id']), json={'title': 'Edited again', 'prompt': 'My prompt'}).json()['preset_source'] == source
    assert client.put(card_api_path(client, card['id']), json={'title': 'Edited', 'preset_source': {'preset_id': 'builtin:Pose', 'revision': 1}}).status_code == 400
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
    assert client.put(card_api_path(client, other['id']), json={**updated, 'base_version': 'stale'}).status_code == 409
    assert client.put(card_api_path(client, other['id']), json={**updated, 'saved_revision': 1}).status_code == 400
    assert client.put(card_api_path(client, other['id']), json=updated).json()['preset_source']['revision'] == 2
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
    refs = [source, *(upload(client, project, role) for role in ('character', 'style', 'composition', 'frame'))]
    monkeypatch.setattr(providers, 'generate', lambda *_: [image()])
    run = client.post(f'/api/projects/{project}/runs', json={'card_ids': [parent]}).json()[0]
    assert worker.tick()
    output = client.get(f'/api/projects/{project}').json()['runs'][0]['outputs'][0]
    client.post(card_api_path(client, parent, '/main-image'), json={'asset_id': output})
    client.post(card_api_path(client, parent, '/preview/clear'), json={'output_ids': [output]})
    before = client.get(f'/api/projects/{project}').json()

    for include in (True, False):
        response = client.post(f'/api/projects/{project}/duplicate', json={'name': ' Copy ', 'include_references': include})
        assert response.status_code == 201
        copy = client.get('/api/projects/' + response.json()['id']).json()
        assert copy['name'] == 'Copy' and copy['instructions'] == 'Keep markings'
        assert copy['runs'] == []
        assert len(copy['assets']) == (len(refs) if include else 0)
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
    assert client.post(f'/api/projects/{project}/cards/{card}/generate').status_code == 404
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


def test_idle_worker_does_not_lock_or_load_run_history(studio):
    _, session, _ = studio
    with session.begin() as s:
        s.add(Record(kind='run', body={'status': 'completed', 'snapshot': {'prompt': 'old'}}))
    statements = []
    with session() as s:
        engine = s.get_bind()
    event.listen(engine, 'before_cursor_execute', lambda conn, cursor, sql, *args: statements.append(sql))
    assert worker.tick() is False
    assert not any('BEGIN IMMEDIATE' in sql for sql in statements)
    assert not any('records.body' in sql.partition('FROM')[0] for sql in statements)


def test_compact_events_distinguish_progress_from_invalidations(studio, monkeypatch):
    client, session, _ = studio
    project = new_project(client)
    with session.begin() as s:
        s.add(Record(id='job', kind='run', project_id=project, body={
            'status': 'running', 'snapshot': {'prompt': 'not streamed'}, 'message': 'Started',
        }))

    class ConnectedRequest:
        async def is_disconnected(self):
            return False

    async def check_notifications():
        response = await event_routes.stream_events(session, project, ConnectedRequest(), compact=True)
        events = response.body_iterator
        assert await anext(events) == 'data: []\n\n'
        worker.change('job', percent=25, preview_version=1)
        assert json.loads((await anext(events)).removeprefix('data: ')) == {
            'progress': [{'id': 'job', 'message': 'Started', 'percent': 25, 'preview_version': 1}]}
        assert await anext(events) == ': heartbeat\n\n'
        worker.change('job', status='completed', outputs=['image'])
        assert await anext(events) == 'data: []\n\n'
        client.post(f'/api/projects/{project}/history/clear', json={'run_ids': ['job']})
        assert await anext(events) == 'data: []\n\n'
        await events.aclose()

    async def no_wait(_):
        pass
    monkeypatch.setattr(event_routes.asyncio, 'sleep', no_wait)
    asyncio.run(check_notifications())


def test_event_stream_notifies_clients_when_project_is_trashed(studio):
    client, _, _ = studio
    project = new_project(client)

    class ConnectedRequest:
        async def is_disconnected(self):
            return False

    response = asyncio.run(event_routes.stream_events(main.Session, project, ConnectedRequest()))
    assert client.delete(f'/api/projects/{project}').status_code == 200

    async def next_message():
        return await response.body_iterator.__anext__()

    assert asyncio.run(next_message()) == 'data: []\n\n'


def test_event_stream_notifies_clients_when_history_visibility_changes(studio):
    client, session, _ = studio
    project = new_project(client)
    with session.begin() as s:
        s.add(Record(id='history-run', kind='run', project_id=project, body={'status': 'completed'}))

    class ConnectedRequest:
        async def is_disconnected(self):
            return False

    async def check_notifications():
        response = await event_routes.stream_events(main.Session, project, ConnectedRequest())
        first = await response.body_iterator.__anext__()
        assert client.post(f'/api/projects/{project}/history/clear', json={'run_ids': ['history-run']}).status_code == 200
        second = await response.body_iterator.__anext__()
        assert first.startswith('data: ')
        assert second == first
        await response.body_iterator.aclose()

    asyncio.run(check_notifications())


def test_display_name_round_trip_and_legacy_writes(studio):
    client, _, _ = studio
    created = client.post('/api/projects', json={'name': 'Alexandra Smith', 'display_name': '  Alex   S  '}).json()
    path = '/api/projects/' + created['id']
    assert created['display_name'] == 'Alex S'
    assert client.get('/api/projects').json()[0]['display_name'] == 'Alex S'
    assert client.patch(path + '/name', json={'name': 'Alexandra'}).json()['display_name'] == 'Alex S'
    assert client.put(path, json={'name': 'Alexandra', 'instructions': 'Keep'}).json()['display_name'] == 'Alex S'
    assert client.patch(path + '/name', json={'name': 'Alexandra', 'display_name': 'a' * 30}).status_code == 200
    for invalid in ('a' * 31, 42):
        assert client.patch(path + '/name', json={'name': 'Alexandra', 'display_name': invalid}).status_code == 422
    assert client.get(path).json()['display_name'] == 'a' * 30
    assert client.patch(path + '/name', json={'name': 'Alexandra', 'display_name': '   '}).status_code == 200
    assert not client.get(path).json().get('display_name')


@pytest.mark.parametrize('route,options', [
    ('duplicate', {'include_references': False}), ('independent-variants', {}), ('linked-variants', {}),
])
def test_display_name_is_local_to_each_copy(studio, route, options):
    client, _, _ = studio
    source = client.post('/api/projects', json={'name': 'Source', 'display_name': 'Original'}).json()
    path = '/api/projects/' + source['id'] + '/' + route
    for alias in ({}, {'display_name': 'Winter'}):
        child = client.post(path, json={'name': 'Winter variant', **options, **alias}).json()
        assert client.get('/api/projects/' + child['id']).json().get('display_name') == alias.get('display_name')
    assert client.get('/api/projects/' + source['id']).json()['display_name'] == 'Original'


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
    real_copy = shutil.copyfileobj
    count = 0
    def fail_second(src, dst):
        nonlocal count
        count += 1
        real_copy(src, dst)
        if count == 2: raise OSError('copy failed')
    monkeypatch.setattr(shutil, 'copyfileobj', fail_second)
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



def test_retry_after_parent_output_deleted_reports_missing_result(studio):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post(f'/api/folders/{project}', json={'name': 'F'}).json()['id']
    add_image(session, assets, 'image', project)
    client.put(f'/api/folders/{project}/items/image', json={'folder_ids': [folder]})
    with session.begin() as s:
        s.add(Record(id='parent', kind='run', project_id=project, body={'status': 'completed', 'outputs': ['image'], 'selected': 'image'}))
        s.add(Record(id='child', kind='run', project_id=project, body={'parent_run_id': 'parent', 'status': 'cancelled'}))
    assert client.post(f'/api/folders/{project}/{folder}/delete', json=delete_review(['image'], ['image'], [])).status_code == 200
    response = client.post('/api/runs/child/retry')
    assert response.status_code == 409
    assert 'no remaining results' in response.json()['detail']
    with session() as s:
        assert s.get(Record, 'child').body['status'] == 'cancelled'

def test_membership_editor_rejects_stale_memberships(studio):
    client, session, assets = studio
    project = new_project(client)
    folder = client.post('/api/folders/characters', json={'name': 'F'}).json()['id']
    assert client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': [folder]}).status_code == 200
    response = client.put(f'/api/folders/characters/items/{project}', json={'folder_ids': [], 'expected_folder_ids': []})
    assert response.status_code == 409
    assert client.get('/api/folders/characters').json()[0]['item_ids'] == [project]


def test_linked_dependents_guard_removal_and_detach_preserves_work(studio):
    from app.linked_persistence import create

    client, session, assets = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    (assets / 'linked-ref.png').write_bytes(b'reference')
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='linked-ref', kind='asset', project_id=root,
                     body={'role': 'character', 'path': 'linked-ref.png', 'name': 'Reference'}))
        s.flush()
        child = create(s, root, 'Child').id
    marker = client.get(f'/api/projects/{child}').json()['marker']
    assert client.get(card_api_path(client, card, '/linked-dependents')).json()['dependents'] == [
        {'id': child, 'name': 'Child', 'marker': marker}]
    assert client.get('/api/assets/linked-ref/linked-dependents').json()['dependents'][0]['id'] == child
    assert client.delete(card_api_path(client, card)).status_code == 409
    assert client.delete('/api/assets/linked-ref/reference').status_code == 409
    assert client.delete(f'/api/projects/{root}').status_code == 409
    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    detached = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': version})
    assert detached.status_code == 200, detached.text
    copied = detached.json()['references']['linked-ref']
    with session() as s:
        copy = s.get(Record, copied)
        assert (assets / copy.body['path']).read_bytes() == b'reference'
    assert client.delete(card_api_path(client, card)).status_code == 200
    assert client.delete('/api/assets/linked-ref/reference').status_code == 200
    assert client.delete(f'/api/projects/{root}').status_code == 200


def test_linked_detachment_preserves_generation_reference_order(studio):
    from datetime import datetime

    client, session, assets = studio
    root = new_project(client)
    inherited_card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    inherited_bytes = b'inherited character image'
    local_bytes = b'local character image'
    (assets / 'inherited.png').write_bytes(inherited_bytes)
    (assets / 'local.png').write_bytes(local_bytes)
    with session.begin() as s:
        s.add(Record(id='inherited-ref', kind='asset', project_id=root,
                     body={'role': 'character', 'path': 'inherited.png'},
                     created=datetime(2020, 1, 3)))
        s.add(Record(id='local-ref', kind='asset', project_id=child,
                     body={'role': 'character', 'path': 'local.png'},
                     created=datetime(2020, 1, 2)))

    projected = client.get(f'/api/projects/{child}/linked-state').json()['card_ids'][inherited_card]

    def role_to_bytes(snapshot):
        return [(reference['role'], (assets / reference['path']).read_bytes())
                for reference in snapshot['references']]

    before_run = client.post(f'/api/projects/{child}/runs', json={'card_ids': [projected]})
    assert before_run.status_code == 201, before_run.text
    before = role_to_bytes(before_run.json()[0]['snapshot'])
    assert before == [('character1', inherited_bytes), ('character2', local_bytes)]

    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    detached = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': version})
    assert detached.status_code == 200, detached.text
    after_run = client.post(f'/api/projects/{child}/runs', json={'card_ids': [projected]})
    assert after_run.status_code == 201, after_run.text
    after = role_to_bytes(after_run.json()[0]['snapshot'])
    assert after == before


def test_linked_library_insertion_checks_version_and_preserves_inherited_graph(studio):
    from app.linked_persistence import create

    client, session, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Source'}).json()
    saved = client.post('/api/saved-cards', json={'card_id': card['id'], 'include_connection': False}).json()
    template = client.post('/api/card-templates', json={'project_id': root, 'name': 'Layout'}).json()
    detail = client.get(f"/api/card-templates/{template['id']}").json()
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
    state = client.get(f'/api/projects/{child}/linked-state').json()
    local = client.post(f'/api/projects/{child}/linked-cards', json={
        'title': 'Local', 'parent_id': state['card_ids'][card['id']], 'expected_version': state['version'],
    })
    assert local.status_code == 201, local.text
    saved_url = f"/api/projects/{child}/saved-cards/{saved['id']}"
    assert client.post(saved_url, json={'expected_version': state['version']}).status_code == 409
    state = client.get(f'/api/projects/{child}/linked-state').json()
    added = client.post(saved_url, json={'expected_version': state['version']})
    assert added.status_code == 201, added.text
    template_url = f"/api/projects/{child}/card-templates/{template['id']}"
    payload = {'revision': detail['revision'], 'card_ids': [detail['cards'][0]['id']], 'expected_version': state['version']}
    assert client.post(template_url, json=payload).status_code == 409
    payload['expected_version'] = client.get(f'/api/projects/{child}/linked-state').json()['version']
    applied = client.post(template_url, json=payload)
    assert applied.status_code == 201, applied.text
    cards = client.get(f'/api/projects/{child}').json()['cards']
    assert len(cards) == 4
    assert next(item for item in cards if item['id'] == local.json()['id'])['parent_id'] == state['card_ids'][card['id']]


def test_linked_batch_tags_are_local_atomic_and_versioned(studio):
    from app.linked_persistence import create

    client, session, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Source', 'tags': ['original']}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
        grandchild = create(s, child, 'Grandchild').id
    state = client.get(f'/api/projects/{child}/linked-state').json()
    local = client.post(f'/api/projects/{child}/linked-cards', json={'title': 'Local', 'expected_version': state['version']}).json()['id']
    state = client.get(f'/api/projects/{child}/linked-state').json()
    projected = state['card_ids'][source]
    url = f'/api/projects/{child}/cards/batch-tags'
    assert client.post(url, json={'card_ids': [projected, 'missing'], 'tag': 'new', 'expected_version': state['version']}).status_code == 400
    assert client.post(url, json={'card_ids': [projected, local], 'tag': 'new', 'expected_version': 'stale'}).status_code == 409
    result = client.post(url, json={'card_ids': [projected, local], 'tag': 'new', 'expected_version': state['version']})
    assert result.status_code == 200, result.text
    assert client.get(f'/api/projects/{root}').json()['cards'][0]['tags'] == ['original']
    assert [card['tags'] for card in client.get(f'/api/projects/{child}').json()['cards']] == [['original', 'new'], ['new']]
    assert [card['tags'] for card in client.get(f'/api/projects/{grandchild}').json()['cards']] == [['original', 'new'], ['new']]


def test_linked_generation_snapshots_resolved_values_for_local_card(studio):
    from app.linked_persistence import create

    client, session, assets = studio
    root = new_project(client)
    inherited = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    (assets / 'linked-gen.png').write_bytes(b'reference')
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='linked-gen', kind='asset', project_id=root,
                     body={'role': 'character', 'path': 'linked-gen.png', 'name': 'Reference'}))
        s.flush()
        child = create(s, root, 'Child').id
    state = client.get(f'/api/projects/{child}/linked-state').json()
    local = client.post(f'/api/projects/{child}/linked-cards', json={'title': 'Local', 'prompt': 'Pose',
                        'expected_version': state['version']}).json()['id']
    state = client.get(f'/api/projects/{child}/linked-state').json()
    projected = state['card_ids'][inherited]
    assert projected != inherited
    response = client.post(f'/api/projects/{child}/runs', json={'card_ids': [local]})
    assert response.status_code == 201, response.text
    run = response.json()[0]
    snap = run['snapshot']
    assert snap['project']['instructions'] == 'Keep markings'
    assert snap['card']['prompt'] == 'Pose'
    assert snap['cards'][projected]['prompt'] == 'Red'
    assert snap['references'][0]['id'] == 'linked-gen'
    assert client.patch(f'/api/projects/{root}/instructions', json={'instructions': 'Changed'}).status_code == 200
    with session() as s:
        stored = s.get(Record, run['id']).body['snapshot']
        assert stored == snap
    inherited_run = client.post(f'/api/projects/{child}/runs', json={'card_ids': [projected]})
    assert inherited_run.status_code == 201, inherited_run.text
    assert inherited_run.json()[0]['snapshot']['card']['prompt'] == 'Red'
    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    detached = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': version})
    assert detached.status_code == 200, detached.text
    assert detached.json()['cards'][inherited] == projected
    assert any(item['id'] == projected for item in client.get(f'/api/projects/{child}').json()['cards'])


def test_linked_source_guards_bulk_and_implicit_reference_removal(studio):
    from app.linked_persistence import create, read, replace_state

    client, session, assets = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    (assets / 'source.png').write_bytes(b'source')
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='linked-source', kind='asset', project_id=root,
                     body={'role': 'source', 'path': 'source.png', 'name': 'Source'}))
        s.flush()
        child = create(s, root, 'Child').id
        state = dict(s.get(Record, child).body['variant'])
        state['references'] = {'hidden': ['linked-source'], 'overrides': {}}
        replace_state(s, child, read(s, child).version, state)
    assert client.post(f'/api/projects/{root}/cards/batch-delete', json={'card_ids': [card]}).status_code == 409
    assert client.post(f'/api/projects/{root}/assets/batch-delete', json={'asset_ids': ['linked-source']}).status_code == 409
    image = io.BytesIO()
    Image.new('RGB', (2, 2), 'red').save(image, format='PNG')
    response = client.post(f'/api/projects/{root}/assets', data={'role': 'source'},
                           files={'file': ('replacement.png', image.getvalue(), 'image/png')})
    assert response.status_code == 409
    with session() as s:
        assert s.get(Record, 'linked-source').body['role'] == 'source'
        assert s.get(Record, card) is not None
        read(s, child)


def test_detach_migrates_descendant_history_without_changing_snapshots(studio):
    from app.linked_persistence import create

    client, session, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
        grandchild = create(s, child, 'Grandchild').id
    projected = client.get(f'/api/projects/{grandchild}/linked-state').json()['card_ids'][card]
    run = client.post(f'/api/projects/{grandchild}/runs', json={'card_ids': [projected]})
    assert run.status_code == 201, run.text
    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    result = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': version})
    assert result.status_code == 200, result.text
    after = client.get(f'/api/projects/{grandchild}').json()
    assert after['runs'][0]['card_id'] == after['cards'][0]['id']
    assert after['runs'][0]['snapshot'] == run.json()[0]['snapshot']


def test_linked_item_visibility_api_checks_versions(studio):
    from app.linked_persistence import create

    client, session, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
    state = client.get(f'/api/projects/{child}/linked-state').json()
    endpoint = f'/api/projects/{child}/linked-items/cards/visibility'
    response = client.post(endpoint, json={'origin_id': card, 'hidden': True, 'expected_version': state['version']})
    assert response.status_code == 200
    assert client.get(f'/api/projects/{child}/linked-state').json()['cards'] == []
    assert client.post(endpoint, json={'origin_id': card, 'hidden': False, 'expected_version': state['version']}).status_code == 409
    assert client.post(endpoint, json={'origin_id': card, 'hidden': False, 'expected_version': response.json()['version']}).status_code == 200
    assert len(client.get(f'/api/projects/{child}/linked-state').json()['cards']) == 1


def test_trashed_linked_child_still_protects_source(studio):
    from app.linked_persistence import create

    client, session, _ = studio
    root = new_project(client)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
    marker = client.get(f'/api/projects/{child}').json()['marker']
    assert client.delete(f'/api/projects/{child}').status_code == 200
    assert next(item for item in client.get('/api/projects').json() if item['id'] == root)['linked_children'] == 1
    assert client.get(f'/api/projects/{root}/linked-dependents').json()['dependents'] == [
        {'id': child, 'name': 'Child', 'marker': marker, 'trashed': True}]
    assert client.delete(f'/api/projects/{root}').status_code == 409
    assert client.post(f'/api/projects/{child}/restore').status_code == 200
    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    assert client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': version}).status_code == 200
    assert client.delete(f'/api/projects/{root}').status_code == 200


def test_reference_upload_checks_all_effective_limits_and_cleans_failed_file(studio):
    from app.linked_persistence import create, read

    client, session, assets = studio
    root = new_project(client)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
        for index in range(3):
            s.add(Record(id=f'local-ref-{index}', kind='asset', project_id=child,
                         body={'role': 'character', 'path': f'local-{index}.png', 'name': 'Reference'}))
    image = io.BytesIO()
    Image.new('RGB', (2, 2), 'red').save(image, format='PNG')
    before = set(assets.iterdir())
    response = client.post(f'/api/projects/{root}/assets', data={'role': 'character'},
                           files={'file': ('replacement.png', image.getvalue(), 'image/png')})
    assert response.status_code == 409
    assert set(assets.iterdir()) == before
    with session() as s:
        assert len(read(s, child).resolved.references) == 3
        assert not records(s, 'asset', root)


def test_local_upload_cannot_duplicate_inherited_singleton(studio):
    from app.linked_persistence import create

    client, session, assets = studio
    root = new_project(client)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='inherited-style', kind='asset', project_id=root,
                     body={'role': 'style', 'path': 'old.png', 'name': 'Style'}))
        s.flush()
        child = create(s, root, 'Child').id
    image = io.BytesIO()
    Image.new('RGB', (2, 2), 'red').save(image, format='PNG')
    response = client.post(f'/api/projects/{child}/assets', data={'role': 'style'},
                           files={'file': ('new.png', image.getvalue(), 'image/png')})
    assert response.status_code == 409
    assert not list(assets.iterdir())
    with session() as s:
        assert not records(s, 'asset', child)


def test_removing_sample_sources_protects_linked_children_and_run_files(studio):
    from app.linked_persistence import create

    client, session, assets = studio
    client.app.state.developer_mode = True
    status = client.get('/api/developer/sample-characters').json()
    result = client.post('/api/developer/sample-characters/toggle',
                         json={'action': 'seed', 'expected_version': status['version']})
    assert result.status_code == 200
    root = result.json()['project_ids'][0]
    (assets / 'sample-reference.png').write_bytes(b'reference')
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='sample-reference', kind='asset', project_id=root,
                     body={'role': 'character', 'path': 'sample-reference.png', 'name': 'Reference'}))
        s.flush()
        child = create(s, root, 'Child').id
    status = client.get('/api/developer/sample-characters').json()
    endpoint = '/api/developer/sample-characters/toggle'
    assert client.post(endpoint, json={'action': 'remove', 'expected_version': status['version']}).status_code == 409
    with session.begin() as s:
        s.add(Record(id='saved-run', kind='run', project_id=child, body={'status': 'complete',
              'snapshot': {'references': [{'id': 'sample-reference', 'path': 'sample-reference.png'}]}}))
    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    assert client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': version}).status_code == 200
    assert client.post(endpoint, json={'action': 'remove', 'expected_version': status['version']}).status_code == 200
    assert (assets / 'sample-reference.png').read_bytes() == b'reference'
    with session() as s:
        assert s.get(Record, child) is not None
        assert s.get(Record, 'saved-run').body['snapshot']['references'][0]['path'] == 'sample-reference.png'


def test_restoring_linked_child_rejects_missing_or_trashed_source(studio):
    from app.linked_persistence import create

    client, session, _ = studio
    root = new_project(client)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
    assert client.delete(f'/api/projects/{child}').status_code == 200
    # Simulate older/corrupted data created before the dependency guard existed.
    with session.begin() as s:
        source = s.get(Record, root)
        source.body = {**source.body, 'trashed_at': '2020-01-01T00:00:00Z'}
    assert client.post(f'/api/projects/{child}/restore').status_code == 409
    with session() as s:
        assert s.get(Record, child).body.get('trashed_at')
    assert client.post(f'/api/projects/{root}/restore').status_code == 200
    assert client.post(f'/api/projects/{child}/restore').status_code == 200


def test_source_card_edit_cannot_break_descendant_graph(studio):
    from app.linked_persistence import create, read, replace_state

    client, session, _ = studio
    root = new_project(client)
    a = client.post(f'/api/projects/{root}/cards', json={'title': 'A'}).json()['id']
    b = client.post(f'/api/projects/{root}/cards', json={'title': 'B'}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
        state = dict(s.get(Record, child).body['variant'])
        state['cards'] = {'hidden': [], 'overrides': {a: {'parent_id': {'mode': 'override', 'value': b}}}}
        replace_state(s, child, read(s, child).version, state)
    response = client.put(card_api_path(client, b), json={'title': 'B', 'parent_id': a})
    assert response.status_code == 409
    with session() as s:
        assert s.get(Record, b).body['parent_id'] is None
        assert read(s, child).resolved.cards[a]['parent_id'] == b


def test_existing_project_edit_routes_do_not_silently_discard_linked_instructions(studio):
    from app.linked_persistence import create, read

    client, session, _ = studio
    root = new_project(client)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
    assert client.patch(f'/api/projects/{child}/instructions', json={'instructions': 'My changes'}).status_code == 409
    assert client.put(f'/api/projects/{child}', json={'name': 'Child', 'instructions': 'My changes'}).status_code == 409
    with session() as s:
        assert read(s, child).resolved.fields['instructions'] == 'Keep markings'


def test_failed_reference_upload_removes_file_and_rolls_back(studio, monkeypatch):
    client, session, assets = studio
    root = new_project(client)
    image = io.BytesIO()
    Image.new('RGB', (2, 2), 'red').save(image, format='PNG')
    def fail(*args):
        raise RuntimeError('simulated database failure')
    monkeypatch.setattr(main, 'mark_project_edited', fail)
    response = client.post(f'/api/projects/{root}/assets', data={'role': 'style'},
                           files={'file': ('new.png', image.getvalue(), 'image/png')})
    assert response.status_code == 500
    assert not list(assets.iterdir())
    with session() as s:
        assert not records(s, 'asset', root)


def test_source_new_card_cannot_reference_hidden_parent_in_descendant(studio):
    from app.linked_persistence import create, read, set_item_hidden

    client, session, _ = studio
    root = new_project(client)
    parent = client.post(f'/api/projects/{root}/cards', json={'title': 'Hidden parent'}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
        set_item_hidden(s, child, read(s, child).version, 'cards', parent, hidden=True)
    response = client.post(f'/api/projects/{root}/cards', json={'title': 'New child', 'parent_id': parent})
    assert response.status_code == 409
    with session() as s:
        assert len(records(s, 'card', root)) == 1
        assert read(s, child).resolved.cards == {}


def test_preserve_individual_reference_keeps_children_linked_and_remaps_descendants(studio):
    from app.linked_persistence import create, read, set_item_hidden

    client, session, assets = studio
    root = new_project(client)
    (assets / 'preserve.png').write_bytes(b'reference')
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='preserve-ref', kind='asset', project_id=root,
                     body={'role': 'character', 'path': 'preserve.png', 'name': 'Reference'}))
        s.flush()
        child = create(s, root, 'Visible').id
        grandchild = create(s, child, 'Grandchild').id
        hidden_grandchild = create(s, child, 'Hidden grandchild').id
        set_item_hidden(s, hidden_grandchild, read(s, hidden_grandchild).version, 'references', 'preserve-ref', hidden=True)
        hidden = create(s, root, 'Hidden').id
        set_item_hidden(s, hidden, read(s, hidden).version, 'references', 'preserve-ref', hidden=True)
        s.add(Record(id='preserved-snapshot-run', kind='run', project_id=grandchild,
                     body={'status': 'complete', 'snapshot': {'references': [{'id': 'preserve-ref', 'path': 'preserve.png'}]}}))
    url = '/api/assets/preserve-ref/reference/preservation'
    preview = client.get(url)
    assert preview.status_code == 200, preview.text
    versions = preview.json()['versions']
    assert set(versions) == {root, child, grandchild, hidden_grandchild, hidden}
    endpoint = '/api/assets/preserve-ref/reference/preserve-and-remove'
    assert client.post(endpoint, json={'expected_versions': versions, 'confirmed': False}).status_code == 400
    stale = {**versions, root: 'stale'}
    assert client.post(endpoint, json={'expected_versions': stale, 'confirmed': True}).status_code == 409
    result = client.post(endpoint, json={'expected_versions': versions, 'confirmed': True})
    assert result.status_code == 200, result.text
    with session() as s:
        assert s.get(Record, 'preserve-ref').body['role'] == 'archived'
        assert s.get(Record, child).body['variant']['mode'] == 'linked'
        copied = read(s, child).resolved.references
        assert len(copied) == 1 and 'preserve-ref' not in copied
        new_id = next(iter(copied))
        assert (assets / copied[new_id]['path']).read_bytes() == b'reference'
        assert list(read(s, grandchild).resolved.references) == [new_id]
        assert read(s, hidden_grandchild).resolved.references == {}
        assert s.get(Record, hidden_grandchild).body['variant']['references']['hidden'] == [new_id]
        assert read(s, hidden).resolved.references == {}
        assert s.get(Record, hidden).body['variant']['references']['hidden'] == []
        assert s.get(Record, 'preserved-snapshot-run').body['snapshot']['references'][0]['path'] == 'preserve.png'
    assert (assets / 'preserve.png').read_bytes() == b'reference'


def test_preserve_reference_copy_failure_leaves_source_and_children_unchanged(studio):
    from app.linked_persistence import create, read

    client, session, assets = studio
    root = new_project(client)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='missing-reference', kind='asset', project_id=root,
                     body={'role': 'style', 'path': 'missing-reference.png', 'name': 'Missing'}))
        s.flush()
        child = create(s, root, 'Child').id
    endpoint = '/api/assets/missing-reference/reference/preserve-and-remove'
    versions = client.get('/api/assets/missing-reference/reference/preservation').json()['versions']
    response = client.post(endpoint, json={'expected_versions': versions, 'confirmed': True})
    assert response.status_code == 409
    assert not list(assets.iterdir())
    with session() as s:
        assert s.get(Record, 'missing-reference').body['role'] == 'style'
        assert 'missing-reference' in read(s, child).resolved.references


def test_preserve_reference_partial_copy_failure_rolls_back_every_child(studio, monkeypatch):
    from app import linked_lifecycle
    from app.linked_persistence import create, read

    client, session, assets = studio
    root = new_project(client)
    (assets / 'preserve-fail.png').write_bytes(b'reference')
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='preserve-fail', kind='asset', project_id=root,
                     body={'role': 'style', 'path': 'preserve-fail.png', 'name': 'Reference'}))
        s.flush()
        children = [create(s, root, name).id for name in ('One', 'Two')]
    versions = client.get('/api/assets/preserve-fail/reference/preservation').json()['versions']
    original = linked_lifecycle.shutil.copyfileobj
    attempts = []
    def fail_second(src, dst):
        attempts.append(1)
        if len(attempts) == 2:
            raise OSError('simulated copy failure')
        original(src, dst)
    monkeypatch.setattr(linked_lifecycle.shutil, 'copyfileobj', fail_second)
    result = client.post('/api/assets/preserve-fail/reference/preserve-and-remove',
                         json={'expected_versions': versions, 'confirmed': True})
    assert result.status_code == 409
    assert sorted(p.name for p in assets.iterdir()) == ['preserve-fail.png']
    with session() as s:
        assert s.get(Record, 'preserve-fail').body['role'] == 'style'
        for child in children:
            assert list(read(s, child).resolved.references) == ['preserve-fail']
            assert not records(s, 'asset', child)


def test_inherited_frame_is_usable_and_remapped_when_character_detaches(studio):
    from app.linked_persistence import create

    client, session, assets = studio
    root = new_project(client)
    Image.new('RGBA', (8, 8), (0, 0, 0, 0)).save(assets / 'frame.png')
    Image.new('RGBA', (8, 8), 'red').save(assets / 'output.png')
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='inherited-frame', kind='asset', project_id=root,
                     body={'role': 'frame', 'path': 'frame.png', 'name': 'Frame'}))
        s.flush()
        child = create(s, root, 'Child').id
        s.add(Record(id='child-output', kind='asset', project_id=child,
                     body={'role': 'output', 'path': 'output.png', 'name': 'Output'}))
    result = client.post('/api/assets/child-output/finish',
                         json={'size': 64, 'frame_width': 0, 'frame_id': 'inherited-frame'})
    assert result.status_code == 201, result.text
    finished = result.json()['id']
    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    detached = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': version})
    assert detached.status_code == 200, detached.text
    new_frame = detached.json()['references']['inherited-frame']
    with session() as s:
        assert s.get(Record, finished).body['finish']['frame_id'] == new_frame
        assert s.get(Record, new_frame).project_id == child
    assert client.delete('/api/assets/inherited-frame/reference').status_code == 200
    assert client.delete(f'/api/projects/{root}').status_code == 200


def test_hidden_inherited_frame_with_image_history_survives_removal(studio):
    from app.linked_persistence import create, read, set_item_hidden

    client, session, assets = studio
    root = new_project(client)
    Image.new('RGBA', (8, 8), (0, 0, 0, 0)).save(assets / 'historic-frame.png')
    Image.new('RGBA', (8, 8), 'red').save(assets / 'historic-output.png')
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='historic-frame', kind='asset', project_id=root,
                     body={'role': 'frame', 'path': 'historic-frame.png', 'name': 'Frame'}))
        s.flush()
        child = create(s, root, 'Child').id
        s.add(Record(id='historic-output', kind='asset', project_id=child,
                     body={'role': 'output', 'path': 'historic-output.png', 'name': 'Output'}))
    assert client.post('/api/assets/historic-output/finish',
                       json={'size': 64, 'frame_width': 0, 'frame_id': 'historic-frame'}).status_code == 201
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        version = read(s, child).version
        set_item_hidden(s, child, version, 'references', 'historic-frame', hidden=True)
    preview = client.get('/api/assets/historic-frame/reference/preservation').json()
    response = client.post('/api/assets/historic-frame/reference/preserve-and-remove',
                           json={'expected_versions': preview['versions'], 'confirmed': True})
    assert response.status_code == 200, response.text
    with session() as s:
        assert s.get(Record, 'historic-frame').body['role'] == 'archived'
        finished = next(a for a in records(s, 'asset', child) if a.body.get('role') == 'finished')
        frame = s.get(Record, finished.body['finish']['frame_id'])
        assert frame.project_id == child and frame.body['role'] == 'archived'
        assert (assets / frame.body['path']).read_bytes() == (assets / 'historic-frame.png').read_bytes()
    state = client.get(f'/api/projects/{child}/linked-state').json()
    assert client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': state['version']}).status_code == 200


def apply_instruction_patches(client, path, mode, ids):
    selection = {'mode': mode, 'patch_ids': ids}
    endpoint = path + '/instruction-patches'
    preview = client.post(endpoint + '/preview', json=selection).raise_for_status().json()
    result = client.post(endpoint + '/apply', json={
        **selection, 'confirmed': True, 'expected_version': preview['version'],
    }).raise_for_status().json()
    assert result['instructions'] == preview['after']
    assert result['provenance'] == preview['provenance']
    return preview


def test_instruction_patch_order_copy_and_live_updates(studio):
    client, _, _ = studio
    root = '/api/projects/' + new_project(client)
    client.post(root + '/cards', json={'title': 'Pose'}).raise_for_status()
    branch = '/api/projects/' + client.post(root + '/linked-variants', json={'name': 'Branch'}).json()['id']
    leaf = '/api/projects/' + client.post(branch + '/linked-variants', json={'name': 'Leaf'}).json()['id']
    copy = '/api/projects/' + client.post(root + '/linked-variants', json={'name': 'Copy'}).json()['id']
    library = '/api/instruction-patches'
    first, second = [client.post(library, json={'name': text, 'instructions': text}).json()['id']
                     for text in ('Warm', 'Cool')]
    preview = apply_instruction_patches(client, branch, 'live', [first, second])
    assert preview['overlap'] and preview['before'] == 'Keep markings'
    assert preview['after'] == 'Cool' and preview['provenance']['patch_id'] == second
    apply_instruction_patches(client, branch, 'live', [second, first])
    apply_instruction_patches(client, copy, 'copy', [first])
    state = client.get(branch + '/linked-state').json()
    assert state['instruction_patches'] == [second, first]
    assert client.get(leaf).json()['instructions'] == 'Warm'
    card = client.get(leaf).json()['cards'][0]['id']
    run = client.post(f'{leaf}/cards/{card}/generate').raise_for_status().json()[0]
    assert run['snapshot']['project']['instructions'] == 'Warm'
    update = {'name': 'Warm', 'instructions': 'Sunset', 'expected_revision': 1}
    client.put(f'{library}/{first}', json=update).raise_for_status()
    assert client.put(f'{library}/{first}', json=update).status_code == 409
    assert client.get(library).json()[0]['revision'] == 2
    detail = client.get(leaf).json()
    assert detail['instructions'] == 'Sunset'
    assert detail['runs'][0]['snapshot'] == run['snapshot']
    assert client.get(copy).json()['instructions'] == 'Warm'
    assert client.get(root).json()['instructions'] == 'Keep markings'
    field = branch + '/linked-fields/instructions'
    assert client.post(field, json={'action': 'freeze', 'expected_version': state['version']}).status_code == 409
    client.post(field, json={'action': 'freeze', 'expected_version': client.get(branch).json()['linked_version']}).raise_for_status()
    frozen = apply_instruction_patches(client, branch, 'live', [second])
    assert frozen['after'] == 'Sunset' and frozen['provenance']['mode'] == 'frozen'
    client.post(field, json={'action': 'override', 'value': '',
                             'expected_version': client.get(branch).json()['linked_version']}).raise_for_status()
    preview = apply_instruction_patches(client, branch, 'live', [second])
    assert preview['local_override'] and preview['after'] == ''
    assert client.get(leaf).json()['instructions'] == ''
    client.post(field, json={'action': 'reset', 'expected_version': client.get(branch).json()['linked_version']}).raise_for_status()
    assert client.get(leaf).json()['instructions'] == 'Cool'
    apply_instruction_patches(client, branch, 'live', [])
    assert client.get(leaf).json()['instructions'] == 'Keep markings'


def test_instruction_patch_review_binds_selection_revision_and_character(studio):
    client, _, _ = studio
    root = '/api/projects/' + new_project(client)
    branch = '/api/projects/' + client.post(root + '/linked-variants', json={'name': 'Branch'}).json()['id']
    endpoint = branch + '/instruction-patches'
    library = '/api/instruction-patches'
    assert client.post(library, json={'name': ' ', 'instructions': 'A'}).status_code == 422
    assert client.post(library, json={'name': 'A', 'instructions': '', 'cards': []}).status_code == 422
    key = client.post(library, json={'name': 'A', 'instructions': ''}).json()['id']
    selection = {'mode': 'live', 'patch_ids': [key]}
    assert client.post(root + '/instruction-patches/preview', json=selection).status_code == 409
    for ids, status in [([key, key], 422), ([], 422), (['missing'], 409), ([root.split('/')[-1]], 409)]:
        assert client.post(endpoint + '/preview', json={'mode': 'copy', 'patch_ids': ids}).status_code == status
    review = client.post(endpoint + '/preview', json=selection).json()
    assert review['after'] == '' and client.get(branch).json()['instructions'] == 'Keep markings'
    apply = {**selection, 'confirmed': True, 'expected_version': review['version']}
    assert client.post(endpoint + '/apply', json={**apply, 'confirmed': False}).status_code == 400
    assert client.post(endpoint + '/apply', json={**apply, 'mode': 'copy'}).status_code == 409
    client.put(f'{library}/{key}', json={'name': 'A', 'instructions': 'New', 'expected_revision': 1}).raise_for_status()
    assert client.post(endpoint + '/apply', json=apply).status_code == 409
    apply['expected_version'] = client.post(endpoint + '/preview', json=selection).json()['version']
    client.patch(root + '/instructions', json={'instructions': 'Edited parent'}).raise_for_status()
    assert client.post(endpoint + '/apply', json=apply).status_code == 409
    assert client.get(branch + '/linked-state').json()['instruction_patches'] == []


@pytest.mark.parametrize('snapshot', [False, True])
def test_live_instruction_patch_materializes_at_ownership_boundary(studio, snapshot):
    client, _, _ = studio
    root = '/api/projects/' + new_project(client)
    branch = '/api/projects/' + client.post(root + '/linked-variants', json={'name': 'Child'}).json()['id']
    library = '/api/instruction-patches'
    key = client.post(library, json={'name': 'Light', 'instructions': 'Dawn'}).json()['id']
    apply_instruction_patches(client, branch, 'live', [key])
    if snapshot:
        client.delete(branch).raise_for_status()
    else:
        client.post(branch + '/detach-linked', json={
            'expected_version': client.get(branch).json()['linked_version'],
        }).raise_for_status()
    client.put(f'{library}/{key}', json={'name': 'Light', 'instructions': 'Night', 'expected_revision': 1}).raise_for_status()
    if snapshot:
        review = client.get(branch + '/restore/preview').json()
        client.post(branch + '/restore/snapshot', json={
            'confirmed': True, 'expected_version': review['version'], 'folder_ids': [], 'tag_choices': {},
        }).raise_for_status()
    detail = client.get(branch).json()
    assert detail['instructions'] == 'Dawn'
    assert detail['variant']['mode'] == 'independent'
    assert client.get(library).json()[0]['instructions'] == 'Night'


def test_linked_profile_inherits_each_field_and_detaches_resolved_values(studio):
    client, _, _ = studio
    root = new_project(client)
    parent = f'/api/projects/{root}'
    assert client.patch(parent + '/instructions', json={'description': 'Courier', 'personality': 'Bold'}).is_success
    child = client.post(parent + '/linked-variants', json={'name': 'Child'}).json()['id']
    url = f'/api/projects/{child}'
    detail = client.get(url).json()
    assert detail['description'] == 'Courier' and detail['personality'] == 'Bold'
    assert client.post(url + '/linked-fields/personality', json={
        'expected_version': detail['linked_version'], 'action': 'override', 'value': 'Quiet'}).is_success
    assert client.patch(parent + '/instructions', json={'description': 'Pilot', 'personality': 'Curious'}).is_success
    detail = client.get(url).json()
    assert detail['description'] == 'Pilot' and detail['personality'] == 'Quiet'
    assert client.post(url + '/detach-linked', json={'expected_version': detail['linked_version']}).is_success
    detached = client.get(url).json()
    assert detached['description'] == 'Pilot' and detached['personality'] == 'Quiet'


def test_linked_api_creation_resolution_field_overrides_and_snapshots(studio):
    client, _, assets = studio
    root = new_project(client)
    source_card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    image = io.BytesIO()
    Image.new('RGB', (2, 2), 'red').save(image, format='PNG')
    ref = client.post(f'/api/projects/{root}/assets', data={'role': 'character'},
                      files={'file': ('ref.png', image.getvalue(), 'image/png')}).json()['id']
    child_response = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'})
    assert child_response.status_code == 201, child_response.text
    child = child_response.json()['id']
    grandchild = client.post(f'/api/projects/{child}/linked-variants', json={'name': 'Grandchild'}).json()['id']
    detail = client.get(f'/api/projects/{child}').json()
    assert detail['instructions'] == 'Keep markings'
    card = detail['cards'][0]
    assert card['linked']['origin_id'] == source_card and card['id'] != source_card
    assert detail['assets'][0]['id'] == ref and detail['assets'][0]['linked']['inherited']
    version = detail['linked_version']
    field_url = f'/api/projects/{child}/linked-fields/instructions'
    empty = client.post(field_url, json={'expected_version': version, 'action': 'override', 'value': ''})
    assert empty.status_code == 200 and empty.json()['value'] == ''
    assert client.post(field_url, json={'expected_version': version, 'action': 'reset'}).status_code == 409
    assert client.get(f'/api/projects/{grandchild}').json()['instructions'] == ''
    freeze = client.post(field_url, json={'expected_version': empty.json()['version'], 'action': 'freeze'})
    assert freeze.status_code == 200 and freeze.json()['provenance']['mode'] == 'frozen'
    assert client.patch(f'/api/projects/{root}/instructions', json={'instructions': 'Changed'}).status_code == 200
    current = client.get(f'/api/projects/{child}').json()
    assert current['instructions'] == ''
    clear_url = f'/api/projects/{child}/linked-overrides/clear'
    assert client.post(clear_url, json={'expected_version': current['linked_version'], 'confirmed': False}).status_code == 400
    assert client.post(clear_url, json={'expected_version': current['linked_version'], 'confirmed': True}).status_code == 200
    assert client.get(f'/api/projects/{grandchild}').json()['instructions'] == 'Changed'
    assert any(assets.iterdir())


def test_linked_api_card_override_create_edit_and_generate(studio):
    client, _, _ = studio
    root = new_project(client)
    origin = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    detail = client.get(f'/api/projects/{child}').json()
    inherited = detail['cards'][0]['id']
    url = f'/api/projects/{child}/linked-cards/{inherited}/fields/prompt'
    response = client.post(url, json={'expected_version': detail['linked_version'], 'action': 'override', 'value': ''})
    assert response.status_code == 200, response.text
    detail = client.get(f'/api/projects/{child}').json()
    assert detail['cards'][0]['prompt'] == ''
    assert detail['cards'][0]['linked']['provenance']['fields']['prompt']['mode'] == 'override'
    local = client.post(f'/api/projects/{child}/linked-cards',
                        json={'title': 'Pose', 'parent_id': inherited, 'expected_version': detail['linked_version']})
    assert local.status_code == 201, local.text
    local_id = local.json()['id']
    detail = client.get(f'/api/projects/{child}').json()
    assert next(c for c in detail['cards'] if c['id'] == local_id)['parent_id'] == inherited
    assert client.put(card_api_path(client, local_id), json={'title': 'Unsafe'}).status_code == 409
    update = client.put(f'/api/projects/{child}/linked-cards/{local_id}',
                        json={'title': 'New pose', 'parent_id': inherited, 'expected_version': detail['linked_version']})
    assert update.status_code == 200, update.text
    run = client.post(f'/api/projects/{child}/cards/{inherited}/generate')
    assert run.status_code == 201, run.text
    assert run.json()[0]['snapshot']['card']['prompt'] == ''
    assert client.get(f'/api/projects/{root}').json()['cards'][0]['id'] == origin
    detail = client.get(f'/api/projects/{child}').json()
    removed = client.post(f'/api/projects/{child}/linked-cards/{local_id}/remove',
                          json={'expected_version': detail['linked_version']})
    assert removed.status_code == 200, removed.text


def test_linked_reference_upload_and_removal_require_current_version(studio):
    client, _, assets = studio
    root = new_project(client)
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    version = client.get(f'/api/projects/{child}').json()['linked_version']
    image = io.BytesIO()
    Image.new('RGB', (2, 2), 'red').save(image, format='PNG')
    url = f'/api/projects/{child}/assets'
    assert client.post(url, data={'role': 'style'}, files={'file': ('ref.png', image.getvalue(), 'image/png')}).status_code == 409
    assert not list(assets.iterdir())
    uploaded = client.post(url, data={'role': 'style', 'expected_version': version},
                           files={'file': ('ref.png', image.getvalue(), 'image/png')})
    assert uploaded.status_code == 201, uploaded.text
    asset = uploaded.json()['id']
    assert client.delete(f'/api/assets/{asset}/reference').status_code == 409
    endpoint = f'/api/projects/{child}/linked-references/{asset}/remove'
    assert client.post(endpoint, json={'expected_version': version}).status_code == 409
    fresh = client.get(f'/api/projects/{child}').json()['linked_version']
    assert client.post(endpoint, json={'expected_version': fresh}).status_code == 200
    assert not [a for a in client.get(f'/api/projects/{child}').json()['assets'] if a['role'] == 'style']


def test_linked_card_freeze_reset_and_stale_changes(studio):
    client, _, _ = studio
    root = new_project(client)
    original = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    detail = client.get(f'/api/projects/{child}').json()
    projected = detail['cards'][0]['id']
    endpoint = f'/api/projects/{child}/linked-cards/{projected}/fields/prompt'
    frozen = client.post(endpoint, json={'expected_version': detail['linked_version'], 'action': 'freeze'})
    assert frozen.status_code == 200
    assert client.put(card_api_path(client, original), json={'title': 'Portrait', 'prompt': 'Blue'}).status_code == 200
    current = client.get(f'/api/projects/{child}').json()
    assert current['cards'][0]['prompt'] == 'Red'
    assert client.post(endpoint, json={'expected_version': frozen.json()['version'], 'action': 'reset'}).status_code == 409
    assert client.post(endpoint, json={'expected_version': current['linked_version'], 'action': 'reset'}).status_code == 200
    assert client.get(f'/api/projects/{child}').json()['cards'][0]['prompt'] == 'Blue'


def test_linked_api_detach_single_card_preserves_descendants_and_local_edges(studio):
    client, _, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    grandchild = client.post(f'/api/projects/{child}/linked-variants', json={'name': 'Grandchild'}).json()['id']
    before = client.get(f'/api/projects/{child}').json()
    projected = before['cards'][0]['id']
    response = client.post(f'/api/projects/{child}/linked-cards',
                           json={'title': 'Pose', 'parent_id': projected, 'expected_version': before['linked_version']})
    assert response.status_code == 201
    before = client.get(f'/api/projects/{child}').json()
    result = client.post(f'/api/projects/{child}/linked-cards/{projected}/detach',
                         json={'expected_version': before['linked_version']})
    assert result.status_code == 200, result.text
    current = client.get(f'/api/projects/{child}').json()
    materialized = next(c for c in current['cards'] if c['id'] == projected)
    assert not materialized['linked']['inherited']
    assert next(c for c in current['cards'] if c['title'] == 'Pose')['parent_id'] == projected
    assert client.put(card_api_path(client, source), json={'title': 'Portrait', 'prompt': 'Blue'}).status_code == 200
    assert next(c for c in client.get(f'/api/projects/{grandchild}').json()['cards'] if c['title'] == 'Portrait')['prompt'] == 'Red'


def test_single_card_detach_migrates_descendant_history(studio):
    client, _, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    grandchild = client.post(f'/api/projects/{child}/linked-variants', json={'name': 'Grandchild'}).json()['id']
    projected = client.get(f'/api/projects/{child}').json()['cards'][0]['id']
    assert projected != source
    descendant_card = client.get(f'/api/projects/{grandchild}').json()['cards'][0]['id']
    assert client.post(f'/api/projects/{grandchild}/cards/{descendant_card}/generate').status_code == 201
    detail = client.get(f'/api/projects/{child}').json()
    endpoint = f'/api/projects/{child}/linked-cards/{projected}/detach'
    assert client.post(endpoint, json={'expected_version': 'stale'}).status_code == 409
    assert client.post(endpoint, json={'expected_version': detail['linked_version']}).status_code == 200
    after = client.get(f'/api/projects/{child}').json()
    assert not after['cards'][0]['linked']['inherited']
    descendant = client.get(f'/api/projects/{grandchild}').json()
    assert descendant['runs'][0]['card_id'] == descendant['cards'][0]['id']


def test_linked_project_export_accepts_inherited_card_ids(studio):
    client, session, assets = studio
    root = new_project(client)
    client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'})
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    card_id = client.get(f'/api/projects/{child}').json()['cards'][0]['id']
    run = client.post(f'/api/projects/{child}/cards/{card_id}/generate').json()[0]
    Image.new('RGB', (4, 4), 'red').save(assets / 'generated.png')
    with session.begin() as s:
        row = s.get(Record, run['id'])
        row.body = {**row.body, 'status': 'completed', 'outputs': ['generated']}
        s.add(Record(id='generated', kind='asset', project_id=child,
                     body={'role': 'output', 'path': 'generated.png', 'name': 'Portrait', 'run_id': run['id']}))
    main = client.post(f'/api/projects/{child}/cards/{card_id}/main-image', json={'asset_id': 'generated'})
    assert main.status_code == 200
    assert client.get(f'/api/projects/{child}').json()['cards'][0]['main_image_id'] == 'generated'
    response = client.post(f'/api/projects/{child}/export', json={'card_options': {card_id: {'format': 'original'}}})
    assert response.status_code == 200, response.text
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert len(archive.namelist()) == 1
    cleared = client.post(f'/api/projects/{child}/cards/{card_id}/preview/clear', json={'output_ids': ['generated']})
    assert cleared.status_code == 200
    assert client.get(f'/api/projects/{child}').json()['cards'][0]['cleared_output_ids'] == ['generated']


def test_independent_variant_from_linked_source_copies_resolved_state(studio):
    client, _, assets = studio
    root = new_project(client)
    client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'})
    image = io.BytesIO()
    Image.new('RGB', (2, 2), 'red').save(image, format='PNG')
    assert client.post(f'/api/projects/{root}/assets', data={'role': 'character'},
                       files={'file': ('ref.png', image.getvalue(), 'image/png')}).status_code == 201
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    detail = client.get(f'/api/projects/{child}').json()
    projected = detail['cards'][0]['id']
    override = client.post(f'/api/projects/{child}/linked-cards/{projected}/fields/prompt',
                           json={'expected_version': detail['linked_version'], 'action': 'override', 'value': ''})
    assert override.status_code == 200
    independent = client.post(f'/api/projects/{child}/independent-variants', json={'name': 'Independent'})
    assert independent.status_code == 201, independent.text
    copied = client.get(f'/api/projects/{independent.json()["id"]}').json()
    assert copied['variant']['mode'] == 'independent'
    assert copied['instructions'] == 'Keep markings'
    assert copied['cards'][0]['prompt'] == ''
    assert copied['cards'][0]['id'] != projected
    assert len(copied['assets']) == 1 and (assets / copied['assets'][0]['path']).exists()
    assert client.patch(f'/api/projects/{root}/instructions', json={'instructions': 'Changed'}).status_code == 200
    assert client.get(f'/api/projects/{independent.json()["id"]}').json()['instructions'] == 'Keep markings'


def test_linked_inherited_card_editor_saves_atomically_without_freezing_unchanged_fields(studio):
    client, _, _ = studio
    root = new_project(client)
    original = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    before = client.get(f'/api/projects/{child}').json()
    card = before['cards'][0]
    result = client.put(f'/api/projects/{child}/linked-cards/{card["id"]}',
                        json={'title': 'Portrait', 'prompt': '', 'expected_version': before['linked_version']})
    assert result.status_code == 200, result.text
    assert client.put(card_api_path(client, original), json={'title': 'Changed', 'prompt': 'Blue'}).status_code == 200
    current = client.get(f'/api/projects/{child}').json()['cards'][0]
    assert current['title'] == 'Changed' and current['prompt'] == ''


def test_source_card_preservation_keeps_linked_descendants_and_history(studio):
    from app.linked_persistence import read, set_item_hidden

    client, session, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    grandchild = client.post(f'/api/projects/{child}/linked-variants', json={'name': 'Grandchild'}).json()['id']
    hidden = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Hidden'}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        set_item_hidden(s, hidden, read(s, hidden).version, 'cards', source, hidden=True)
    detail = client.get(f'/api/projects/{child}').json()
    projected = detail['cards'][0]['id']
    override = client.post(f'/api/projects/{child}/linked-cards/{projected}/fields/prompt',
                           json={'action': 'override', 'value': '', 'expected_version': detail['linked_version']})
    assert override.status_code == 200
    grand = client.get(f'/api/projects/{grandchild}').json()['cards'][0]['id']
    run = client.post(f'/api/projects/{grandchild}/cards/{grand}/generate').json()[0]
    preview = client.get(card_api_path(client, source, '/preservation'))
    assert preview.status_code == 200
    versions = preview.json()['versions']
    endpoint = card_api_path(client, source, '/preserve-and-remove')
    assert client.post(endpoint, json={'expected_versions': versions, 'confirmed': False}).status_code == 400
    assert client.post(endpoint, json={'expected_versions': {**versions, root: 'stale'}, 'confirmed': True}).status_code == 409
    result = client.post(endpoint, json={'expected_versions': versions, 'confirmed': True})
    assert result.status_code == 200, result.text
    assert client.get(f'/api/projects/{root}').json()['cards'] == []
    preserved = client.get(f'/api/projects/{child}').json()
    assert preserved['variant']['mode'] == 'linked'
    assert preserved['cards'][0]['id'] == projected and preserved['cards'][0]['prompt'] == ''
    descendant = client.get(f'/api/projects/{grandchild}').json()
    assert descendant['runs'][0]['card_id'] == descendant['cards'][0]['id']
    assert descendant['runs'][0]['snapshot'] == run['snapshot']
    assert client.get(f'/api/projects/{hidden}').json()['cards'] == []


def test_source_card_preservation_rejects_source_graph_dependencies(studio):
    client, _, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Parent'}).json()['id']
    client.post(f'/api/projects/{root}/cards', json={'title': 'Dependent', 'parent_id': source})
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    versions = client.get(card_api_path(client, source, '/preservation')).json()['versions']
    result = client.post(card_api_path(client, source, '/preserve-and-remove'), json={'expected_versions': versions, 'confirmed': True})
    assert result.status_code == 409
    assert len(client.get(f'/api/projects/{root}').json()['cards']) == 2
    assert len(client.get(f'/api/projects/{child}').json()['cards']) == 2


def test_source_card_preservation_archives_hidden_overrides(studio):
    from app.linked_persistence import read, replace_state, set_item_hidden

    client, session, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'}).json()['id']
    hidden = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Hidden'}).json()['id']
    visible = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Visible'}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        state = dict(s.get(Record, hidden).body['variant'])
        state['cards'] = {'hidden': [], 'overrides': {source: {'prompt': {'mode': 'override', 'value': 'Mine'}}}}
        version = replace_state(s, hidden, read(s, hidden).version, state).version
        set_item_hidden(s, hidden, version, 'cards', source, hidden=True)
    versions = client.get(card_api_path(client, source, '/preservation')).json()['versions']
    response = client.post(card_api_path(client, source, '/preserve-and-remove'), json={'expected_versions': versions, 'confirmed': True})
    assert response.status_code == 200, response.text
    assert client.get(f'/api/projects/{root}').json()['cards'] == []
    result = client.get(f'/api/projects/{visible}').json()
    assert not result['cards'][0]['linked']['inherited']
    result = client.get(f'/api/projects/{hidden}').json()
    assert not result['cards'] and result['archived_cards'][0]['prompt'] == 'Mine'


def test_duplicate_linked_character_copies_resolved_state_and_optional_references(studio):
    client, _, assets = studio
    root = new_project(client)
    client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Red'})
    image = io.BytesIO()
    Image.new('RGB', (2, 2), 'red').save(image, format='PNG')
    assert client.post(f'/api/projects/{root}/assets', data={'role': 'character'},
                       files={'file': ('ref.png', image.getvalue(), 'image/png')}).status_code == 201
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    detail = client.get(f'/api/projects/{child}').json()
    projected = detail['cards'][0]['id']
    assert client.post(f'/api/projects/{child}/linked-cards/{projected}/fields/prompt',
                       json={'action': 'override', 'value': '', 'expected_version': detail['linked_version']}).status_code == 200
    for include in (False, True):
        response = client.post(f'/api/projects/{child}/duplicate', json={'name': f'Copy {include}', 'include_references': include})
        assert response.status_code == 201, response.text
        copy = client.get(f'/api/projects/{response.json()["id"]}').json()
        assert 'variant' not in copy and copy['instructions'] == 'Keep markings'
        assert copy['cards'][0]['prompt'] == '' and copy['cards'][0]['id'] != projected
        assert len(copy['assets']) == int(include)
        if include: assert (assets / copy['assets'][0]['path']).exists()
    assert client.patch(f'/api/projects/{root}/instructions', json={'instructions': 'Changed'}).status_code == 200
    assert client.get(f'/api/projects/{response.json()["id"]}').json()['instructions'] == 'Keep markings'


def test_detach_preserves_hidden_inherited_frame_history(studio):
    from app.linked_persistence import read, set_item_hidden

    client, session, assets = studio
    root = new_project(client)
    Image.new('RGBA', (8, 8), (0, 0, 0, 0)).save(assets / 'hidden-frame.png')
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='hidden-frame', kind='asset', project_id=root,
                     body={'role': 'frame', 'path': 'hidden-frame.png', 'name': 'Frame'}))
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        set_item_hidden(s, child, read(s, child).version, 'references', 'hidden-frame', hidden=True)
        s.add(Record(id='finished-history', kind='asset', project_id=child,
                     body={'role': 'finished', 'path': 'unused.png', 'name': 'Token', 'finish': {'frame_id': 'hidden-frame'}}))
    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    result = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': version})
    assert result.status_code == 200, result.text
    with session() as s:
        mapped = s.get(Record, 'finished-history').body['finish']['frame_id']
        frame = s.get(Record, mapped)
        assert mapped != 'hidden-frame' and frame.project_id == child and frame.body['role'] == 'archived'
        assert (assets / frame.body['path']).read_bytes() == (assets / 'hidden-frame.png').read_bytes()


def test_reference_removal_supports_per_branch_preserve_or_remove(studio):
    from app.linked_persistence import read, set_item_hidden

    client, session, assets = studio
    root = new_project(client)
    (assets / 'choice.png').write_bytes(b'reference')
    with session.begin() as s:
        s.add(Record(id='choice-ref', kind='asset', project_id=root,
                     body={'role': 'character', 'path': 'choice.png', 'name': 'Reference'}))
    keep = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Keep'}).json()['id']
    remove = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Remove'}).json()['id']
    grandchild = client.post(f'/api/projects/{remove}/linked-variants', json={'name': 'Hidden'}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        set_item_hidden(s, grandchild, read(s, grandchild).version, 'references', 'choice-ref', hidden=True)
    preview = client.get('/api/assets/choice-ref/reference/preservation').json()
    assert {item['id'] for item in preview['branches']} == {keep, remove}
    endpoint = '/api/assets/choice-ref/reference/preserve-and-remove'
    assert client.post(endpoint, json={'expected_versions': preview['versions'], 'confirmed': True,
                                     'choices': {keep: 'preserve'}}).status_code == 409
    result = client.post(endpoint, json={'expected_versions': preview['versions'], 'confirmed': True,
                                         'choices': {keep: 'preserve', remove: 'remove'}})
    assert result.status_code == 200, result.text
    with session() as s:
        assert len(read(s, keep).resolved.references) == 1
        assert not read(s, remove).resolved.references
        assert not read(s, grandchild).resolved.references
        assert s.get(Record, grandchild).body['variant']['references']['hidden'] == []


def test_hidden_frame_detachment_failure_leaves_linked_character_unchanged(studio):
    from app.linked_persistence import read, set_item_hidden

    client, session, assets = studio
    root = new_project(client)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='missing-hidden-frame', kind='asset', project_id=root,
                     body={'role': 'frame', 'path': 'missing.png', 'name': 'Frame'}))
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        set_item_hidden(s, child, read(s, child).version, 'references', 'missing-hidden-frame', hidden=True)
        s.add(Record(id='history-image', kind='asset', project_id=child,
                     body={'role': 'finished', 'path': 'output.png', 'name': 'Token', 'finish': {'frame_id': 'missing-hidden-frame'}}))
    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    result = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': version})
    assert result.status_code == 409
    assert not list(assets.iterdir())
    with session() as s:
        assert s.get(Record, child).body['variant']['mode'] == 'linked'
        assert s.get(Record, 'history-image').body['finish']['frame_id'] == 'missing-hidden-frame'


def test_bulk_character_trash_review_and_apply_routes(studio):
    client, session, _ = studio
    source = new_project(client)
    response = client.post(f'/api/projects/{source}/linked-variants', json={'name': 'Child'})
    assert response.status_code == 201, response.text
    child = response.json()['id']
    response = client.post('/api/projects/bulk-trash/preview', json={'project_ids': [source]})
    assert response.status_code == 200, response.text
    preview = response.json()
    assert [item['id'] for item in preview['boundary']] == [child]
    assert {item['id']: item['marker'] for item in preview['affected']} == {
        key: client.get(f'/api/projects/{key}').json()['marker'] for key in (source, child)}
    assert client.post('/api/projects/bulk-trash/apply', json={
        'project_ids': [source], 'expected_version': preview['version'],
        'detach_ids': [child], 'confirmed': True, 'unexpected': True,
    }).status_code == 422
    response = client.post('/api/projects/bulk-trash/apply', json={
        'project_ids': [source], 'expected_version': preview['version'],
        'detach_ids': [child], 'confirmed': True,
    })
    assert response.status_code == 200, response.text
    with session() as s:
        assert s.get(Record, source).body['trashed_at']
        assert s.get(Record, child).body['variant']['mode'] == 'independent'


def test_bulk_character_trash_folder_review_is_atomic_and_checks_membership(studio):
    client, session, _ = studio
    source = new_project(client)
    child = client.post(f'/api/projects/{source}/linked-variants', json={'name': 'Child'}).json()['id']
    with session.begin() as s:
        s.add(Record(id='folder', kind='character_folder',
                     body={'name': 'Folder', 'item_ids': [source, child]}))
    folder = {'folder_id': 'folder', 'expected_members': [source, child], 'expected_shared': [],
              'delete_item_ids': [source], 'retain_item_ids': [child]}
    review = client.post('/api/projects/bulk-trash/preview',
                         json={'project_ids': [source], 'folder_review': folder})
    assert review.status_code == 200, review.text
    payload = {'project_ids': [source], 'folder_review': folder, 'confirmed': True,
               'expected_version': review.json()['version'], 'detach_ids': [child]}
    with session.begin() as s:
        row = s.get(Record, 'folder')
        row.body = {**row.body, 'item_ids': [source]}
    assert client.post('/api/projects/bulk-trash/apply', json=payload).status_code == 409
    with session() as s:
        assert not s.get(Record, source).body.get('trashed_at')
        assert s.get(Record, child).body['variant']['mode'] == 'linked'
        assert s.get(Record, 'folder')
    with session.begin() as s:
        row = s.get(Record, 'folder')
        row.body = {**row.body, 'item_ids': [source, child]}
    review = client.post('/api/projects/bulk-trash/preview',
                         json={'project_ids': [source], 'folder_review': folder})
    payload['expected_version'] = review.json()['version']
    response = client.post('/api/projects/bulk-trash/apply', json=payload)
    assert response.status_code == 200, response.text
    with session() as s:
        assert s.get(Record, source).body.get('trashed_at')
        assert s.get(Record, child).body['variant']['mode'] == 'independent'
        assert s.get(Record, 'folder') is None


def test_bulk_character_trash_preview_blocks_missing_inherited_reference(studio):
    client, session, _ = studio
    source = new_project(client)
    with session.begin() as s:
        s.add(Record(id='missing-reference', kind='asset', project_id=source,
                     body={'role': 'character', 'path': 'missing.png'}))
    child = client.post(f'/api/projects/{source}/linked-variants', json={'name': 'Child'}).json()['id']
    response = client.post('/api/projects/bulk-trash/preview', json={'project_ids': [source]})
    assert response.status_code == 200
    assert response.json()['blockers'] == [
        {'id': child, 'name': 'Child', 'reason': 'missing_reference'},
    ]
    preview = response.json()
    response = client.post('/api/projects/bulk-trash/apply', json={
        'project_ids': [source], 'expected_version': preview['version'],
        'detach_ids': [child], 'confirmed': True,
    })
    assert response.status_code == 409
    with session() as s:
        assert not s.get(Record, source).body.get('trashed_at')
        assert s.get(Record, child).body['variant']['mode'] == 'linked'


def test_bulk_character_trash_restore_trashed_child_after_source(studio):
    client, session, _ = studio
    source = new_project(client)
    child = client.post(f'/api/projects/{source}/linked-variants', json={'name': 'Child'}).json()['id']
    assert client.delete(f'/api/projects/{child}').status_code == 200
    review = client.post('/api/projects/bulk-trash/preview', json={'project_ids': [source]}).json()
    assert not review['blockers'] and review['boundary'] == []
    response = client.post('/api/projects/bulk-trash/apply', json={
        'project_ids': [source], 'expected_version': review['version'],
        'detach_ids': [], 'confirmed': True,
    })
    assert response.status_code == 200, response.text
    assert client.post(f'/api/projects/{child}/restore').status_code == 409
    assert client.post(f'/api/projects/{source}/restore').status_code == 200
    assert client.post(f'/api/projects/{child}/restore').status_code == 200
    with session() as s:
        assert s.get(Record, child).body['variant']['parent_id'] == source



def test_single_and_folder_character_trash_capture_linked_snapshots(studio):
    client, session, _ = studio
    source = new_project(client)
    first = client.post(f'/api/projects/{source}/linked-variants', json={'name': 'First'}).json()['id']
    second = client.post(f'/api/projects/{source}/linked-variants', json={'name': 'Second'}).json()['id']
    folder = client.post('/api/folders/characters', json={'name': 'Folder'}).json()['id']
    assert client.put(f'/api/folders/characters/items/{second}', json={'folder_ids': [folder]}).status_code == 200
    assert client.delete(f'/api/projects/{first}').status_code == 200
    assert client.post(f'/api/folders/characters/{folder}/delete',
                       json=delete_review([second], [second], [])).status_code == 200
    with session() as s:
        assert s.get(Record, 'recovery-' + first).body['project']['id'] == first
        snapshot = s.get(Record, 'recovery-' + second).body
        assert snapshot['project']['id'] == second
        assert snapshot['character_folder_ids'] == [folder]


def test_source_chain_recovery_routes_require_review_and_restore_in_place(studio):
    client, session, _ = studio
    source = new_project(client)
    child = client.post(f'/api/projects/{source}/linked-variants', json={'name': 'Child'}).json()['id']
    review = client.post('/api/projects/bulk-trash/preview', json={'project_ids': [source, child]}).json()
    response = client.post('/api/projects/bulk-trash/apply', json={
        'project_ids': [source, child], 'expected_version': review['version'],
        'detach_ids': [], 'confirmed': True})
    assert response.status_code == 200, response.text
    preview = client.get(f'/api/projects/{child}/restore/source-chain/preview')
    assert preview.status_code == 200, preview.text
    recovery = client.get(f'/api/projects/{child}/restore/preview').json()
    assert recovery['source_chain'] == preview.json()['source_chain']
    markers = {item['id']: item['marker'] for item in review['selected']}
    assert recovery['character']['marker'] == markers[child]
    assert {item['id']: item['marker'] for item in recovery['source_chain']} == markers
    payload = {'expected_version': preview.json()['version'], 'folder_ids': [], 'confirmed': True}
    assert client.post(f'/api/projects/{child}/restore/source-chain', json=payload).status_code == 200
    with session() as s:
        assert not s.get(Record, source).body.get('trashed_at')
        assert not s.get(Record, child).body.get('trashed_at')
        assert s.get(Record, child).body['variant']['parent_id'] == source


def test_character_tags_lifecycle(studio):
    client, _, _ = studio
    key = new_project(client)
    path = '/api/character-tags'

    def read():
        return client.get(path).json()

    def assign(names):
        return client.put(path + '/assignments', json=dict(
            project_id=key, names=names, version=read()['version']))

    original = client.get('/api/projects').json()
    empty = read()
    for bad in ['', 'a\nb', '😀' * 41]:
        assert assign(['valid', bad]).status_code == 422
        assert read() == empty
    result = assign([' Healer ', 'healer', 'Mage']).json()
    assert result == read()
    healer, mage = result['tags']
    assert healer['name'] == 'healer'
    assert client.get('/api/projects').json() == original
    assert client.put(path + '/assignments', json=dict(
        project_id=key, names=[], version=empty['version'])).status_code == 409
    assert assign([]).json()['tags'][0]['members'] == []
    assign(['healer', 'mage'])
    project = '/api/projects/' + key
    assert client.post(project + '/duplicate', json=dict(name='Copy', include_references=False)).is_success
    assert read()['tags'][0]['members'] == [key]
    assert client.delete(project).is_success
    assert read()['tags'][0]['trashed'] == 1
    url = path + '/' + mage['id']
    rename = dict(version=read()['version'], name='HEALER')
    assert client.patch(url, json=rename).status_code == 409
    assert client.patch(url, json=dict(**rename, merge_into=healer['id'])).is_success
    assert read()['tags'] == [dict(healer, trashed=1)]
    url = path + '/' + healer['id']
    assert client.patch(url, json=dict(version=read()['version'], name='Medic')).is_success
    assert client.post(project + '/restore').is_success
    assert read()['tags'] == [dict(healer, name='medic')]
    assert client.request('DELETE', url, json=dict(version=read()['version'])).is_success
    assert read() == empty
