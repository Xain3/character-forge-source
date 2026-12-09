from card_routes import card_api_path
from test_project_lifecycle import new_project
from test_project_lifecycle import studio as studio
from app.db import Record


def create(client, root, name):
    result = client.post(f'/api/projects/{root}/linked-variants', json={'name': name})
    assert result.status_code == 201, result.text
    return result.json()['id']


def test_card_branch_choices_preserve_and_remove_with_multilevel_history(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'prompt': 'Source'}).json()['id']
    keep = create(client, root, 'Keep')
    remove = create(client, root, 'Remove')
    keep_grand = create(client, keep, 'Keep grandchild')
    remove_grand = create(client, remove, 'Remove grandchild')
    keep_detail = client.get(f'/api/projects/{keep}').json()
    keep_card = keep_detail['cards'][0]['id']
    edit = client.post(f'/api/projects/{keep}/linked-cards/{keep_card}/fields/prompt', json={
        'expected_version': keep_detail['linked_version'], 'action': 'override', 'value': '',
    })
    assert edit.status_code == 200
    grand = client.get(f'/api/projects/{keep_grand}').json()
    run = client.post(f"/api/projects/{keep_grand}/cards/{grand['cards'][0]['id']}/generate").json()[0]
    state = client.get(f'/api/projects/{remove_grand}/linked-state').json()
    assert client.post(f'/api/projects/{remove_grand}/linked-items/cards/visibility', json={
        'expected_version': state['version'], 'origin_id': source, 'hidden': True,
    }).status_code == 200
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    branches = {item['id']: item for item in preview['branches']}
    assert branches[keep]['blockers'][0]['reasons'] == ['local_changes']
    assert branches[remove]['blockers'] == []
    url = card_api_path(client, source, '/preserve-and-remove')
    payload = {'expected_versions': preview['versions'], 'confirmed': True,
               'choices': {keep: 'preserve', remove: 'remove'}}
    assert client.post(url, json={**payload, 'choices': {keep: 'preserve'}}).status_code == 409
    assert client.post(url, json={**payload, 'confirmed': False}).status_code == 400
    result = client.post(url, json=payload)
    assert result.status_code == 200, result.text
    assert result.json()['preserved_children'] == [keep]
    assert client.get(f'/api/projects/{keep}').json()['cards'][0]['prompt'] == ''
    grand = client.get(f'/api/projects/{keep_grand}').json()
    assert grand['runs'][0]['card_id'] == grand['cards'][0]['id']
    assert grand['runs'][0]['snapshot'] == run['snapshot']
    assert client.get(f'/api/projects/{remove}').json()['cards'] == []
    assert client.get(f'/api/projects/{remove_grand}').json()['cards'] == []
    assert client.get(f'/api/projects/{remove_grand}/linked-state').json()['hidden']['cards'] == []


def test_branch_removal_rejects_local_work_and_archived_or_active_connections(request):
    client, session, _ = request.getfixturevalue('studio')
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Parent'}).json()['id']
    branch = create(client, root, 'Branch')
    other = create(client, root, 'Preserved sibling')
    grand = create(client, branch, 'Grandchild')
    detail = client.get(f'/api/projects/{grand}').json()
    source_id = detail['cards'][0]['id']
    local = client.post(f'/api/projects/{grand}/linked-cards', json={
        'expected_version': detail['linked_version'], 'title': 'Local', 'parent_id': source_id,
    }).json()['id']
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    blocker = next(item for item in preview['branches'] if item['id'] == branch)['blockers'][0]
    assert blocker['name'] == 'Grandchild' and 'active_connections' in blocker['reasons']
    payload = {'confirmed': True, 'expected_versions': preview['versions'], 'choices': {branch: 'remove', other: 'preserve'}}
    result = client.post(card_api_path(client, source, '/preserve-and-remove'), json=payload)
    assert result.status_code == 409 and 'Grandchild' in result.text
    assert len(client.get(f'/api/projects/{root}').json()['cards']) == 1
    assert client.get(f'/api/projects/{other}').json()['cards'][0]['linked']['inherited']
    assert any(card['id'] == local for card in client.get(f'/api/projects/{grand}').json()['cards'])
    state = client.get(f'/api/projects/{grand}/linked-state').json()
    assert client.post(f'/api/projects/{grand}/linked-cards/{local}/remove', json={'expected_version': state['version']}).status_code == 200
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    assert 'archived_connections' in next(item for item in preview['branches'] if item['id'] == branch)['blockers'][0]['reasons']
    assert client.post(card_api_path(client, source, '/preserve-and-remove'), json={**payload, 'expected_versions': preview['versions']}).status_code == 409
    with session() as s:
        assert s.get(Record, source) is not None


def test_branch_removal_rechecks_stale_preview_and_hidden_overrides(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    child = create(client, root, 'Child')
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    detail = client.get(f'/api/projects/{child}').json()
    projected = detail['cards'][0]['id']
    edit = client.post(f'/api/projects/{child}/linked-cards/{projected}/fields/prompt', json={
        'expected_version': detail['linked_version'], 'action': 'override', 'value': '',
    })
    assert edit.status_code == 200
    assert client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
        'expected_version': edit.json()['version'], 'origin_id': source, 'hidden': True,
    }).status_code == 200
    payload = {'confirmed': True, 'expected_versions': preview['versions'], 'choices': {child: 'remove'}}
    assert client.post(card_api_path(client, source, '/preserve-and-remove'), json=payload).status_code == 409
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    assert not preview['branches'][0]['visible'] and preview['branches'][0]['blockers'][0]['reasons'] == ['local_changes']
    assert client.post(card_api_path(client, source, '/preserve-and-remove'), json={**payload, 'expected_versions': preview['versions']}).status_code == 409
    result = client.post(card_api_path(client, source, '/preserve-and-remove'), json={**payload, 'choices': {child: 'preserve'}, 'expected_versions': preview['versions']})
    assert result.status_code == 200, result.text
    assert client.get(f'/api/projects/{child}').json()['archived_cards'][0]['prompt'] == ''


def test_removal_rechecks_archived_dependency_even_if_chain_version_returns_to_previous_value(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Source'}).json()['id']
    child = create(client, root, 'Child')
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    detail = client.get(f'/api/projects/{child}').json()
    local = client.post(f'/api/projects/{child}/linked-cards', json={
        'expected_version': detail['linked_version'], 'title': 'Archived work', 'parent_id': detail['cards'][0]['id'],
    }).json()['id']
    version = client.get(f'/api/projects/{child}/linked-state').json()['version']
    assert client.post(f'/api/projects/{child}/linked-cards/{local}/remove', json={'expected_version': version}).status_code == 200
    assert client.get(f'/api/projects/{child}/linked-state').json()['version'] == preview['versions'][child]
    result = client.post(card_api_path(client, source, '/preserve-and-remove'), json={
        'expected_versions': preview['versions'], 'choices': {child: 'remove'}, 'confirmed': True,
    })
    assert result.status_code == 409 and 'Child' in result.text
    assert client.get(f'/api/projects/{child}').json()['archived_cards'][0]['id'] == local
    assert client.get(f'/api/projects/{root}').json()['cards'][0]['id'] == source
