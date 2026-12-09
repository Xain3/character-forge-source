from card_routes import card_api_path
from test_project_lifecycle import new_project
from test_project_lifecycle import studio as studio
from app.db import Record
from app.linked_persistence import projected_card_id


def make_hidden(client):
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Source'}).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    grandchild = client.post(f'/api/projects/{child}/linked-variants', json={'name': 'Grandchild'}).json()['id']
    detail = client.get(f'/api/projects/{child}').json()
    projected = detail['cards'][0]['id']
    grand_id = client.get(f'/api/projects/{grandchild}').json()['cards'][0]['id']
    run = client.post(f'/api/projects/{grandchild}/cards/{grand_id}/generate')
    assert run.status_code == 201, run.text
    for field, action, value in [('prompt', 'override', ''), ('title', 'freeze', None)]:
        version = client.get(f'/api/projects/{child}/linked-state').json()['version']
        payload = {'expected_version': version, 'action': action}
        if action == 'override': payload['value'] = value
        result = client.post(f'/api/projects/{child}/linked-cards/{projected}/fields/{field}', json=payload)
        assert result.status_code == 200, result.text
    state = client.get(f'/api/projects/{child}/linked-state').json()
    assert client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
        'origin_id': source, 'hidden': True, 'expected_version': state['version'],
    }).status_code == 200
    return root, child, grandchild, source, projected, run.json()[0]


def test_detach_keeps_hidden_card_and_descendant_history(request):
    client, _, _ = request.getfixturevalue('studio')
    root, child, grandchild, source, projected, run = make_hidden(client)
    state = client.get(f'/api/projects/{child}/linked-state').json()
    result = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': state['version']})
    assert result.status_code == 200, result.text
    child_data = client.get(f'/api/projects/{child}').json()
    assert not child_data['cards'] and child_data['archived_cards'][0]['id'] == projected
    assert child_data['archived_cards'][0]['title'] == 'Portrait' and child_data['archived_cards'][0]['prompt'] == ''
    assert client.post(f'/api/projects/{child}/archived-cards/{projected}/restore').status_code == 200
    grand = client.get(f'/api/projects/{grandchild}').json()
    assert grand['cards'][0]['prompt'] == '' and grand['runs'][0]['card_id'] == grand['cards'][0]['id']
    assert grand['runs'][0]['snapshot'] == run['snapshot']
    assert client.get(f'/api/projects/{root}').json()['cards'][0]['id'] == source


def test_source_removal_keeps_hidden_card_and_history_for_restore(request):
    client, _, _ = request.getfixturevalue('studio')
    root, child, grandchild, source, projected, run = make_hidden(client)
    current_source = client.get(f'/api/projects/{root}').json()['cards'][0]
    changed = client.put(card_api_path(client, source), json={'title': 'Changed source', 'prompt': 'New source',
                         'base_version': current_source['edit_version']})
    assert changed.status_code == 200, changed.text
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    response = client.post(card_api_path(client, source, '/preserve-and-remove'), json={'expected_versions': preview['versions'], 'confirmed': True})
    assert response.status_code == 200, response.text
    detail = client.get(f'/api/projects/{child}').json()
    assert not detail['cards'] and detail['archived_cards'][0]['id'] == projected
    assert detail['archived_cards'][0]['prompt'] == '' and detail['archived_cards'][0]['title'] == 'Portrait'
    restore = client.post(f'/api/projects/{child}/archived-cards/{projected}/restore', json={
        'expected_version': detail['linked_version'], 'base_version': detail['archived_cards'][0]['edit_version'],
    })
    assert restore.status_code == 200, restore.text
    grand = client.get(f'/api/projects/{grandchild}').json()
    assert grand['runs'][0]['card_id'] == grand['cards'][0]['id'] and grand['cards'][0]['prompt'] == ''
    assert grand['runs'][0]['snapshot'] == run['snapshot']
    assert client.get(f'/api/projects/{root}').json()['cards'] == []


def test_hidden_card_collision_rolls_back_source_removal(request):
    client, session, _ = request.getfixturevalue('studio')
    root, child, _, source, projected, _ = make_hidden(client)
    visible = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Visible'}).json()['id']
    with session.begin() as s:
        s.add(Record(id=projected, kind='other', project_id=child, body={}))
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    result = client.post(card_api_path(client, source, '/preserve-and-remove'), json={'expected_versions': preview['versions'], 'confirmed': True})
    assert result.status_code == 409
    assert client.get(f'/api/projects/{root}').json()['cards'][0]['id'] == source
    assert client.get(f'/api/projects/{visible}').json()['cards'][0]['linked']['inherited']
    with session() as s:
        state = s.get(Record, child).body['variant']['cards']
        assert source in state['hidden'] and state['overrides'][source]['prompt']['value'] == ''
        assert s.get(Record, projected_card_id(child, source)).kind == 'other'


