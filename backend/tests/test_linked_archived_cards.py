from card_routes import card_api_path
from test_project_lifecycle import new_project
from test_project_lifecycle import studio as studio
from app.linked_persistence import create
from app.db import Record


def family(client, session, **settings):
    root = new_project(client)
    parent = client.post(f'/api/projects/{root}/cards', json={'title': 'Inherited parent'}).json()['id']
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        child = create(s, root, 'Child').id
    state = client.get(f'/api/projects/{child}/linked-state').json()
    local = client.post(f'/api/projects/{child}/linked-cards', json={
        'title': 'Local work', 'prompt': 'Keep this', 'parent_id': state['card_ids'][parent], 'expected_version': state['version'],
        **settings,
    }).json()['id']
    state = client.get(f'/api/projects/{child}/linked-state').json()
    response = client.post(f'/api/projects/{child}/linked-cards/{local}/remove', json={'expected_version': state['version']})
    assert response.status_code == 200, response.text
    return root, child, parent, local


def archived_payload(client, child):
    detail = client.get(f'/api/projects/{child}').json()
    archived = detail['archived_cards'][0]
    return detail, {'expected_version': detail['linked_version'], 'base_version': archived['edit_version']}


def test_linked_archived_save_and_restore_keeps_parent_and_versions(request):
    client, session, _ = request.getfixturevalue('studio')
    root, child, parent, local = family(client, session)
    detail, payload = archived_payload(client, child)
    assert not detail['archived_cards'][0]['parent_unavailable']
    save = f'/api/projects/{child}/archived-cards/{local}/save'
    restore = f'/api/projects/{child}/archived-cards/{local}/restore'
    assert client.post(save).status_code == 409
    assert client.post(save, json={**payload, 'expected_version': 'stale'}).status_code == 409
    assert client.post(save, json={**payload, 'base_version': 'stale'}).status_code == 409
    assert client.get('/api/saved-cards').json() == []
    saved = client.post(save, json=payload)
    assert saved.status_code == 201, saved.text
    assert saved.json()['card']['prompt'] == 'Keep this' and saved.json()['card']['parent_id'] is None
    assert client.post(restore, json=payload).status_code == 409
    detail, payload = archived_payload(client, child)
    restored = client.post(restore, json=payload)
    assert restored.status_code == 200, restored.text
    cards = client.get(f'/api/projects/{child}').json()['cards']
    assert next(card for card in cards if card['id'] == local)['parent_id'] == next(card['id'] for card in cards if card['linked']['origin_id'] == parent)
    assert next(card for card in cards if card['id'] == local)['saved_source']['saved_card_id'] == saved.json()['id']
    assert len(client.get(f'/api/projects/{root}').json()['cards']) == 1
    assert client.post(restore, json=payload).status_code == 404


def test_missing_inherited_parent_requires_explicit_disconnect(request):
    client, session, _ = request.getfixturevalue('studio')
    _, child, parent, local = family(client, session)
    state = client.get(f'/api/projects/{child}/linked-state').json()
    hide = client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
        'origin_id': parent, 'hidden': True, 'expected_version': state['version'],
    })
    assert hide.status_code == 200, hide.text
    detail, payload = archived_payload(client, child)
    assert detail['archived_cards'][0]['parent_unavailable']
    restore = f'/api/projects/{child}/archived-cards/{local}/restore'
    assert client.post(restore, json=payload).status_code == 409
    assert client.get(f'/api/projects/{child}').json()['archived_cards'][0]['id'] == local
    assert client.post(restore, json={**payload, 'disconnect_missing_parent': True}).status_code == 200
    assert client.get(f'/api/projects/{child}').json()['cards'][0]['parent_id'] is None


def test_archived_parent_link_is_remapped_on_single_card_and_character_detachment(request):
    client, session, _ = request.getfixturevalue('studio')
    for mode in ('card', 'character'):
        _, child, parent, local = family(client, session)
        state = client.get(f'/api/projects/{child}/linked-state').json()
        projected = state['card_ids'][parent]
        if mode == 'card':
            target = f'/api/projects/{child}/linked-cards/{projected}/detach'
        else:
            target = f'/api/projects/{child}/detach-linked'
        result = client.post(target, json={'expected_version': state['version']})
        assert result.status_code == 200, result.text
        detail = client.get(f'/api/projects/{child}').json()
        assert detail['archived_cards'][0]['parent_id'] == projected
        assert not detail['archived_cards'][0].get('parent_unavailable', False)
        payload = {'expected_version': detail['linked_version'], 'base_version': detail['archived_cards'][0]['edit_version']} if mode == 'card' else None
        result = client.post(f'/api/projects/{child}/archived-cards/{local}/restore', json=payload)
        assert result.status_code == 200, result.text
        restored = next(card for card in client.get(f'/api/projects/{child}').json()['cards'] if card['id'] == local)
        assert restored['parent_id'] == projected


