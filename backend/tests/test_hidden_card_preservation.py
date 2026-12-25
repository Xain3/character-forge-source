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


def test_restoring_source_keeps_edited_preserved_child_card_readable(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={
        'title': 'Portrait', 'prompt': 'Source',
    }).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']

    preview = client.get(card_api_path(client, source, '/preservation')).json()
    removed = client.post(card_api_path(client, source, '/preserve-and-remove'), json={
        'expected_versions': preview['versions'],
        'confirmed': True,
        'choices': {child: 'preserve'},
    })
    assert removed.status_code == 200, removed.text

    child_detail = client.get(f'/api/projects/{child}').json()
    preserved = child_detail['cards'][0]
    edited = client.put(f'/api/projects/{child}/linked-cards/{preserved["id"]}', json={
        'expected_version': child_detail['linked_version'],
        'title': 'Portrait',
        'prompt': 'Edited after removal',
    })
    assert edited.status_code == 200, edited.text

    restored = client.post(f'/api/projects/{root}/archived-cards/{source}/restore')
    assert restored.status_code == 200, restored.text
    child_detail = client.get(f'/api/projects/{child}').json()
    preserved = next(card for card in child_detail['cards'] if card['id'] == preserved['id'])
    assert preserved['prompt'] == 'Edited after removal'
    assert not preserved['linked']['inherited']
    assert source in child_detail['variant']['cards']['hidden']
    state = client.get(f'/api/projects/{child}/linked-state').json()
    unhidden = client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
        'expected_version': state['version'],
        'origin_id': source,
        'hidden': False,
    })
    assert unhidden.status_code == 409
    assert client.get(f'/api/projects/{child}').status_code == 200
    assert source in client.get(f'/api/projects/{child}/linked-state').json()['hidden']['cards']
    generated = client.post(f'/api/projects/{child}/cards/{preserved["id"]}/generate')
    assert generated.status_code == 201, generated.text
    assert generated.json()[0]['snapshot']['card']['prompt'] == 'Edited after removal'


def test_restoring_source_masks_only_descendant_with_preserved_identity(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={
        'title': 'Portrait', 'prompt': 'Source',
    }).json()['id']
    branch = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Branch'}).json()['id']
    grandchild = client.post(f'/api/projects/{branch}/linked-variants', json={
        'name': 'Grandchild',
    }).json()['id']

    grandchild_detail = client.get(f'/api/projects/{grandchild}').json()
    connected = client.post(f'/api/projects/{grandchild}/linked-cards', json={
        'expected_version': grandchild_detail['linked_version'],
        'title': 'Connected work',
        'parent_id': grandchild_detail['cards'][0]['id'],
    })
    assert connected.status_code == 201, connected.text
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    removed = client.post(card_api_path(client, source, '/preserve-and-remove'), json={
        'expected_versions': preview['versions'],
        'confirmed': True,
        'choices': {branch: 'remove_preserving'},
    })
    assert removed.status_code == 200, removed.text

    restored = client.post(f'/api/projects/{root}/archived-cards/{source}/restore')
    assert restored.status_code == 200, restored.text

    branch_detail = client.get(f'/api/projects/{branch}').json()
    assert len(branch_detail['cards']) == 1
    assert branch_detail['cards'][0]['linked']['origin_id'] == source
    grandchild_detail = client.get(f'/api/projects/{grandchild}').json()
    preserved = next(card for card in grandchild_detail['cards'] if card['title'] == 'Portrait')
    connection = next(card for card in grandchild_detail['cards'] if card['title'] == 'Connected work')
    assert not preserved['linked']['inherited']
    assert connection['parent_id'] == preserved['id']
    assert source in grandchild_detail['variant']['cards']['hidden']


def test_snapshot_recovery_preserves_hidden_override_archive(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={
        'title': 'Portrait', 'prompt': 'Source',
    }).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']

    state = client.get(f'/api/projects/{child}/linked-state').json()
    projected = state['card_ids'][source]
    local = client.post(f'/api/projects/{child}/linked-cards', json={
        'expected_version': state['version'],
        'title': 'Local card',
    })
    assert local.status_code == 201, local.text
    state = client.get(f'/api/projects/{child}/linked-state').json()
    archived_local = client.post(
        f'/api/projects/{child}/linked-cards/{local.json()["id"]}/remove',
        json={'expected_version': state['version']},
    )
    assert archived_local.status_code == 200, archived_local.text

    state = client.get(f'/api/projects/{child}/linked-state').json()
    override = client.post(f'/api/projects/{child}/linked-cards/{projected}/fields/prompt', json={
        'expected_version': state['version'],
        'action': 'override',
        'value': 'Hidden local edit',
    })
    assert override.status_code == 200, override.text
    hidden = client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
        'expected_version': override.json()['version'],
        'origin_id': source,
        'hidden': True,
    })
    assert hidden.status_code == 200, hidden.text

    trashed = client.delete(f'/api/projects/{child}')
    assert trashed.status_code == 200, trashed.text
    review = client.get(f'/api/projects/{child}/restore/preview').json()
    restored = client.post(f'/api/projects/{child}/restore/snapshot', json={
        'expected_version': review['version'],
        'folder_ids': [],
        'tag_choices': {},
        'confirmed': True,
    })
    assert restored.status_code == 200, restored.text

    recovered = client.get(f'/api/projects/{child}').json()
    assert recovered['variant']['mode'] == 'independent'
    assert recovered['cards'] == []
    archived = {card['id']: card for card in recovered['archived_cards']}
    assert set(archived) == {projected, local.json()['id']}
    assert archived[projected]['prompt'] == 'Hidden local edit'
    assert archived[local.json()['id']]['title'] == 'Local card'

    restored_card = client.post(f'/api/projects/{child}/archived-cards/{projected}/restore')
    assert restored_card.status_code == 200, restored_card.text
    recovered = client.get(f'/api/projects/{child}').json()
    assert recovered['cards'][0]['id'] == projected
    assert recovered['cards'][0]['prompt'] == 'Hidden local edit'


def test_snapshot_recovery_preserves_backfilled_marker(studio):
    from app.character_markers import assign_missing

    client, session, _ = studio
    root = new_project(client)
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    with session.begin() as s:
        project = s.get(Record, child)
        project.body = {key: value for key, value in project.body.items() if key != 'marker'}

    path = f'/api/projects/{child}'
    assert client.delete(path).status_code == 200
    with session.begin() as s:
        snapshot = s.get(Record, 'recovery-' + child).body
        assert 'marker' not in snapshot['project']['body']
        assert 'marker' not in snapshot['chain_records'][child]['project']['body']

    assign_missing(session)
    trashed = next(project for project in client.get('/api/projects/trash').json() if project['id'] == child)
    marker = trashed['marker']
    review = client.get(path + '/restore/preview').json()
    restored = client.post(path + '/restore/snapshot', json={
        'expected_version': review['version'],
        'folder_ids': [],
        'tag_choices': {},
        'confirmed': True,
    })
    assert restored.status_code == 200, restored.text
    assert restored.json()['marker'] == marker
    assert client.get(path).json()['marker'] == marker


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
