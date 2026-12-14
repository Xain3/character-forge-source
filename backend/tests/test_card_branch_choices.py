import pytest
from pydantic import ValidationError

from card_routes import card_api_path
from test_project_lifecycle import new_project
from test_project_lifecycle import studio as studio
from app.db import Record
from app.domain import PreserveCardChoiceIn, PreserveReferenceChoiceIn


def create(client, root, name):
    result = client.post(f'/api/projects/{root}/linked-variants', json={'name': name})
    assert result.status_code == 201, result.text
    return result.json()['id']


def test_remove_preserving_choice_is_card_specific():
    payload = {'confirmed': True, 'expected_versions': {'project': 'version'},
               'choices': {'branch': 'remove_preserving'}}
    PreserveCardChoiceIn.model_validate(payload)
    with pytest.raises(ValidationError):
        PreserveReferenceChoiceIn.model_validate(payload)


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


def test_branch_removal_checks_connections_in_hidden_card_overrides(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    parent = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    dependent = client.post(f'/api/projects/{root}/cards', json={'title': 'Pose'}).json()['id']
    child = create(client, root, 'Child')

    state = client.get(f'/api/projects/{child}/linked-state').json()
    parent_id = state['card_ids'][parent]
    dependent_id = state['card_ids'][dependent]
    connected = client.post(
        f'/api/projects/{child}/linked-cards/{dependent_id}/fields/parent_id',
        json={'expected_version': state['version'], 'action': 'override', 'value': parent_id},
    )
    assert connected.status_code == 200, connected.text
    state = client.get(f'/api/projects/{child}/linked-state').json()
    hidden = client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
        'expected_version': state['version'], 'origin_id': dependent, 'hidden': True,
    })
    assert hidden.status_code == 200, hidden.text

    preview = client.get(card_api_path(client, parent, '/preservation')).json()
    branch = next(item for item in preview['branches'] if item['id'] == child)
    assert branch['blockers'] == [{
        'id': child, 'name': 'Child', 'reasons': ['active_connections'],
    }]
    endpoint = card_api_path(client, parent, '/preserve-and-remove')
    payload = {'expected_versions': preview['versions'], 'confirmed': True,
               'choices': {child: 'remove'}}
    rejected = client.post(endpoint, json=payload)
    assert rejected.status_code == 409, rejected.text
    assert any(card['id'] == parent for card in client.get(f'/api/projects/{root}').json()['cards'])

    preserved = client.post(endpoint, json={
        **payload, 'choices': {child: 'remove_preserving'},
    })
    assert preserved.status_code == 200, preserved.text
    assert preserved.json()['preserved_independently'] == [child]
    assert [card['id'] for card in client.get(f'/api/projects/{root}').json()['cards']] == [dependent]

    state = client.get(f'/api/projects/{child}/linked-state').json()
    unhidden = client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
        'expected_version': state['version'], 'origin_id': dependent, 'hidden': False,
    })
    assert unhidden.status_code == 200, unhidden.text
    cards = client.get(f'/api/projects/{child}').json()['cards']
    assert next(card for card in cards if card['id'] == parent_id)['title'] == 'Portrait'
    assert next(card for card in cards if card['id'] == dependent_id)['parent_id'] == parent_id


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


