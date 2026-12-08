from test_project_lifecycle import new_project, new_card
from test_project_lifecycle import studio as studio
from app.linked_persistence import create


def family(client, session):
    root = new_project(client)
    source = new_card(client, root, title='Inherited')
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
    return root, source, child


def test_linked_batch_export_delete_and_restore(request):
    client, session, _ = request.getfixturevalue('studio')
    root, source, child = family(client, session)
    state = client.get(f'/api/projects/{child}/linked-state').json()
    projected = state['card_ids'][source]
    local = client.post(f'/api/projects/{child}/linked-cards', json={
        'title': 'Local', 'parent_id': projected, 'expected_version': state['version'],
    }).json()['id']
    detail = client.get(f'/api/projects/{child}').json()
    ids = [projected, local]
    versions = {card['id']: card['edit_version'] for card in detail['cards']}
    url = f'/api/projects/{child}/cards/batch-export-options'
    options = {'format': 'webp', 'max_width': 640, 'max_height': 640, 'quality': 70, 'lossless': True, 'background': '#445566'}
    payload = {'card_ids': ids, 'export_options': options, 'base_versions': versions, 'expected_version': detail['linked_version']}
    assert client.post(url, json={**payload, 'expected_version': 'stale'}).status_code == 409
    assert client.post(url, json={**payload, 'base_versions': {**versions, local: 'stale'}}).status_code == 409
    response = client.post(url, json=payload)
    assert response.status_code == 200, response.text
    assert all(card['export_options'] == options for card in client.get(f'/api/projects/{child}').json()['cards'])
    assert client.get(f'/api/projects/{root}').json()['cards'][0]['export_options'] is None
    state = client.get(f'/api/projects/{child}/linked-state').json()
    delete = f'/api/projects/{child}/cards/batch-delete'
    assert client.post(delete, json={'card_ids': [projected], 'expected_version': state['version']}).status_code == 400
    result = client.post(delete, json={'card_ids': ids, 'expected_version': state['version']})
    assert result.status_code == 200, result.text
    detail = client.get(f'/api/projects/{child}').json()
    assert detail['cards'] == []
    assert [card['id'] for card in detail['archived_cards']] == [local]
    assert client.get(f'/api/projects/{root}').json()['cards'][0]['id'] == source
    state = client.get(f'/api/projects/{child}/linked-state').json()
    restored = client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
        'origin_id': source, 'hidden': False, 'expected_version': state['version'],
    })
    assert restored.status_code == 200, restored.text
    assert client.get(f'/api/projects/{child}').json()['cards'][0]['export_options'] == options


def test_linked_batch_delete_rejects_descendant_overrides(request):
    client, session, _ = request.getfixturevalue('studio')
    _, source, child = family(client, session)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        grandchild = create(s, child, 'Grandchild').id
    state = client.get(f'/api/projects/{grandchild}/linked-state').json()
    projected = state['card_ids'][source]
    override = client.post(f'/api/projects/{grandchild}/linked-cards/{projected}/fields/title', json={
        'expected_version': state['version'], 'action': 'override', 'value': 'Grandchild work',
    })
    assert override.status_code == 200, override.text
    state = client.get(f'/api/projects/{child}/linked-state').json()
    result = client.post(f'/api/projects/{child}/cards/batch-delete', json={
        'card_ids': [state['card_ids'][source]], 'expected_version': state['version'],
    })
    assert result.status_code == 409
    assert client.get(f'/api/projects/{child}').json()['cards'][0]['title'] == 'Inherited'
    assert client.get(f'/api/projects/{grandchild}').json()['cards'][0]['title'] == 'Grandchild work'


