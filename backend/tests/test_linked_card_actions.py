import pytest

from test_project_lifecycle import new_project
from test_project_lifecycle import studio as studio
from app.domain import CardIn
from app.linked_persistence import create


def content(card):
    return {key: card[key] for key in CardIn.model_fields if key in card}


def family(client, session):
    root = new_project(client)
    parent = client.post(f'/api/projects/{root}/cards', json={'title': 'Parent'}).json()
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Inherited', 'prompt': 'Source', 'parent_id': parent['id']}).json()
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
        grandchild = create(s, child, 'Grandchild').id
    return root, child, grandchild, source


@pytest.mark.parametrize('fields', [
    pytest.param({}, id='studio-provider'),
    pytest.param({'provider': 'comfyui'}, id='explicit-provider'),
    pytest.param({'provider': 'comfyui', 'parameters': {'seed': 42}}, id='explicit-parameters'),
])
def test_linked_card_creation_uses_comfyui_defaults_through_submission(studio, fields):
    client, session, _ = studio
    _, child, _, _ = family(client, session)
    workflow = client.post('/api/workflows', json={
        'name': 'Local', 'graph': {'1': {'class_type': 'Text', 'inputs': {'text': '', 'seed': 1}}},
        'mappings': {'prompt': ['1', 'text'], 'param:seed': ['1', 'seed']}, 'outputs': ['1'],
    }).json()['id']
    config = client.get('/api/settings').json()
    config.update(new_card_provider='comfyui', comfyui_workflow=workflow, comfyui_url='http://localhost:8188')
    assert client.put('/api/settings', json=config).is_success

    project = f'/api/projects/{child}'
    version = client.get(project).json()['linked_version']
    created = client.post(f'{project}/linked-cards', json={
        'title': 'Portrait', 'prompt': 'Ink wash', 'expected_version': version, **fields,
    })
    assert created.status_code == 201, created.text
    card = created.json()
    assert 'expected_version' not in card
    run = client.post(f'{project}/runs', json={'card_ids': [card['id']]})
    assert run.status_code == 201, run.text
    snapshot = run.json()[0]['snapshot']
    assert snapshot['provider'] == card['provider'] == 'comfyui'
    assert snapshot['workflow']['id'] == workflow
    assert snapshot['card']['parameters'] == card['parameters'] == fields.get('parameters', {})


def test_linked_saved_draft_apply_and_revision(request):
    client, session, _ = request.getfixturevalue('studio')
    root, child, grandchild, source = family(client, session)
    detail = client.get(f'/api/projects/{child}').json()
    card = detail['cards'][1]
    data = {**content(card), 'prompt': 'Child draft'}
    payload = {'project_id': child, 'card_id': card['id'], 'expected_version': detail['linked_version'],
               'base_card_version': card['edit_version'], 'card': data, 'include_connection': True}
    assert client.post('/api/saved-cards/drafts', json={**payload, 'expected_version': 'stale'}).status_code == 409
    assert client.get('/api/saved-cards').json() == []
    saved = client.post('/api/saved-cards/drafts', json=payload)
    assert saved.status_code == 201, saved.text
    assert saved.json()['connection_metadata']['parent_card']['id'] == card['parent_id']
    current = client.get(f'/api/projects/{child}').json()
    changed = current['cards'][1]
    assert changed['prompt'] == 'Child draft' and changed['saved_source']['revision'] == 1
    assert client.get(f'/api/projects/{root}').json()['cards'][1]['prompt'] == 'Source'
    assert client.get(f'/api/projects/{grandchild}').json()['cards'][1]['prompt'] == 'Child draft'
    revision = {'project_id': child, 'card_id': changed['id'], 'expected_version': current['linked_version'],
                'base_card_version': changed['edit_version'], 'card': {**content(changed), 'prompt': 'Revised'},
                'include_connection': True, 'base_revision': 1, 'source_revision': 1}
    revised = client.put('/api/saved-cards/' + saved.json()['id'], json=revision)
    assert revised.status_code == 200, revised.text
    assert client.put('/api/saved-cards/' + saved.json()['id'], json=revision).status_code == 409
    current = client.get(f'/api/projects/{child}').json()
    changed = current['cards'][1]
    assert changed['saved_source']['revision'] == 2 and changed['prompt'] == 'Revised'
    apply = {**content(changed), 'prompt': 'Child draft', 'expected_version': current['linked_version'],
             'base_version': changed['edit_version'], 'saved_revision': 1}
    result = client.put(f"/api/projects/{child}/linked-cards/{changed['id']}", json=apply)
    assert result.status_code == 200, result.text
    assert client.get(f'/api/projects/{child}').json()['cards'][1]['saved_source']['revision'] == 1
    assert client.get(f'/api/projects/{root}').json()['cards'][1]['id'] == source['id']