def test_detached_hidden_parent_does_not_silently_disconnect(request):
    client, session, _ = request.getfixturevalue('studio')
    _, child, parent, local = family(client, session)
    state = client.get(f'/api/projects/{child}/linked-state').json()
    assert client.post(f'/api/projects/{child}/linked-items/cards/visibility', json={
        'origin_id': parent, 'hidden': True, 'expected_version': state['version'],
    }).status_code == 200
    state = client.get(f'/api/projects/{child}/linked-state').json()
    assert client.post(f'/api/projects/{child}/detach-linked', json={'expected_version': state['version']}).status_code == 200
    detail = client.get(f'/api/projects/{child}').json()
    assert detail['archived_cards'][0]['parent_unavailable']
    target = f'/api/projects/{child}/archived-cards/{local}/restore'
    assert client.post(target).status_code == 409
    assert client.post(target, json={'disconnect_missing_parent': True}).status_code == 200
    assert client.get(f'/api/projects/{child}').json()['cards'][0]['parent_id'] is None


def test_archived_descendant_connections_follow_parent_preservation(request):
    client, session, _ = request.getfixturevalue('studio')
    root, child, parent, local = family(client, session)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        grandchild = create(s, child, 'Grandchild').id
    grand_state = client.get(f'/api/projects/{grandchild}/linked-state').json()
    second = client.post(f'/api/projects/{grandchild}/linked-cards', json={
        'title': 'Grandchild work', 'parent_id': grand_state['card_ids'][parent], 'expected_version': grand_state['version'],
    }).json()['id']
    grand_state = client.get(f'/api/projects/{grandchild}/linked-state').json()
    assert client.post(f'/api/projects/{grandchild}/linked-cards/{second}/remove', json={'expected_version': grand_state['version']}).status_code == 200
    preview = client.get(card_api_path(client, parent, '/preservation')).json()
    result = client.post(card_api_path(client, parent, '/preserve-and-remove'), json={'expected_versions': preview['versions'], 'confirmed': True})
    assert result.status_code == 200, result.text
    for owner, archived_id in [(child, local), (grandchild, second)]:
        detail, payload = archived_payload(client, owner)
        assert not detail['archived_cards'][0]['parent_unavailable']
        result = client.post(f'/api/projects/{owner}/archived-cards/{archived_id}/restore', json=payload)
        assert result.status_code == 200, result.text
        cards = client.get(f'/api/projects/{owner}').json()['cards']
        assert next(card for card in cards if card['id'] == archived_id)['parent_id'] == next(card['id'] for card in cards if card['title'] == 'Inherited parent')
    assert client.get(f'/api/projects/{root}').json()['cards'] == []


def test_stale_source_change_cannot_restore_an_old_archive_review(request):
    client, session, _ = request.getfixturevalue('studio')
    root, child, parent, local = family(client, session)
    _, payload = archived_payload(client, child)
    source = client.get(f'/api/projects/{root}').json()['cards'][0]
    assert client.put(card_api_path(client, parent), json={
        'title': 'Changed parent', 'base_version': source['edit_version'],
    }).status_code == 200
    result = client.post(f'/api/projects/{child}/archived-cards/{local}/restore', json=payload)
    assert result.status_code == 409
    assert client.get(f'/api/projects/{child}').json()['archived_cards'][0]['id'] == local


def test_concurrent_archived_save_rejects_stale_archive(request):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    client, session, _ = request.getfixturevalue('studio')
    _, child, _, local = family(client, session)
    _, payload = archived_payload(client, child)
    url = f'/api/projects/{child}/archived-cards/{local}/save'
    barrier = Barrier(2)
    def save():
        barrier.wait()
        return client.post(url, json=payload).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(lambda _: save(), range(2)))
    assert sorted(statuses) == [201, 409]
    assert len(client.get('/api/saved-cards').json()) == 1


def test_restore_rolls_back_if_descendant_is_trashed(request):
    client, session, _ = request.getfixturevalue('studio')
    _, child, _, local = family(client, session)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        grandchild = create(s, child, 'Grandchild').id
    assert client.delete(f'/api/projects/{grandchild}').status_code == 200
    _, payload = archived_payload(client, child)
    result = client.post(f'/api/projects/{child}/archived-cards/{local}/restore', json=payload)
    assert result.status_code == 409
    detail = client.get(f'/api/projects/{child}').json()
    assert detail['archived_cards'][0]['id'] == local
    assert all(card['id'] != local for card in detail['cards'])


def test_archived_linked_values_stay_on_character(request):
    client, session, _ = request.getfixturevalue('studio')
    _, child, _, local = family(client, session, prompt='<Hero>', prompt_values={'Hero': 'Elara'})
    _, payload = archived_payload(client, child)
    url = f'/api/projects/{child}/archived-cards/{local}'
    saved = client.post(url + '/save', json=payload).json()
    with session() as s:
        stored = s.get(Record, saved['id']).body['card']
        assert stored['prompt'] == '<Hero>'
        assert 'prompt_values' not in stored
    detail, _ = archived_payload(client, child)
    assert detail['archived_cards'][0]['prompt_values'] == {'Hero': 'Elara'}