def test_remove_preserving_materializes_blocked_cards_down_the_branch_and_keeps_history(studio):
    client, _, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={
        'title': 'Portrait', 'prompt': 'Source prompt',
    }).json()['id']
    branch = create(client, root, 'Branch')
    middle = create(client, branch, 'Middle')
    grandchild = create(client, middle, 'Grandchild')

    middle_detail = client.get(f'/api/projects/{middle}').json()
    middle_source = middle_detail['cards'][0]['id']
    middle_child = client.post(f'/api/projects/{middle}/linked-cards', json={
        'expected_version': middle_detail['linked_version'],
        'title': 'Middle connection', 'parent_id': middle_source,
    }).json()['id']

    grand_detail = client.get(f'/api/projects/{grandchild}').json()
    grand_source = next(card for card in grand_detail['cards'] if card['title'] == 'Portrait')
    override = client.post(
        f"/api/projects/{grandchild}/linked-cards/{grand_source['id']}/fields/prompt",
        json={'expected_version': grand_detail['linked_version'], 'action': 'override',
              'value': 'Grandchild prompt'},
    )
    assert override.status_code == 200
    grand_detail = client.get(f'/api/projects/{grandchild}').json()
    grand_child = client.post(f'/api/projects/{grandchild}/linked-cards', json={
        'expected_version': grand_detail['linked_version'],
        'title': 'Grandchild connection', 'parent_id': grand_source['id'],
    }).json()['id']
    run = client.post(f"/api/projects/{grandchild}/cards/{grand_source['id']}/generate").json()[0]

    preview = client.get(card_api_path(client, source, '/preservation')).json()
    branch_preview = next(item for item in preview['branches'] if item['id'] == branch)
    assert {item['id'] for item in branch_preview['blockers']} == {middle, grandchild}
    endpoint = card_api_path(client, source, '/preserve-and-remove')
    payload = {'expected_versions': preview['versions'], 'confirmed': True,
               'choices': {branch: 'remove_preserving'}}
    blocked = client.post(endpoint, json={**payload, 'choices': {branch: 'remove'}})
    assert blocked.status_code == 409
    result = client.post(endpoint, json=payload)
    assert result.status_code == 200, result.text
    assert result.json()['preserved_independently'] == [middle, grandchild]
    assert client.get(f'/api/projects/{root}').json()['cards'] == []

    middle_result = client.get(f'/api/projects/{middle}').json()
    middle_copy = next(card for card in middle_result['cards'] if card['title'] == 'Portrait')
    assert middle_copy['prompt'] == 'Source prompt'
    assert not middle_copy['linked']['inherited']
    assert next(card for card in middle_result['cards'] if card['id'] == middle_child)['parent_id'] == middle_copy['id']

    grand_result = client.get(f'/api/projects/{grandchild}').json()
    grand_copy = next(card for card in grand_result['cards'] if card['title'] == 'Portrait')
    assert grand_copy['prompt'] == 'Grandchild prompt'
    assert not grand_copy['linked']['inherited']
    assert next(card for card in grand_result['cards'] if card['id'] == grand_child)['parent_id'] == grand_copy['id']
    assert grand_result['runs'][0]['card_id'] == grand_copy['id']
    assert grand_result['runs'][0]['snapshot'] == run['snapshot']


def test_remove_preserving_archives_hidden_blocker_without_overrides_and_keeps_archived_edge(studio):
    client, _, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={
        'title': 'Portrait', 'prompt': 'Source prompt',
    }).json()['id']
    branch = create(client, root, 'Branch')
    grandchild = create(client, branch, 'Grandchild')

    detail = client.get(f'/api/projects/{grandchild}').json()
    projected_source = detail['cards'][0]['id']
    dependent = client.post(f'/api/projects/{grandchild}/linked-cards', json={
        'expected_version': detail['linked_version'],
        'title': 'Connected card', 'parent_id': projected_source,
    }).json()['id']
    version = client.get(f'/api/projects/{grandchild}/linked-state').json()['version']
    archived = client.post(f'/api/projects/{grandchild}/linked-cards/{dependent}/remove',
                           json={'expected_version': version})
    assert archived.status_code == 200, archived.text

    branch_state = client.get(f'/api/projects/{branch}/linked-state').json()
    hidden = client.post(f'/api/projects/{branch}/linked-items/cards/visibility', json={
        'expected_version': branch_state['version'], 'origin_id': source, 'hidden': True,
    })
    assert hidden.status_code == 200, hidden.text
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    branch_preview = next(item for item in preview['branches'] if item['id'] == branch)
    assert branch_preview['blockers'] == [{
        'id': grandchild, 'name': 'Grandchild', 'reasons': ['archived_connections'],
    }]
    endpoint = card_api_path(client, source, '/preserve-and-remove')
    payload = {'expected_versions': preview['versions'], 'confirmed': True,
               'choices': {branch: 'remove_preserving'}}
    result = client.post(endpoint, json=payload)
    assert result.status_code == 200, result.text
    assert result.json()['preserved_independently'] == [grandchild]
    assert client.get(f'/api/projects/{root}').json()['cards'] == []

    grand_result = client.get(f'/api/projects/{grandchild}').json()
    preserved_parent = next(card for card in grand_result['archived_cards'] if card['title'] == 'Portrait')
    preserved_child = next(card for card in grand_result['archived_cards'] if card['title'] == 'Connected card')
    assert preserved_parent['prompt'] == 'Source prompt'
    assert preserved_child['parent_id'] == preserved_parent['id']


def test_remove_preserving_archives_hidden_override_and_clears_linked_override(studio):
    client, _, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={
        'title': 'Portrait', 'prompt': 'Source prompt',
    }).json()['id']
    child = create(client, root, 'Hidden child')
    detail = client.get(f'/api/projects/{child}').json()
    projected = detail['cards'][0]['id']
    edited = client.post(f'/api/projects/{child}/linked-cards/{projected}/fields/prompt', json={
        'expected_version': detail['linked_version'], 'action': 'override',
        'value': 'Child prompt',
    })
    assert edited.status_code == 200
    hidden = client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
        'expected_version': edited.json()['version'], 'origin_id': source, 'hidden': True,
    })
    assert hidden.status_code == 200
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    endpoint = card_api_path(client, source, '/preserve-and-remove')
    result = client.post(endpoint, json={
        'expected_versions': preview['versions'], 'confirmed': True,
        'choices': {child: 'remove_preserving'},
    })
    assert result.status_code == 200, result.text
    assert client.get(f'/api/projects/{root}').json()['cards'] == []
    child_result = client.get(f'/api/projects/{child}').json()
    assert child_result['cards'] == []
    assert child_result['archived_cards'][0]['prompt'] == 'Child prompt'
    assert child_result['variant']['cards']['overrides'] == {}