def test_linked_save_as_named_copy_keeps_card_title(request):
    client, session, _ = request.getfixturevalue('studio')
    _, child, _, _ = family(client, session)
    detail = client.get(f'/api/projects/{child}').json()
    card = detail['cards'][1]
    result = client.post('/api/saved-cards/drafts', json={
        'project_id': child, 'card_id': card['id'], 'expected_version': detail['linked_version'],
        'base_card_version': card['edit_version'], 'card': content(card),
        'saved_title': 'Library name', 'include_connection': False,
    })
    assert result.status_code == 201, result.text
    assert result.json()['card']['title'] == 'Library name'
    assert client.get(f'/api/projects/{child}').json()['cards'][1]['title'] == 'Inherited'


def test_linked_preset_update_is_versioned_and_local(request):
    client, session, _ = request.getfixturevalue('studio')
    preset = client.post('/api/primitive-presets', json={'title': 'Original', 'prompt': 'Old'}).json()
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Original', 'prompt': 'Old',
        'preset_source': {'preset_id': preset['id'], 'revision': 1}}).json()
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
        grandchild = create(s, child, 'Grandchild').id
    assert client.put('/api/primitive-presets/' + preset['id'], json={'title': 'Next', 'prompt': 'Next', 'base_revision': 1}).status_code == 200
    detail = client.get(f'/api/projects/{child}').json()
    target = f"/api/projects/{child}/linked-cards/{detail['cards'][0]['id']}/preset-update"
    review = client.get(target)
    assert review.status_code == 200, review.text
    preview = review.json()
    payload = {'base_version': preview['base_version'], 'preset_version': preview['preset_version'],
               'target_revision': 2, 'selected': ['field:prompt']}
    assert client.post(target, json={**payload, 'base_version': 'stale'}).status_code == 409
    applied = client.post(target, json=payload)
    assert applied.status_code == 200, applied.text
    assert client.post(target, json=payload).status_code == 409
    assert client.get(f'/api/projects/{root}').json()['cards'][0]['prompt'] == 'Old'
    current = client.get(f'/api/projects/{child}').json()['cards'][0]
    assert current['prompt'] == 'Next' and current['preset_source']['revision'] == 2
    assert client.get(f'/api/projects/{grandchild}').json()['cards'][0]['prompt'] == 'Next'
    assert card['preset_source']['revision'] == 1


def test_linked_local_card_can_save_and_update_preset(request):
    client, session, _ = request.getfixturevalue('studio')
    root, child, _, _ = family(client, session)
    preset = client.post('/api/primitive-presets', json={'title': 'Original', 'prompt': 'Old'}).json()
    state = client.get(f'/api/projects/{child}/linked-state').json()
    created = client.post(f'/api/projects/{child}/linked-cards', json={
        'title': 'Original', 'prompt': 'Old', 'preset_source': {'preset_id': preset['id'], 'revision': 1},
        'expected_version': state['version'],
    })
    assert created.status_code == 201, created.text
    card_id = created.json()['id']
    assert client.put('/api/primitive-presets/' + preset['id'], json={'title': 'Next', 'prompt': 'Next', 'base_revision': 1}).status_code == 200
    url = f'/api/projects/{child}/linked-cards/{card_id}/preset-update'
    preview = client.get(url).json()
    applied = client.post(url, json={'base_version': preview['base_version'], 'preset_version': preview['preset_version'],
                                     'target_revision': 2, 'selected': ['field:prompt']})
    assert applied.status_code == 200, applied.text
    current = client.get(f'/api/projects/{child}').json()
    local = next(card for card in current['cards'] if card['id'] == card_id)
    assert local['prompt'] == 'Next' and local['preset_source']['revision'] == 2
    saved = client.post('/api/saved-cards/drafts', json={
        'project_id': child, 'card_id': card_id, 'expected_version': current['linked_version'],
        'base_card_version': local['edit_version'], 'card': {**content(local), 'prompt': 'Local work'},
    })
    assert saved.status_code == 201, saved.text
    assert next(card for card in client.get(f'/api/projects/{child}').json()['cards'] if card['id'] == card_id)['prompt'] == 'Local work'
    assert len(client.get(f'/api/projects/{root}').json()['cards']) == 2