def test_linked_batch_library_review_and_template(request):
    client, session, _ = request.getfixturevalue('studio')
    root, parent, child = family(client, session)
    leaf = new_card(client, root, title='Leaf', parent_id=parent)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        grandchild = create(s, child, 'Grandchild').id
    detail = client.get(f'/api/projects/{child}').json()
    cards = detail['cards']
    decisions = [{'card_id': card['id'], 'action': 'new', 'base_card_version': card['edit_version'],
                  'source': None, 'latest_revision': None, 'source_archived': False} for card in cards]
    url = f'/api/projects/{child}/cards/batch-save-review'
    payload = {'decisions': decisions, 'include_connection': True, 'expected_version': detail['linked_version']}
    assert client.post(url, json={**payload, 'expected_version': 'stale'}).status_code == 409
    assert client.get('/api/saved-cards').json() == []
    result = client.post(url, json=payload)
    assert result.status_code == 200, result.text
    assert result.json() == {'new': 2, 'revision': 0, 'skip': 0}
    saved = client.get('/api/saved-cards').json()
    assert saved[1]['connection_metadata']['parent_card']['id'] == cards[0]['id']
    current = client.get(f'/api/projects/{child}').json()
    assert all(card.get('saved_source') for card in current['cards'])
    assert all(not card.get('saved_source') for card in client.get(f'/api/projects/{root}').json()['cards'])
    assert all(card.get('saved_source') for card in client.get(f'/api/projects/{grandchild}').json()['cards'])
    template = client.post(f'/api/projects/{child}/cards/batch-template', json={
        'card_ids': [current['cards'][1]['id']], 'name': 'Complete', 'parent_policy': 'include', 'expected_version': current['linked_version'],
    })
    assert template.status_code == 201, template.text
    assert template.json()['card_count'] == 2
    detail = client.get(f"/api/card-templates/{template.json()['id']}").json()
    assert detail['cards'][1]['parent_id'] == detail['cards'][0]['id']
    assert {parent, leaf} == {card['id'] for card in client.get(f'/api/projects/{root}').json()['cards']}


def test_linked_batch_review_revision_is_local_and_stale_review_rolls_back(request):
    client, session, _ = request.getfixturevalue('studio')
    root, source, child = family(client, session)
    detail = client.get(f'/api/projects/{child}').json()
    card = detail['cards'][0]
    url = f'/api/projects/{child}/cards/batch-save-review'
    decision = {'card_id': card['id'], 'action': 'new', 'base_card_version': card['edit_version'],
                'source': None, 'latest_revision': None, 'source_archived': False}
    response = client.post(url, json={'decisions': [decision], 'include_connection': False, 'expected_version': detail['linked_version']})
    assert response.status_code == 200, response.text
    detail = client.get(f'/api/projects/{child}').json()
    card = detail['cards'][0]
    edit = client.post(f"/api/projects/{child}/linked-cards/{card['id']}/fields/prompt", json={
        'expected_version': detail['linked_version'], 'action': 'override', 'value': 'Branch edit',
    })
    assert edit.status_code == 200, edit.text
    detail = client.get(f'/api/projects/{child}').json()
    card = detail['cards'][0]
    decision = {'card_id': card['id'], 'action': 'revision', 'base_card_version': card['edit_version'],
                'source': card['saved_source'], 'latest_revision': 1, 'source_archived': False}
    payload = {'decisions': [decision], 'include_connection': False, 'expected_version': detail['linked_version']}
    assert client.post(url, json={**payload, 'decisions': [{**decision, 'latest_revision': 999}]}).status_code == 409
    result = client.post(url, json=payload)
    assert result.status_code == 200, result.text
    updated = client.get(f'/api/projects/{child}').json()['cards'][0]
    assert updated['saved_source']['revision'] == 2
    assert client.get('/api/saved-cards/' + updated['saved_source']['saved_card_id']).json()['card']['prompt'] == 'Branch edit'
    source_card = client.get(f'/api/projects/{root}').json()['cards'][0]
    assert source_card['id'] == source and not source_card.get('saved_source')
    assert client.post(url, json=payload).status_code == 409