@pytest.mark.parametrize('hide_on_blocked_parent', [True, False], ids=['hidden-blocker', 'hidden-between-blockers'])
def test_remove_preserving_keeps_nested_hidden_dependencies_local(studio, hide_on_blocked_parent):
    client, _, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    branch = create(client, root, 'Branch')
    middle = create(client, branch, 'Middle')
    leaf = create(client, middle, 'Leaf')

    detail = client.get(f'/api/projects/{leaf}').json()
    projected_source = detail['cards'][0]['id']
    dependent = client.post(f'/api/projects/{leaf}/linked-cards', json={
        'expected_version': detail['linked_version'], 'title': 'Connected', 'parent_id': projected_source,
    }).json()['id']
    run = client.post(f'/api/projects/{leaf}/cards/{projected_source}/generate').json()[0]
    version = client.get(f'/api/projects/{leaf}/linked-state').json()['version']
    archived = client.post(f'/api/projects/{leaf}/linked-cards/{dependent}/remove',
                           json={'expected_version': version})
    assert archived.status_code == 200, archived.text

    detail = client.get(f'/api/projects/{branch}').json()
    branch_card = detail['cards'][0]['id']
    edited = client.post(f'/api/projects/{branch}/linked-cards/{branch_card}/fields/prompt', json={
        'expected_version': detail['linked_version'], 'action': 'override', 'value': 'Branch edit',
    })
    assert edited.status_code == 200, edited.text
    mask_owner = branch if hide_on_blocked_parent else middle
    version = client.get(f'/api/projects/{mask_owner}/linked-state').json()['version']
    hidden = client.post(f'/api/projects/{mask_owner}/linked-items/cards/visibility', json={
        'expected_version': version, 'origin_id': source, 'hidden': True,
    })
    assert hidden.status_code == 200, hidden.text

    preview = client.get(card_api_path(client, source, '/preservation')).json()
    assert {blocker['id'] for blocker in preview['branches'][0]['blockers']} == {branch, leaf}
    result = client.post(card_api_path(client, source, '/preserve-and-remove'), json={
        'expected_versions': preview['versions'], 'confirmed': True, 'choices': {branch: 'remove_preserving'},
    })
    assert result.status_code == 200, result.text
    assert result.json()['preserved_independently'] == [branch, leaf]
    assert client.get(f'/api/projects/{root}').json()['cards'] == []
    branch_detail = client.get(f'/api/projects/{branch}').json()
    branch_versions = branch_detail['archived_cards' if hide_on_blocked_parent else 'cards']
    assert branch_versions[0]['prompt'] == 'Branch edit'
    assert client.get(f'/api/projects/{middle}').json()['cards'] == []
    leaf_detail = client.get(f'/api/projects/{leaf}').json()
    assert leaf_detail['cards'] == []
    archived_cards = {card['title']: card for card in leaf_detail['archived_cards']}
    leaf_card = archived_cards['Portrait']['id']
    assert archived_cards['Connected']['parent_id'] == leaf_card
    assert leaf_detail['runs'][0]['card_id'] == leaf_card
    assert leaf_detail['runs'][0]['snapshot'] == run['snapshot']


def test_remove_preserving_rejects_stale_review_without_removing_source(studio):
    client, _, _ = studio
    root = new_project(client)
    source = client.post(f'/api/projects/{root}/cards', json={
        'title': 'Portrait', 'prompt': 'Source prompt',
    }).json()['id']
    child = create(client, root, 'Child')
    preview = client.get(card_api_path(client, source, '/preservation')).json()
    detail = client.get(f'/api/projects/{child}').json()
    edited = client.post(f"/api/projects/{child}/linked-cards/{detail['cards'][0]['id']}/fields/prompt", json={
        'expected_version': detail['linked_version'], 'action': 'override', 'value': 'New value',
    })
    assert edited.status_code == 200
    result = client.post(card_api_path(client, source, '/preserve-and-remove'), json={
        'expected_versions': preview['versions'], 'confirmed': True,
        'choices': {child: 'remove_preserving'},
    })
    assert result.status_code == 409
    assert client.get(f'/api/projects/{root}').json()['cards'][0]['id'] == source