def test_visible_parent_detach_or_source_removal_keeps_hidden_descendant_history(request):
    client, _, _ = request.getfixturevalue('studio')
    for action in ('detach', 'remove'):
        root = new_project(client)
        origin = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Source'}).json()['id']
        child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
        grandchild = client.post(f'/api/projects/{child}/linked-variants', json={'name': 'Grandchild'}).json()['id']
        grand = client.get(f'/api/projects/{grandchild}').json()
        grand_id = grand['cards'][0]['id']
        run = client.post(f'/api/projects/{grandchild}/cards/{grand_id}/generate').json()[0]
        version = grand['linked_version']
        version = client.post(f'/api/projects/{grandchild}/linked-cards/{grand_id}/fields/prompt', json={
            'expected_version': version, 'action': 'override', 'value': 'Grandchild work',
        }).json()['version']
        assert client.post(f'/api/projects/{grandchild}/linked-items/cards/visibility', json={
            'expected_version': version, 'origin_id': origin, 'hidden': True,
        }).status_code == 200
        if action == 'detach':
            child_version = client.get(f'/api/projects/{child}/linked-state').json()['version']
            result = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': child_version})
        else:
            preview = client.get(card_api_path(client, origin, '/preservation')).json()
            result = client.post(card_api_path(client, origin, '/preserve-and-remove'), json={'expected_versions': preview['versions'], 'confirmed': True})
        assert result.status_code == 200, result.text
        state = client.get(f'/api/projects/{grandchild}/linked-state').json()
        assert len(state['hidden']['cards']) == 1
        result = client.post(f'/api/projects/{grandchild}/linked-items/cards/visibility', json={
            'expected_version': state['version'], 'origin_id': state['hidden']['cards'][0], 'hidden': False,
        })
        assert result.status_code == 200, result.text
        grand = client.get(f'/api/projects/{grandchild}').json()
        assert grand['cards'][0]['prompt'] == 'Grandchild work'
        assert grand['runs'][0]['card_id'] == grand['cards'][0]['id']
        assert grand['runs'][0]['snapshot'] == run['snapshot']


def test_detach_preserves_connections_between_multiple_hidden_cards(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    parent = client.post(f'/api/projects/{root}/cards', json={'title': 'Parent'}).json()['id']
    leaf = client.post(f'/api/projects/{root}/cards', json={'title': 'Leaf', 'parent_id': parent}).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    detail = client.get(f'/api/projects/{child}').json()
    ids = {card['linked']['origin_id']: card['id'] for card in detail['cards']}
    for origin in (parent, leaf):
        version = client.get(f'/api/projects/{child}/linked-state').json()['version']
        result = client.post(f'/api/projects/{child}/linked-cards/{ids[origin]}/fields/prompt', json={
            'expected_version': version, 'action': 'override', 'value': f'Local {origin}',
        })
        assert result.status_code == 200
    for origin in (leaf, parent):
        version = client.get(f'/api/projects/{child}/linked-state').json()['version']
        assert client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
            'expected_version': version, 'origin_id': origin, 'hidden': True,
        }).status_code == 200
    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    result = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': version})
    assert result.status_code == 200, result.text
    detail = client.get(f'/api/projects/{child}').json()
    archives = {card['id']: card for card in detail['archived_cards']}
    assert set(archives) == set(ids.values())
    assert archives[ids[leaf]]['parent_id'] == ids[parent]
    assert archives[ids[leaf]]['parent_unavailable']
    assert client.post(f'/api/projects/{child}/archived-cards/{ids[parent]}/restore').status_code == 200
    detail = client.get(f'/api/projects/{child}').json()
    assert not detail['archived_cards'][0]['parent_unavailable']
    assert client.post(f'/api/projects/{child}/archived-cards/{ids[leaf]}/restore').status_code == 200
    restored = client.get(f'/api/projects/{child}').json()['cards']
    assert next(card for card in restored if card['id'] == ids[leaf])['parent_id'] == ids[parent]


def test_invalid_hidden_edit_causes_detachment_to_roll_back(request):
    from copy import deepcopy

    client, session, _ = request.getfixturevalue('studio')
    root, child, _, source, _, _ = make_hidden(client)
    with session.begin() as s:
        row = s.get(Record, child)
        state = deepcopy(row.body['variant'])
        state['cards']['overrides'][source]['title'] = {'mode': 'override', 'value': ''}
        row.body = {**row.body, 'variant': state}
    state = client.get(f'/api/projects/{child}/linked-state').json()
    result = client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': state['version']})
    assert result.status_code == 409, result.text
    detail = client.get(f'/api/projects/{child}').json()
    assert detail['variant']['mode'] == 'linked' and detail['archived_cards'] == []
    assert client.get(f'/api/projects/{root}').json()['cards'][0]['id'] == source
