import io
import json
import pytest
from PIL import Image
from sqlalchemy import event
from app import linked_persistence, reference_limits
from app.db import Record
from test_project_lifecycle import add_image, new_project
from test_project_lifecycle import studio as studio


def png(color):
    data = io.BytesIO()
    Image.new('RGB', (3, 3), color).save(data, format='PNG')
    return data.getvalue()


def upload(client, project, role, color='red', version=None):
    data = {'role': role}
    if version: data['expected_version'] = version
    response = client.post(f'/api/projects/{project}/assets', data=data, files={'file': ('old.png', png(color), 'image/png')})
    assert response.status_code == 201, response.text
    return response.json()['id']


def card_image(client, project, card, color='blue'):
    response = client.post(f'/api/projects/{project}/cards/{card}/image',
                           files={'file': ('portrait.png', png(color), 'image/png')})
    assert response.status_code == 201, response.text
    return response.json()['asset_id']


def child(client, project, name):
    response = client.post(f'/api/projects/{project}/linked-variants', json={'name': name})
    assert response.status_code == 201, response.text
    return response.json()['id']


def replace(client, project, asset, preview, choices, **kwargs):
    review = {'confirmed': True, 'expected_versions': preview['versions'], 'choices': choices, **kwargs}
    return client.post(f'/api/projects/{project}/references/{asset}/replace',
                       data={'review': json.dumps(review)}, files={'file': ('new.png', png('blue'), 'image/png')})


def refs(client, project, role='source'):
    detail = client.get(f'/api/projects/{project}').json()
    return [asset for asset in detail['assets'] + detail['reference_links'] if asset['role'] == role]


def test_reference_previews_share_one_read_per_owner_and_recheck_new_children(studio):
    client, session, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    first = child(client, root, 'First')
    second = child(client, root, 'Second')
    leaf = child(client, first, 'Leaf')
    base = f'/api/projects/{root}/references/{source}'
    legacy = client.get(f'/api/assets/{source}/reference/preservation').json()
    loads = []

    def loaded(session, row):
        if row.id == card:
            loads.append(row.id)

    event.listen(session, 'loaded_as_persistent', loaded)
    try:
        preview = client.get(base + '/preservation').json()
    finally:
        event.remove(session, 'loaded_as_persistent', loaded)
    assert preview == legacy
    assert set(preview['versions']) == {root, first, second, leaf}
    assert {item['id'] for item in preview['branches']} == {first, second}
    assert len(loads) == 1
    child(client, second, 'New leaf')
    response = client.post(base + '/preserve-and-remove', json={
        'confirmed': True, 'choices': {first: 'remove', second: 'preserve'},
        'expected_versions': preview['versions'],
    })
    assert response.status_code == 409
    assert refs(client, root)[0]['id'] == source


@pytest.mark.parametrize('match', ['id', 'path'])
def test_mixed_gallery_delete_checks_foreign_history_without_loading_runs(studio, match):
    client, session, files = studio
    root = new_project(client)
    unrelated = new_project(client)
    source = upload(client, root, 'source')
    add_image(session, files, 'output', root)
    branch = child(client, root, 'Child')
    url = f'/api/projects/{root}/assets/batch-delete'
    selection = {'asset_ids': [source, 'output']}
    preview = client.post(url + '/preview', json=selection).json()
    request = {**selection, 'expected_versions': preview['versions'], 'confirmed': True,
               'choices': {source: {branch: 'preserve'}}}
    with session.begin() as s:
        ref = {'id': source} if match == 'id' else {'path': 'output.png'}
        s.add(Record(id='foreign', project_id=unrelated, kind='run',
                     body={'snapshot': {'references': [ref], 'prompt': 'large' * 5000}}))
    loaded = []

    def track(session, row):
        if row.kind == 'run':
            loaded.append(row.id)

    event.listen(session, 'loaded_as_persistent', track)
    try:
        result = client.post(url + '/apply', json=request)
    finally:
        event.remove(session, 'loaded_as_persistent', track)
    assert result.status_code == 400 and 'saved generation' in result.text
    assert loaded == []
    assert (files / 'output.png').exists()
    assert refs(client, branch)[0]['id'] == source
    with session.begin() as s:
        s.delete(s.get(Record, 'foreign'))
    client.post(url + '/apply', json=request).raise_for_status()
    assert not (files / 'output.png').exists()
    assert refs(client, branch)[0]['id'] != source


@pytest.mark.parametrize('hidden', [False, True])
def test_snapshot_recovery_keeps_local_assets_and_links_on_inherited_card(studio, hidden):
    client, _, files = studio
    root = new_project(client)
    source = f'/api/projects/{root}'
    portrait, pose = [client.post(source + '/cards', json={'title': title}).json()['id']
                      for title in ('Portrait', 'Pose')]
    shared = upload(client, root, 'source')
    branch = child(client, root, 'Branch')
    path = f'/api/projects/{branch}'
    ids = client.get(path + '/linked-state').json()['card_ids']
    for role in ('style', 'composition', 'character'):
        link = client.post(f'{path}/assets/{shared}/reference', json={
            'role': role, 'target_card_id': ids[portrait],
            'expected_version': client.get(path).json()['linked_version'],
        }).json()
        if role != 'character':
            preview = client.get(f"{path}/references/{link['id']}/replacement").json()
            replace(client, branch, link['id'], preview, {}).raise_for_status()
    if hidden:
        client.post(f'{path}/linked-cards/{ids[portrait]}/fields/title', json={
            'action': 'freeze', 'expected_version': client.get(path).json()['linked_version'],
        }).raise_for_status()
        client.post(path + '/linked-items/cards/visibility', json={
            'origin_id': portrait, 'hidden': True, 'expected_version': client.get(path).json()['linked_version'],
        }).raise_for_status()

    client.delete(path).raise_for_status()
    before = client.get(source).json()
    assert before.pop('linked_children') == 1
    dependent, = before.pop('linked_dependents')
    assert dependent['id'] == branch and dependent['trashed']
    review = client.get(path + '/restore/preview').json()
    client.post(path + '/restore/snapshot', json={
        'confirmed': True, 'expected_version': review['version'], 'folder_ids': [], 'tag_choices': {},
    }).raise_for_status()
    assert client.get(source).json() == before
    if hidden:
        client.post(f'{path}/archived-cards/{ids[portrait]}/restore').raise_for_status()

    def inputs(card):
        run = client.post(f'{path}/cards/{ids[card]}/generate').json()[0]
        result = []
        for ref in run['snapshot']['references']:
            with Image.open(files / ref['path']) as image:
                result.append((ref['role'], image.getpixel((0, 0))[:3]))
        return result

    red, blue = (255, 0, 0), (0, 0, 255)
    assert inputs(portrait) == [('source', red), ('style', blue), ('composition', blue), ('character1', red)]
    assert inputs(pose) == [('source', red)]


@pytest.mark.parametrize('capabilities, allowed', [
    ({}, True), ({'image_editing': False}, False), ({'max_reference_images': 1}, False),
])
@pytest.mark.parametrize('operation', ['upload', 'reuse'])
def test_model_capabilities_on_new_references_only(studio, monkeypatch, capabilities, allowed, operation):
    from app import service
    client, _, files = studio
    root = new_project(client)
    source = upload(client, root, 'source')
    client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait', 'model_override': 'custom'}).raise_for_status()
    linked = child(client, root, 'Child')
    monkeypatch.setattr(service, 'model_metadata', lambda provider, model: {'capabilities': capabilities})
    before = set(files.iterdir())
    if operation == 'upload':
        response = client.post(f'/api/projects/{root}/assets', data={'role': 'style'},
                               files={'file': ('style.png', png('blue'), 'image/png')})
    else:
        response = client.post(f'/api/projects/{root}/assets/{source}/reference', json={'role': 'style'})
    assert response.status_code == (201 if allowed else 400), response.text
    assert bool(refs(client, linked, 'style')) == allowed
    if not allowed:
        assert set(files.iterdir()) == before
        assert refs(client, root)[0]['id'] == source


def test_replacement_rechecks_source_model_after_review(studio, monkeypatch):
    from app import service
    client, _, files = studio
    root = new_project(client)
    source = upload(client, root, 'source')
    client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).raise_for_status()
    path = f'/api/projects/{root}/references/{source}/replacement'
    preview = client.get(path).json()
    before = set(files.iterdir())
    monkeypatch.setattr(service, 'model_metadata', lambda *_: {'capabilities': {'image_editing': False}})
    assert client.get(path).status_code == 400
    response = replace(client, root, source, preview, {})
    assert response.status_code == 400, response.text
    assert set(files.iterdir()) == before
    assert refs(client, root)[0]['id'] == source


@pytest.mark.parametrize('capabilities', [{'image_editing': False}, {'max_reference_images': 0}])
def test_replacement_checks_newly_visible_reference_in_linked_child(studio, monkeypatch, capabilities):
    from app import service
    client, _, files = studio
    root = new_project(client)
    source = upload(client, root, 'source')
    linked = child(client, root, 'Child')
    path = f'/api/projects/{linked}'
    state = client.get(path + '/linked-state').json()
    client.post(path + '/linked-items/references/visibility', json={
        'origin_id': source, 'hidden': True, 'expected_version': state['version'],
    }).raise_for_status()
    state = client.get(path + '/linked-state').json()
    client.post(path + '/linked-cards', json={
        'title': 'Portrait', 'model_override': 'custom', 'expected_version': state['version'],
    }).raise_for_status()
    monkeypatch.setattr(service, 'model_metadata', lambda provider, model: {'capabilities': capabilities})
    before = set(files.iterdir())
    preview = client.get(f'/api/projects/{root}/references/{source}/replacement').json()
    assert preview['branches'][0]['replacement_blockers'] == [{'id': linked, 'name': 'Child'}]
    rejected = replace(client, root, source, preview, {linked: 'remove'})
    assert rejected.status_code == 400, rejected.text
    assert set(files.iterdir()) == before
    assert refs(client, root)[0]['id'] == source
    assert refs(client, linked) == []
    replace(client, root, source, preview, {linked: 'preserve'}).raise_for_status()
    assert refs(client, linked) == []


def test_incompatible_reference_can_be_removed_but_not_replaced(studio, monkeypatch):
    from app import service
    client, _, _ = studio
    root = new_project(client)
    path = f'/api/projects/{root}'
    client.post(path + '/cards', json={'title': 'Portrait'}).raise_for_status()
    source = upload(client, root, 'source')
    visible = child(client, root, 'Alex')
    hidden = child(client, root, 'Alex')
    hidden_path = f'/api/projects/{hidden}'
    client.post(hidden_path + '/linked-items/references/visibility', json={
        'origin_id': source, 'hidden': True,
        'expected_version': client.get(hidden_path).json()['linked_version'],
    }).raise_for_status()
    monkeypatch.setattr(service, 'model_metadata', lambda *_: {'capabilities': {'image_editing': False}})
    endpoint = f'{path}/references/{source}'
    assert client.get(endpoint + '/replacement').status_code == 400
    preview = client.get(endpoint + '/preservation').raise_for_status().json()
    assert {branch['id']: branch['visible'] for branch in preview['branches']} == {visible: True, hidden: False}
    assert len({tuple(item['marker']['shapes']) for item in preview['dependents']}) == 2
    client.post(endpoint + '/preserve-and-remove', json={
        'confirmed': True, 'expected_versions': preview['versions'],
        'choices': {visible: 'preserve', hidden: 'remove'},
    }).raise_for_status()
    assert refs(client, root) == refs(client, hidden) == []
    assert len(refs(client, visible)) == 1


@pytest.mark.parametrize('operation', ['remove', 'replace', 'bulk'])
def test_preserved_reference_keeps_numbered_order_through_independent_recovery(studio, operation):
    from app import linked_lifecycle
    client, session, files = studio
    root = new_project(client)
    path = f'/api/projects/{root}'
    client.post(path + '/cards', json={'title': 'Portrait'}).raise_for_status()
    first = upload(client, root, 'character', 'red')
    middle = upload(client, root, 'character', 'green')
    keep = child(client, root, 'Keep')
    drop = child(client, root, 'Drop')
    keep_path = f'/api/projects/{keep}'
    upload(client, keep, 'character', 'blue', client.get(keep_path).json()['linked_version'])
    endpoint = f'{path}/references/{middle}'
    preview = client.get(endpoint + '/replacement').raise_for_status().json()
    choices = {keep: 'preserve', drop: 'remove'}
    if operation == 'remove':
        client.post(endpoint + '/preserve-and-remove', json={
            'confirmed': True, 'expected_versions': preview['versions'], 'choices': choices,
        }).raise_for_status()
    elif operation == 'replace':
        replace(client, root, middle, preview, choices).raise_for_status()
    else:
        linked_lifecycle.preserve_and_remove_references(
            [middle, first], preview['versions'], {middle: choices, first: {keep: 'remove', drop: 'preserve'}},
            session_factory=session, data_dir=files.parent, target_project_id=root,
        )

    def inputs(project):
        endpoint = f'/api/projects/{project}'
        card = client.get(endpoint).raise_for_status().json()['cards'][0]['id']
        run = client.post(f'{endpoint}/cards/{card}/generate').raise_for_status().json()[0]
        client.post(f"/api/runs/{run['id']}/cancel").raise_for_status()
        result = []
        for ref in run['snapshot']['references']:
            with Image.open(files / ref['path']) as image:
                result.append((ref['role'], image.getpixel((0, 0))[:3]))
        return result

    colors = [(0, 128, 0), (0, 0, 255)]
    if operation != 'bulk':
        colors.insert(0, (255, 0, 0))
    expected = [(f'character{i}', color) for i, color in enumerate(colors, 1)]
    assert inputs(keep) == expected
    assert inputs(drop) == ([('character1', (255, 0, 0)), ('character2', (0, 0, 255))]
                            if operation == 'replace' else [('character1', (255, 0, 0))])
    trashed = client.delete(keep_path)
    assert trashed.is_success, trashed.text
    review = client.get(keep_path + '/restore/preview').raise_for_status().json()
    client.post(keep_path + '/restore/snapshot', json={
        'confirmed': True, 'expected_version': review['version'], 'folder_ids': [], 'tag_choices': {},
    }).raise_for_status()
    assert inputs(keep) == expected


@pytest.mark.parametrize('generated', [False, True])
def test_permanent_card_deletion_releases_links_but_keeps_saved_inputs(studio, generated):
    client, _, files = studio
    root = new_project(client)
    path = f'/api/projects/{root}'
    source, target = [client.post(path + '/cards', json={'title': title}).json()['id']
                      for title in ('Portrait', 'Pose')]
    image = card_image(client, root, source)
    for role in ('style', 'composition'):
        client.post(f'{path}/assets/{image}/reference', json={
            'role': role, 'target_card_id': target,
        }).raise_for_status()
    if generated:
        run = client.post(f'{path}/cards/{target}/generate').json()[0]
    archive = f'{path}/archived-cards/{target}'
    client.delete(f'{path}/cards/{target}').raise_for_status()
    assert len(client.get(path).json()['reference_links']) == 2
    if generated:
        assert client.delete(archive).status_code == 409
        assert len(client.get(path).json()['reference_links']) == 2
        client.post(f"/api/runs/{run['id']}/cancel").raise_for_status()
    else:
        client.post(archive + '/restore').raise_for_status()
        assert {ref['card_id'] for ref in client.get(path).json()['reference_links']} == {target}
        client.delete(f'{path}/cards/{target}').raise_for_status()

    client.delete(archive).raise_for_status()
    assert client.delete(archive).status_code == 404
    detail = client.get(path).json()
    assert detail['reference_links'] == []
    assert client.get(f'/api/assets/{image}/file').is_success
    if generated:
        assert next(r for r in detail['runs'] if r['id'] == run['id'])['snapshot'] == run['snapshot']
    assert client.delete(f'/api/assets/{image}').status_code == (400 if generated else 200)
    assert (files / (image + '.png')).exists() is generated


def test_permanent_card_deletion_prunes_only_removed_masks_and_owned_assignments(studio):
    client, _, _ = studio
    root = new_project(client)
    path = f'/api/projects/{root}'
    target, other = [client.post(path + '/cards', json={'title': title}).json()['id']
                     for title in ('Portrait', 'Pose')]
    image = card_image(client, root, other)
    endpoint = f'{path}/assets/{image}/reference'
    scoped = client.post(endpoint, json={'role': 'style', 'target_card_id': target}).json()['id']
    shared = client.post(endpoint, json={'role': 'character'}).json()['id']
    keep = client.post(endpoint, json={'role': 'style', 'target_card_id': other}).json()['id']
    link = client.post(endpoint, json={'role': 'composition', 'target_card_id': target}).json()['id']
    preview = client.get(f'{path}/references/{link}/replacement').json()
    legacy = replace(client, root, link, preview, {}).json()['replacement_id']
    branch = child(client, root, 'Branch')
    leaf = child(client, branch, 'Leaf')
    leaf_path = f'/api/projects/{leaf}'
    for ref in (scoped, shared, legacy):
        client.post(leaf_path + '/linked-items/references/visibility', json={
            'origin_id': ref, 'hidden': True, 'expected_version': client.get(leaf_path).json()['linked_version'],
        }).raise_for_status()
    preview = client.get(f'{path}/cards/{target}/preservation').json()
    client.post(f'{path}/cards/{target}/preserve-and-remove', json={
        'confirmed': True, 'expected_versions': preview['versions'], 'choices': {branch: 'preserve'},
    }).raise_for_status()
    branch_path = f'/api/projects/{branch}'
    before = client.get(branch_path).json()['reference_links']
    leaf_masks = client.get(leaf_path + '/linked-state').json()['hidden']['references']
    client.delete(f'{path}/archived-cards/{target}').raise_for_status()

    detail = client.get(path).json()
    assert {link['id'] for link in detail['reference_links']} == {shared, keep}
    assert next(a for a in detail['assets'] if a['id'] == legacy)['role'] == 'archived'
    assert client.get(f'/api/assets/{legacy}/file').is_success
    assert client.get(branch_path).json()['reference_links'] == before
    assert client.get(branch_path + '/linked-state').json()['hidden']['references'] == []
    assert client.get(leaf_path + '/linked-state').json()['hidden']['references'] == leaf_masks
    assert client.delete(f'/api/assets/{image}').status_code == 400


def test_permanent_card_deletion_rolls_back_on_invalid_trashed_descendant(studio):
    client, session, _ = studio
    root = new_project(client)
    path = f'/api/projects/{root}'
    target = client.post(path + '/cards', json={'title': 'Portrait'}).json()['id']
    image = upload(client, root, 'source')
    link = client.post(f'{path}/assets/{image}/reference', json={
        'role': 'style', 'target_card_id': target,
    }).json()['id']
    client.delete(f'{path}/cards/{target}').raise_for_status()
    leaf = child(client, child(client, root, 'Branch'), 'Leaf')
    leaf_path = f'/api/projects/{leaf}'
    client.post(leaf_path + '/linked-items/references/visibility', json={
        'origin_id': link, 'hidden': True, 'expected_version': client.get(leaf_path).json()['linked_version'],
    }).raise_for_status()
    client.delete(leaf_path).raise_for_status()

    def set_masks(ids):
        with session.begin() as s:
            project = s.get(Record, leaf)
            state = project.body['variant']
            layer = {**state['references'], 'hidden': ids}
            project.body = {**project.body, 'variant': {**state, 'references': layer}}

    archive = f'{path}/archived-cards/{target}'
    set_masks([link, 'missing'])
    assert client.delete(archive).status_code == 409
    with session() as s:
        assert s.get(Record, link) is not None
        assert s.get(Record, leaf).body['variant']['references']['hidden'] == [link, 'missing']
    set_masks([link])
    client.delete(archive).raise_for_status()
    with session() as s:
        assert s.get(Record, leaf).body['variant']['references']['hidden'] == []
        assert s.get(Record, link) is None


@pytest.mark.parametrize('generated', [False, True])
@pytest.mark.parametrize('card_scoped', [False, True])
def test_removed_reuse_only_retains_file_for_saved_generations(studio, generated, card_scoped):
    client, _, assets = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    reused = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
        'role': 'style', 'target_card_id': card if card_scoped else None,
    })
    assert reused.status_code == 201, reused.text
    ref = reused.json()
    if generated:
        run = client.post(f'/api/projects/{root}/cards/{card}/generate')
        assert run.status_code < 300, run.text
        assert ref['id'] in [item.get('reference_id') for item in run.json()[0]['snapshot']['references']]
    assert client.delete(f'/api/assets/{source}').status_code == 400
    assert client.delete(f"/api/assets/{ref['id']}/reference").status_code == 200
    removed = client.delete(f'/api/assets/{source}')
    assert removed.status_code == (400 if generated else 200), removed.text
    assert (assets / ref['path']).exists() is generated


@pytest.mark.parametrize('hidden', [False, True])
@pytest.mark.parametrize('create_path', ['duplicate', 'independent-variants'])
@pytest.mark.parametrize('role', ['style', 'composition'])
def test_copy_linked_character_keeps_reference_card_scope(studio, hidden, create_path, role):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    client.post(f'/api/projects/{root}/cards', json={'title': 'Pose'})
    source = upload(client, root, 'source')
    linked = child(client, root, 'Linked')
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    reuse = client.post(f'/api/projects/{linked}/assets/{source}/reference', json={
        'role': role, 'target_card_id': state['card_ids'][card], 'expected_version': state['version'],
    })
    assert reuse.status_code == 201, reuse.text
    descendant = child(client, linked, 'Descendant')
    if hidden:
        state = client.get(f'/api/projects/{descendant}/linked-state').json()
        response = client.post(f'/api/projects/{descendant}/linked-items/cards/visibility', json={
            'origin_id': card, 'hidden': True, 'expected_version': state['version'],
        })
        assert response.status_code == 200, response.text

    body = {'name': 'Copy'}
    if create_path == 'duplicate':
        body['include_references'] = True
    copy = client.post(f'/api/projects/{descendant}/{create_path}', json=body)

    assert copy.status_code == 201, copy.text
    copied = client.get(f"/api/projects/{copy.json()['id']}").json()
    copied_refs = [asset for asset in copied['assets'] + copied['reference_links'] if asset['role'] == role]
    if hidden:
        assert copied_refs == []
    else:
        portrait = next(card for card in copied['cards'] if card['title'] == 'Portrait')
        assert [asset.get('card_id') for asset in copied_refs] == [portrait['id']]


@pytest.mark.parametrize('detach_level', [None, 'owner', 'descendant'])
def test_linked_reference_follows_its_card_through_generation_and_detach(studio, detach_level):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    client.post(f'/api/projects/{root}/cards', json={'title': 'Pose'})
    image = upload(client, root, 'source')
    owner = child(client, root, 'Owner')
    descendant = child(client, owner, 'Descendant')
    grandchild = child(client, descendant, 'Grandchild')
    for level, role in [(owner, 'style'), (descendant, 'character')]:
        state = client.get(f'/api/projects/{level}/linked-state').json()
        reused = client.post(f'/api/projects/{level}/assets/{image}/reference', json={
            'role': role, 'target_card_id': state['card_ids'][card], 'expected_version': state['version'],
        })
        assert reused.status_code == 201, reused.text

    if detach_level:
        target = owner if detach_level == 'owner' else descendant
        state = client.get(f'/api/projects/{target}/linked-state').json()
        detach = client.post(f'/api/projects/{target}/detach-linked', json={'expected_version': state['version']})
        assert detach.status_code == 200, detach.text

    for project in [descendant, grandchild]:
        detail = client.get(f'/api/projects/{project}').json()
        cards = {item['title']: item['id'] for item in detail['cards']}
        scoped = [asset for asset in detail['assets'] + detail['reference_links'] if asset['role'] in ('style', 'character')]
        assert {asset['role']: asset['card_id'] for asset in scoped} == {
            'style': cards['Portrait'], 'character': cards['Portrait'],
        }
        for title, expected in [('Portrait', {'source', 'style', 'character1'}), ('Pose', {'source'})]:
            run = client.post(f"/api/projects/{project}/cards/{cards[title]}/generate")
            assert run.status_code < 300, run.text
            assert {ref['role'] for ref in run.json()[0]['snapshot']['references']} == expected


@pytest.mark.parametrize('operation', ['detach', 'preserve', 'remove_preserving'])
def test_single_card_localization_keeps_scoped_images_and_descendant_work(studio, operation):
    client, _, files = studio
    root = new_project(client)
    path = f'/api/projects/{root}'
    portrait, pose = [client.post(path + '/cards', json={'title': title}).json()['id']
                      for title in ('Portrait', 'Pose')]
    image = card_image(client, root, pose)
    scoped = client.post(f'{path}/assets/{image}/reference', json={
        'role': 'character', 'target_card_id': portrait,
    }).json()['id']
    shared = upload(client, root, 'character', 'green')
    branch = child(client, root, 'Branch')
    leaf = child(client, branch, 'Leaf')
    sibling = child(client, root, 'Sibling')
    branch_path = f'/api/projects/{branch}'
    leaf_path = f'/api/projects/{leaf}'
    state = client.get(branch_path + '/linked-state').json()
    local = state['card_ids'][portrait]
    client.post(f'{branch_path}/linked-cards/{local}/fields/prompt', json={
        'action': 'freeze', 'expected_version': state['version'],
    }).raise_for_status()
    state = client.get(leaf_path + '/linked-state').json()
    old_target = state['card_ids'][portrait]
    own = client.post(f'{leaf_path}/assets/{shared}/reference', json={
        'role': 'composition', 'target_card_id': old_target, 'expected_version': state['version'],
    }).json()['id']
    before = client.post(f'{leaf_path}/cards/{old_target}/generate').json()[0]
    original_files = set(files.iterdir())

    if operation == 'detach':
        version = client.get(branch_path).json()['linked_version']
        client.post(f'{branch_path}/linked-cards/{local}/detach', json={'expected_version': version}).raise_for_status()
    else:
        endpoint = f'{path}/cards/{portrait}'
        preview = client.get(endpoint + '/preservation').json()
        client.post(endpoint + '/preserve-and-remove', json={
            'confirmed': True, 'expected_versions': preview['versions'],
            'choices': {branch: operation, sibling: 'remove'},
        }).raise_for_status()
        client.post(f'{path}/archived-cards/{portrait}/restore').raise_for_status()

    detail = client.get(leaf_path).json()
    target = next(card for card in detail['cards'] if card['title'] == 'Portrait')
    assert target['linked']['inherited'] == (operation != 'remove_preserving')
    assert detail['runs'][0]['snapshot'] == before['snapshot']
    assert detail['runs'][0]['card_id'] == target['id']
    assert next(link for link in detail['reference_links'] if link['id'] == own)['card_id'] == target['id']
    assert set(files.iterdir()) == original_files
    assert {ref['id'] for ref in refs(client, sibling, 'character')} == {shared, scoped}
    assert client.get(path).json()['reference_links'][0]['card_id'] == portrait

    def inputs(card_id):
        run = client.post(f'{leaf_path}/cards/{card_id}/generate').json()[0]
        return [(ref['role'], ref['id']) for ref in run['snapshot']['references']]

    expected = [('character1', image), ('character2', shared), ('composition', shared)]
    assert inputs(target['id']) == expected
    other = next(card for card in detail['cards'] if card['title'] == 'Pose')
    assert inputs(other['id']) == [('character1', shared)]
    review = client.get(f'{path}/references/{scoped}/replacement').json()
    replace(client, root, scoped, review, {branch: 'preserve', sibling: 'remove'}).raise_for_status()
    assert inputs(target['id']) == expected
    version = client.get(leaf_path).json()['linked_version']
    client.post(leaf_path + '/detach-linked', json={'expected_version': version}).raise_for_status()
    run = client.post(f"{leaf_path}/cards/{target['id']}/generate").json()[0]
    assert [(ref['role'], (files / ref['path']).read_bytes()) for ref in run['snapshot']['references']] == [
        (ref['role'], (files / ref['path']).read_bytes()) for ref in before['snapshot']['references']
    ]


@pytest.mark.parametrize('choice', ['preserve', 'remove_preserving'])
def test_hidden_scoped_reference_blocks_removal_and_survives_archive_restore(studio, choice):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    branch = child(client, root, 'Branch')
    path = f'/api/projects/{branch}'
    state = client.get(path + '/linked-state').json()
    local = state['card_ids'][card]
    endpoint = f'/api/projects/{root}/cards/{card}'
    stale = client.get(endpoint + '/preservation').json()
    link = client.post(f'{path}/assets/{source}/reference', json={
        'role': 'style', 'target_card_id': local, 'expected_version': state['version'],
    }).json()['id']
    payload = {'confirmed': True, 'expected_versions': stale['versions'], 'choices': {branch: 'remove'}}
    assert client.post(endpoint + '/preserve-and-remove', json=payload).status_code == 409
    client.post(path + '/linked-items/cards/visibility', json={
        'origin_id': card, 'hidden': True, 'expected_version': client.get(path).json()['linked_version'],
    }).raise_for_status()
    preview = client.get(endpoint + '/preservation').json()
    assert preview['branches'][0]['blockers'][0]['reasons'] == ['local_changes']
    payload['expected_versions'] = preview['versions']
    assert client.post(endpoint + '/preserve-and-remove', json=payload).status_code == 409
    assert client.get(path).json()['linked_version'] == preview['versions'][branch]
    client.post(endpoint + '/preserve-and-remove', json={**payload, 'choices': {branch: choice}}).raise_for_status()
    detail = client.get(path).json()
    assert detail['cards'] == []
    archived, = detail['archived_cards']
    client.post(f'{path}/archived-cards/{local}/restore', json={
        'expected_version': detail['linked_version'], 'base_version': archived['edit_version'],
    }).raise_for_status()
    run = client.post(f'{path}/cards/{local}/generate').json()[0]
    assert [ref['reference_id'] for ref in run['snapshot']['references'] if ref['role'] == 'style'] == [link]


def test_detach_card_remaps_hidden_reference_and_legacy_asset_scope(studio):
    client, session, _ = studio
    root = new_project(client)
    origin = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    style = upload(client, root, 'style')
    branch = child(client, root, 'Branch')
    leaf = child(client, branch, 'Leaf')
    leaf_path = f'/api/projects/{leaf}'
    local = upload(client, leaf, 'composition', version=client.get(leaf_path).json()['linked_version'])
    with session.begin() as s:
        for key in (style, local):
            row = s.get(Record, key)
            row.body = {**row.body, 'card_id': origin}
    client.post(leaf_path + '/linked-items/references/visibility', json={
        'origin_id': style, 'hidden': True, 'expected_version': client.get(leaf_path).json()['linked_version'],
    }).raise_for_status()
    state = client.get(f'/api/projects/{branch}/linked-state').json()
    target = state['card_ids'][origin]
    client.post(f'/api/projects/{branch}/linked-cards/{target}/detach', json={
        'expected_version': state['version'],
    }).raise_for_status()
    state = client.get(leaf_path + '/linked-state').json()
    hidden, = state['hidden']['references']
    assert hidden != style
    card = state['card_ids'][target]
    run = client.post(f'{leaf_path}/cards/{card}/generate').json()[0]
    assert [ref['id'] for ref in run['snapshot']['references']] == [local]
    client.post(leaf_path + '/linked-items/references/visibility', json={
        'origin_id': hidden, 'hidden': False, 'expected_version': state['version'],
    }).raise_for_status()
    run = client.post(f'{leaf_path}/cards/{card}/generate').json()[0]
    assert [ref['id'] for ref in run['snapshot']['references']] == [style, local]


def test_nested_hidden_card_copies_keep_independent_reference_masks(studio):
    client, _, _ = studio
    root = new_project(client)
    endpoint = f'/api/projects/{root}/cards'
    origin = client.post(endpoint, json={'title': 'Portrait'}).json()['id']
    image = card_image(client, root, origin)
    client.post(f'/api/projects/{root}/assets/{image}/reference', json={
        'role': 'style', 'target_card_id': origin,
    }).raise_for_status()
    branch = child(client, root, 'Branch')
    leaf = child(client, branch, 'Leaf')
    for owner, role in ((branch, 'character'), (leaf, 'composition')):
        path = f'/api/projects/{owner}'
        state = client.get(path + '/linked-state').json()
        client.post(f'{path}/assets/{image}/reference', json={
            'role': role, 'target_card_id': state['card_ids'][origin], 'expected_version': state['version'],
        }).raise_for_status()
    client.post(f'/api/projects/{branch}/linked-items/cards/visibility', json={
        'origin_id': origin, 'hidden': True, 'expected_version': client.get(f'/api/projects/{branch}').json()['linked_version'],
    }).raise_for_status()
    preview = client.get(f'{endpoint}/{origin}/preservation').json()
    result = client.post(f'{endpoint}/{origin}/preserve-and-remove', json={
        'confirmed': True, 'expected_versions': preview['versions'], 'choices': {branch: 'remove_preserving'},
    })
    assert result.status_code == 200, result.text
    for owner in (leaf, branch):
        path = f'/api/projects/{owner}'
        detail = client.get(path).json()
        archived, = detail['archived_cards']
        card = archived['id']
        client.post(f'{path}/archived-cards/{card}/restore', json={
            'expected_version': detail['linked_version'], 'base_version': archived['edit_version'],
        }).raise_for_status()
        run = client.post(f'{path}/cards/{card}/generate').json()[0]
        expected = [('style', image), ('character1', image)]
        if owner == leaf:
            expected.append(('composition', image))
        assert [(ref['role'], ref['id']) for ref in run['snapshot']['references']] == expected


@pytest.mark.parametrize('scoped', [False, True])
def test_reuse_on_root_rejects_reference_overflow_in_linked_child(studio, scoped):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    linked = child(client, root, 'Linked')
    for _ in range(3):
        state = client.get(f'/api/projects/{linked}/linked-state').json()
        if scoped:
            image = card_image(client, linked, state['card_ids'][card])
            response = client.post(f'/api/projects/{linked}/assets/{image}/reference', json={
                'role': 'character', 'target_card_id': state['card_ids'][card],
                'expected_version': state['version'],
            })
            assert response.status_code == 201, response.text
        else:
            upload(client, linked, 'character', version=state['version'])
    before = client.get(f'/api/projects/{linked}/linked-state').json()['version']

    response = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
        'role': 'character', 'target_card_id': card,
    })

    assert response.status_code == 409, response.text
    assert refs(client, root, 'character') == []
    assert len(refs(client, linked, 'character')) == 3
    assert client.get(f'/api/projects/{linked}/linked-state').json()['version'] == before


@pytest.mark.parametrize('role', ['source', 'style', 'composition'])
def test_project_upload_only_replaces_project_reference(studio, role):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    if role != 'source':
        upload(client, root, role)
    reuse = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
        'role': role, 'target_card_id': card,
    })
    assert reuse.status_code == 201, reuse.text

    replacement = upload(client, root, role, 'blue')

    assert {asset['id']: asset.get('card_id') for asset in refs(client, root, role)} == {
        replacement: None, reuse.json()['id']: card,
    }


def test_composition_counts_against_total_and_overrides_only_its_role(studio):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    style = upload(client, root, 'style')
    characters = [upload(client, root, 'character') for _ in range(3)]
    endpoint = f'/api/projects/{root}/assets/{source}/reference'
    payload = {'role': 'composition', 'target_card_id': card}
    assert client.post(endpoint, json=payload).status_code == 409
    assert not refs(client, root, 'composition')

    client.delete(f'/api/assets/{characters.pop()}/reference').raise_for_status()
    shared = upload(client, root, 'composition')
    scoped = client.post(endpoint, json=payload)
    assert scoped.status_code == 201, scoped.text
    run = client.post(f'/api/projects/{root}/cards/{card}/generate')
    run.raise_for_status()
    expected = {'source': source, 'style': style, 'character1': characters[0],
                'character2': characters[1], 'composition': scoped.json()['id']}
    assert {ref['role']: ref.get('reference_id', ref['id']) for ref in run.json()[0]['snapshot']['references']} == expected
    client.delete(f"/api/assets/{scoped.json()['id']}/reference").raise_for_status()
    assert [ref['id'] for ref in refs(client, root, 'composition')] == [shared]
    saved = client.get(f'/api/projects/{root}').json()['runs'][0]['snapshot']
    assert {ref['role']: ref.get('reference_id', ref['id']) for ref in saved['references']} == expected


def test_project_upload_checks_character_reference_capacity_per_card(studio):
    client, _, assets = studio
    root = new_project(client)
    source = upload(client, root, 'source')
    for title in ('Portrait', 'Pose'):
        card = client.post(f'/api/projects/{root}/cards', json={'title': title}).json()['id']
        for image in (source, card_image(client, root, card)):
            reuse = client.post(f'/api/projects/{root}/assets/{image}/reference', json={
                'role': 'character', 'target_card_id': card,
            })
            assert reuse.status_code == 201, reuse.text
    upload(client, root, 'character')
    before = set(assets.iterdir())

    response = client.post(f'/api/projects/{root}/assets', data={'role': 'character'},
                           files={'file': ('extra.png', png('blue'), 'image/png')})

    assert response.status_code == 409, response.text
    assert len(refs(client, root, 'character')) == 5
    assert set(assets.iterdir()) == before


@pytest.mark.parametrize('limited_role', ['character', 'total'])
def test_configured_limits_apply_to_each_card_and_linked_descendants(studio, monkeypatch, limited_role):
    client, _, _ = studio
    limits = reference_limits.get_reference_limits().copy()
    limits[limited_role] = 1 if limited_role == 'character' else 2
    monkeypatch.setattr(reference_limits, 'get_reference_limits', lambda: limits)
    monkeypatch.setattr(linked_persistence, 'get_reference_limits', lambda: limits)
    root = new_project(client)
    cards = [client.post(f'/api/projects/{root}/cards', json={'title': title}).json()['id']
             for title in ('Portrait', 'Pose')]
    source = upload(client, root, 'source')
    linked = child(client, root, 'Linked')
    for card in cards:
        response = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
            'role': 'character', 'target_card_id': card,
        })
        assert response.status_code == 201, response.text

    before = client.get(f'/api/projects/{linked}/linked-state').json()['version']
    image = card_image(client, root, cards[0])
    response = client.post(f'/api/projects/{root}/assets/{image}/reference', json={
        'role': 'character', 'target_card_id': cards[0],
    })
    assert response.status_code == 409, response.text
    assert len(refs(client, root, 'character')) == 2
    assert client.get(f'/api/projects/{linked}/linked-state').json()['version'] == before


def test_hidden_card_references_do_not_count_toward_effective_limits(studio, monkeypatch):
    client, _, _ = studio
    root = new_project(client)
    hidden_card = client.post(f'/api/projects/{root}/cards', json={'title': 'Hidden'}).json()['id']
    visible_card = client.post(f'/api/projects/{root}/cards', json={'title': 'Visible'}).json()['id']
    source = upload(client, root, 'source')
    scoped = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
        'role': 'character', 'target_card_id': hidden_card,
    })
    assert scoped.status_code == 201, scoped.text
    assert client.delete(f'/api/assets/{source}/reference').status_code == 200
    linked = child(client, root, 'Linked')
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    response = client.post(f'/api/projects/{linked}/linked-items/cards/visibility', json={
        'origin_id': hidden_card, 'hidden': True, 'expected_version': state['version'],
    })
    assert response.status_code == 200, response.text

    limits = {**reference_limits.get_reference_limits(), 'total': 1}
    monkeypatch.setattr(linked_persistence, 'get_reference_limits', lambda: limits)
    monkeypatch.setattr(reference_limits, 'get_reference_limits', lambda: limits)
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    uploaded = client.post(
        f'/api/projects/{linked}/assets',
        data={'role': 'style', 'expected_version': state['version']},
        files={'file': ('new.png', png('blue'), 'image/png')},
    )
    assert uploaded.status_code == 201, uploaded.text

    state = client.get(f'/api/projects/{linked}/linked-state').json()
    run = client.post(f"/api/projects/{linked}/cards/{state['card_ids'][visible_card]}/generate")
    assert run.status_code < 300, run.text
    assert [ref.get('reference_id', ref['id']) for ref in run.json()[0]['snapshot']['references']] == [uploaded.json()['id']]

    unhide = client.post(f'/api/projects/{linked}/linked-items/cards/visibility', json={
        'origin_id': hidden_card, 'hidden': False, 'expected_version': state['version'],
    })
    assert unhide.status_code == 409, unhide.text


def test_reuse_requires_explicit_removal_above_singleton_limit(studio, monkeypatch):
    client, _, _ = studio
    limits = {**reference_limits.get_reference_limits(), 'character': 2}
    monkeypatch.setattr(reference_limits, 'get_reference_limits', lambda: limits)
    monkeypatch.setattr(linked_persistence, 'get_reference_limits', lambda: limits)
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    first = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
        'role': 'character', 'target_card_id': card,
    })
    other = card_image(client, root, card)
    second = client.post(f'/api/projects/{root}/assets/{other}/reference', json={
        'role': 'character', 'target_card_id': card,
    })
    assert first.status_code == second.status_code == 201

    third = card_image(client, root, card, 'green')
    rejected = client.post(f'/api/projects/{root}/assets/{third}/reference', json={
        'role': 'character', 'target_card_id': card,
    })
    assert rejected.status_code == 409
    assert {asset['id'] for asset in refs(client, root, 'character')} == {
        first.json()['id'], second.json()['id'],
    }

    replaced = client.post(f'/api/projects/{root}/assets/{third}/reference', json={
        'role': 'character', 'target_card_id': card,
        'remove_reference_ids': [first.json()['id']],
    })
    assert replaced.status_code == 201, replaced.text
    assert {asset['id'] for asset in refs(client, root, 'character')} == {
        second.json()['id'], replaced.json()['id'],
    }


def test_project_upload_at_capacity_requires_explicit_removal_without_cards(studio):
    client, _, assets = studio
    root = new_project(client)
    original = [upload(client, root, 'character') for _ in range(3)]
    before = set(assets.iterdir())
    rejected = client.post(f'/api/projects/{root}/assets', data={'role': 'character'},
                           files={'file': ('extra.png', png('blue'), 'image/png')})
    assert rejected.status_code == 400
    assert {asset['id'] for asset in refs(client, root, 'character')} == set(original)
    assert set(assets.iterdir()) == before

    replacement = client.post(
        f'/api/projects/{root}/assets',
        data={'role': 'character', 'remove_reference_ids': original[0]},
        files={'file': ('new.png', png('blue'), 'image/png')},
    )
    assert replacement.status_code == 201, replacement.text
    assert {asset['id'] for asset in refs(client, root, 'character')} == {
        *original[1:], replacement.json()['id'],
    }


def test_composition_workflow_exposes_mapping_and_requires_image(studio):
    client, _, _ = studio
    root = new_project(client)
    workflow = client.post('/api/workflows', json={
        'name': 'Layout',
        'graph': {'1': {'class_type': 'Example', 'inputs': {'prompt': '', 'layout': ''}}},
        'mappings': {'prompt': ['1', 'prompt'], 'composition': ['1', 'layout']},
        'outputs': ['1'],
    })
    workflow.raise_for_status()
    comfy = next(p for p in client.get('/api/providers').json() if p['id'] == 'comfyui')
    capabilities = comfy['workflows'][0]['capabilities']
    assert capabilities['image_editing'] and capabilities['reference_roles'] == ['composition']
    card = client.post(f'/api/projects/{root}/cards', json={
        'title': 'Portrait', 'provider': 'comfyui', 'parameters': {}, 'workflow_id': workflow.json()['id'],
    }).json()['id']
    endpoint = f'/api/projects/{root}/cards/{card}/generate'
    assert 'requires an image for composition' in client.post(endpoint).json()['detail']
    layout = upload(client, root, 'composition')
    run = client.post(endpoint)
    run.raise_for_status()
    snapshot = run.json()[0]['snapshot']
    assert snapshot['workflow']['mappings']['composition'] == ['1', 'layout']
    assert [(ref['role'], ref['id']) for ref in snapshot['references']] == [('composition', layout)]


def one_character_slot_workflow(client):
    workflow = client.post('/api/workflows', json={
        'name': 'One character slot',
        'graph': {'1': {'class_type': 'Example', 'inputs': {'prompt': '', 'image': '', 'source': ''}}},
        'mappings': {'prompt': ['1', 'prompt'], 'character1': ['1', 'image'], 'source': ['1', 'source']},
        'outputs': ['1'],
    })
    assert workflow.status_code == 201, workflow.text
    return workflow.json()['id']


def test_linked_card_edit_rejects_workflow_without_project_reference_mapping(studio):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    upload(client, root, 'style')
    linked = child(client, root, 'Linked')
    state = client.get(f'/api/projects/{linked}/linked-state').json()

    response = client.put(f"/api/projects/{linked}/linked-cards/{state['card_ids'][card]}", json={
        'title': 'Portrait', 'provider': 'comfyui', 'parameters': {},
        'workflow_id': one_character_slot_workflow(client), 'expected_version': state['version'],
    })

    assert response.status_code == 409, response.text
    assert 'no mapping for style' in response.json()['detail']
    assert client.get(f'/api/projects/{linked}/linked-state').json()['version'] == state['version']


def test_linked_project_upload_can_remove_inherited_card_reference(studio):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    reused = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
        'role': 'character', 'target_card_id': card,
    })
    assert reused.status_code == 201, reused.text
    inherited_id = reused.json()['id']
    linked = child(client, root, 'Linked')
    state = client.get(f'/api/projects/{linked}/linked-state').json()

    response = client.post(
        f'/api/projects/{linked}/assets',
        data={'role': 'character', 'expected_version': state['version'], 'remove_reference_ids': inherited_id},
        files={'file': ('new.png', png('blue'), 'image/png')},
    )

    assert response.status_code == 201, response.text
    assert [asset['id'] for asset in refs(client, linked, 'character')] == [response.json()['id']]
    assert [asset['id'] for asset in refs(client, root, 'character')] == [inherited_id]


@pytest.mark.parametrize('linked', [False, True])
def test_project_upload_preserves_single_slot_card_override(studio, linked):
    client, _, assets = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={
        'title': 'Portrait', 'provider': 'comfyui', 'parameters': {},
        'workflow_id': one_character_slot_workflow(client),
    }).json()['id']
    source = upload(client, root, 'source')
    owner = child(client, root, 'Linked') if linked else root
    payload = {'role': 'character', 'target_card_id': card}
    if linked:
        state = client.get(f'/api/projects/{owner}/linked-state').json()
        payload.update(target_card_id=state['card_ids'][card], expected_version=state['version'])
    reuse = client.post(f'/api/projects/{owner}/assets/{source}/reference', json=payload)
    assert reuse.status_code == 201, reuse.text
    before = set(assets.iterdir())

    response = client.post(f'/api/projects/{root}/assets', data={'role': 'character'},
                           files={'file': ('extra.png', png('blue'), 'image/png')})

    assert response.status_code == 201, response.text
    assert set(assets.iterdir()) == before | {assets / response.json()['path']}
    owner_card = payload['target_card_id']
    run = client.post(f'/api/projects/{owner}/cards/{owner_card}/generate')
    assert run.status_code < 300, run.text
    assert [ref.get('reference_id', ref['id']) for ref in run.json()[0]['snapshot']['references']
            if ref['role'] == 'character1'] == [reuse.json()['id']]


@pytest.mark.parametrize('role', ['character', 'style', 'composition'])
def test_reuse_respects_descendant_workflow_capacity(studio, role):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    linked = child(client, root, 'Uses ComfyUI')
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    linked_card = state['card_ids'][card]
    edited = client.put(f'/api/projects/{linked}/linked-cards/{linked_card}', json={
        'title': 'Portrait', 'provider': 'comfyui', 'parameters': {},
        'workflow_id': one_character_slot_workflow(client), 'expected_version': state['version'],
    })
    assert edited.status_code == 200, edited.text
    endpoint = f'/api/projects/{root}/assets/{source}/reference'
    payload = {'role': role, 'target_card_id': card}
    first = client.post(endpoint, json={**payload, 'role': 'character'})
    assert first.status_code == 201, first.text
    character_reference = first.json()['id']
    before = client.get(f'/api/projects/{linked}/linked-state').json()['version']

    other = card_image(client, root, card)
    rejected = client.post(f'/api/projects/{root}/assets/{other}/reference', json=payload)

    assert rejected.status_code == 409, rejected.text
    reason = 'at most 1 character' if role == 'character' else f'no mapping for {role}'
    assert reason in rejected.json()['detail']
    assert [asset['id'] for asset in refs(client, root, role)] == (
        [character_reference] if role == 'character' else []
    )
    assert client.get(f'/api/projects/{linked}/linked-state').json()['version'] == before
    run = client.post(f'/api/projects/{linked}/cards/{linked_card}/generate')
    assert run.status_code < 300, run.text
    assert [ref.get('reference_id', ref['id']) for ref in run.json()[0]['snapshot']['references'] if ref['role'] != 'source'] == [
        character_reference,
    ]


def test_branch_removal_preserves_reference_scope_on_the_descendant_card(studio):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    owner = child(client, root, 'Owner')
    keep = child(client, owner, 'Keep')
    state = client.get(f'/api/projects/{owner}/linked-state').json()
    reuse = client.post(f'/api/projects/{owner}/assets/{source}/reference', json={
        'role': 'style', 'target_card_id': state['card_ids'][card], 'expected_version': state['version'],
    })
    assert reuse.status_code == 201, reuse.text
    ref = reuse.json()['id']
    endpoint = f'/api/projects/{owner}/references/{ref}'
    preview = client.get(f'{endpoint}/preservation')
    assert preview.status_code == 200, preview.text

    removal = client.post(f'{endpoint}/preserve-and-remove', json={
        'expected_versions': preview.json()['versions'], 'confirmed': True,
        'choices': {keep: 'preserve'},
    })

    assert removal.status_code == 200, removal.text
    assert refs(client, owner, 'style') == []
    detail = client.get(f'/api/projects/{keep}').json()
    assert [asset['card_id'] for asset in detail['assets'] + detail['reference_links'] if asset['role'] == 'style'] == [
        detail['cards'][0]['id'],
    ]


def test_replace_source_offers_branch_choices_and_keeps_run_snapshots(request):
    client, session, assets = request.getfixturevalue('studio')
    root = new_project(client)
    old = upload(client, root, 'source')
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    keep = child(client, root, 'Keep')
    use = child(client, root, 'Use new')
    grand = child(client, keep, 'Grandchild')
    projected = client.get(f'/api/projects/{grand}/linked-state').json()['card_ids'][card]
    run = client.post(f'/api/projects/{grand}/cards/{projected}/generate').json()[0]
    preview = client.get(f'/api/projects/{root}/references/{old}/replacement')
    assert preview.status_code == 200, preview.text
    branches = {branch['id']: branch for branch in preview.json()['branches']}
    assert branches[keep]['replacement_blockers'] == branches[use]['replacement_blockers'] == []
    result = replace(client, root, old, preview.json(), {keep: 'preserve', use: 'remove'})
    assert result.status_code == 201, result.text
    new = result.json()['replacement_id']
    assert refs(client, root)[0]['id'] == refs(client, use)[0]['id'] == new
    kept = refs(client, keep)[0]
    assert kept['id'] not in (old, new) and refs(client, grand)[0]['id'] == kept['id']
    with session() as s:
        assert s.get(Record, old).body['role'] == 'archived'
        assert (assets / s.get(Record, kept['id']).body['path']).read_bytes() == (assets / s.get(Record, old).body['path']).read_bytes()
    assert client.get(f'/api/projects/{grand}').json()['runs'][0]['snapshot'] == run['snapshot']


def test_replace_inherited_source_keeps_ancestor_and_validates_descendant_limits(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    old = upload(client, root, 'source')
    target = child(client, root, 'Target')
    blocked = child(client, target, 'Has local source')
    state = client.get(f'/api/projects/{blocked}/linked-state').json()
    assert client.post(f'/api/projects/{blocked}/linked-items/references/visibility', json={
        'expected_version': state['version'], 'origin_id': old, 'hidden': True,
    }).status_code == 200
    version = client.get(f'/api/projects/{blocked}/linked-state').json()['version']
    local = upload(client, blocked, 'source', 'green', version)
    preview = client.get(f'/api/projects/{target}/references/{old}/replacement').json()
    assert preview['branches'][0]['replacement_blockers'][0]['id'] == blocked
    result = replace(client, target, old, preview, {blocked: 'remove'})
    assert result.status_code == 409, result.text
    assert refs(client, target)[0]['id'] == old and refs(client, blocked)[0]['id'] == local
    result = replace(client, target, old, preview, {blocked: 'preserve'})
    assert result.status_code == 201, result.text
    assert refs(client, root)[0]['id'] == old
    assert refs(client, target)[0]['id'] == result.json()['replacement_id']
    assert refs(client, blocked)[0]['id'] == local


@pytest.mark.parametrize('visibility', ['override', 'hidden_card'])
def test_replacement_preview_uses_effective_card_references(request, monkeypatch, visibility):
    client, _, _ = request.getfixturevalue('studio')
    limits = reference_limits.get_reference_limits().copy()
    monkeypatch.setattr(reference_limits, 'get_reference_limits', lambda: limits)
    monkeypatch.setattr(linked_persistence, 'get_reference_limits', lambda: limits)
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    old = upload(client, root, 'source')
    target = child(client, root, 'Target')

    if visibility == 'override':
        state = client.get(f'/api/projects/{target}/linked-state').json()
        response = client.post(f'/api/projects/{target}/assets/{old}/reference', json={
            'role': 'source', 'target_card_id': state['card_ids'][card],
            'expected_version': state['version'],
        })
        assert response.status_code == 201, response.text
    else:
        response = client.post(f'/api/projects/{root}/assets/{old}/reference', json={
            'role': 'source', 'target_card_id': card,
        })
        assert response.status_code == 201, response.text
        state = client.get(f'/api/projects/{target}/linked-state').json()
        hidden = client.post(f'/api/projects/{target}/linked-items/cards/visibility', json={
            'origin_id': card, 'hidden': True, 'expected_version': state['version'],
        })
        assert hidden.status_code == 200, hidden.text

    preview = client.get(f'/api/projects/{root}/references/{old}/replacement')
    assert preview.status_code == 200, preview.text
    blockers = preview.json()['branches'][0]['replacement_blockers']
    assert blockers == []


def test_replacement_preview_keeps_card_scope_for_replacement_candidate(studio, monkeypatch):
    client, _, _ = studio
    limits = reference_limits.get_reference_limits().copy()
    monkeypatch.setattr(reference_limits, 'get_reference_limits', lambda: limits)
    monkeypatch.setattr(linked_persistence, 'get_reference_limits', lambda: limits)
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    shared = upload(client, root, 'source')
    scoped = client.post(f'/api/projects/{root}/assets/{shared}/reference', json={
        'role': 'source', 'target_card_id': card,
    })
    assert scoped.status_code == 201, scoped.text
    target = child(client, root, 'Target')

    preview = client.get(f"/api/projects/{root}/references/{scoped.json()['id']}/replacement")

    assert preview.status_code == 200, preview.text
    branch = preview.json()['branches'][0]
    assert branch['id'] == target
    assert branch['replacement_blockers'] == []


def test_replacement_failure_and_stale_review_do_not_change_files_or_state(request, monkeypatch):
    from app import linked_lifecycle

    client, _, assets = request.getfixturevalue('studio')
    root = new_project(client)
    old = upload(client, root, 'source')
    keep = child(client, root, 'Keep')
    preview = client.get(f'/api/projects/{root}/references/{old}/replacement').json()
    before = {item.name for item in assets.iterdir()}
    assert replace(client, root, old, preview, {}, confirmed=False).status_code == 400
    assert replace(client, root, old, preview, {}).status_code == 409
    assert {item.name for item in assets.iterdir()} == before
    original_copy = linked_lifecycle.shutil.copyfileobj
    def fail_copy(*args, **kwargs):
        raise OSError('copy failed')
    monkeypatch.setattr(linked_lifecycle.shutil, 'copyfileobj', fail_copy)
    failed = replace(client, root, old, preview, {keep: 'preserve'})
    assert failed.status_code == 409, failed.text
    assert {item.name for item in assets.iterdir()} == before
    assert refs(client, root)[0]['id'] == refs(client, keep)[0]['id'] == old
    monkeypatch.setattr(linked_lifecycle.shutil, 'copyfileobj', original_copy)
    assert client.patch(f'/api/projects/{root}/instructions', json={'instructions': 'Changed'}).status_code == 200
    assert replace(client, root, old, preview, {keep: 'preserve'}).status_code == 409
    assert {item.name for item in assets.iterdir()} == before


def test_removing_inherited_reference_can_preserve_or_remove_each_child_branch(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    old = upload(client, root, 'source')
    target = child(client, root, 'Target')
    keep = child(client, target, 'Keep')
    remove = child(client, target, 'Remove')
    preview = client.get(f'/api/projects/{target}/references/{old}/preservation')
    assert preview.status_code == 200, preview.text
    result = client.post(f'/api/projects/{target}/references/{old}/preserve-and-remove', json={
        'expected_versions': preview.json()['versions'], 'choices': {keep: 'preserve', remove: 'remove'}, 'confirmed': True,
    })
    assert result.status_code == 200, result.text
    assert refs(client, root)[0]['id'] == old
    assert not refs(client, target) and not refs(client, remove)
    assert len(refs(client, keep)) == 1 and refs(client, keep)[0]['id'] != old


def test_replacement_rejects_bad_image_and_missing_confirmation(request):
    client, _, assets = request.getfixturevalue('studio')
    root = new_project(client)
    old = upload(client, root, 'style')
    preview = client.get(f'/api/projects/{root}/references/{old}/replacement').json()
    before = {item.name for item in assets.iterdir()}
    target = f'/api/projects/{root}/references/{old}/replace'
    review = json.dumps({'confirmed': True, 'expected_versions': preview['versions'], 'choices': {}})
    assert client.post(target, data={'review': review}, files={'file': ('bad.png', b'bad image', 'image/png')}).status_code == 400
    assert client.post(target, data={'review': '{'}, files={'file': ('x.png', png('blue'), 'image/png')}).status_code == 422
    assert refs(client, root, 'style')[0]['id'] == old
    assert {item.name for item in assets.iterdir()} == before


def test_competing_replacement_reviews_cannot_apply_twice(request):
    client, _, assets = request.getfixturevalue('studio')
    root = new_project(client)
    old = upload(client, root, 'source')
    keep = child(client, root, 'Keep')
    first = client.get(f'/api/projects/{root}/references/{old}/replacement').json()
    second = client.get(f'/api/projects/{root}/references/{old}/replacement').json()
    result = replace(client, root, old, first, {keep: 'preserve'})
    assert result.status_code == 201, result.text
    before = {item.name for item in assets.iterdir()}
    root_refs, child_refs = refs(client, root), refs(client, keep)
    rejected = replace(client, root, old, second, {keep: 'remove'})
    assert rejected.status_code == 409, rejected.text
    assert refs(client, root) == root_refs and refs(client, keep) == child_refs
    assert {item.name for item in assets.iterdir()} == before


def test_replacement_review_rejects_new_descendant(request):
    client, _, assets = request.getfixturevalue('studio')
    root = new_project(client)
    old = upload(client, root, 'source')
    keep = child(client, root, 'Keep')
    preview = client.get(f'/api/projects/{root}/references/{old}/replacement').json()
    grandchild = child(client, keep, 'New descendant')
    before = {item.name for item in assets.iterdir()}
    result = replace(client, root, old, preview, {keep: 'preserve'})
    assert result.status_code == 409, result.text
    assert all(refs(client, project)[0]['id'] == old for project in (root, keep, grandchild))
    assert {item.name for item in assets.iterdir()} == before


def test_simultaneous_replacement_reviews_serialize_and_only_one_succeeds(request):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    client, _, assets = request.getfixturevalue('studio')
    root = new_project(client)
    old = upload(client, root, 'source')
    keep = child(client, root, 'Keep')
    preview = client.get(f'/api/projects/{root}/references/{old}/replacement').json()
    start = Barrier(2)

    def submit(choice):
        review = {'confirmed': True, 'expected_versions': preview['versions'], 'choices': {keep: choice}}
        start.wait(timeout=5)
        return client.post(
            f'/api/projects/{root}/references/{old}/replace',
            data={'review': json.dumps(review)},
            files={'file': ('replacement.png', png('blue'), 'image/png')},
        )

    before = {item.name for item in assets.iterdir()}
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(submit, ('preserve', 'remove')))

    assert sorted(response.status_code for response in responses) == [201, 409]
    winner = next(response for response in responses if response.status_code == 201)
    replacement_id = winner.json()['replacement_id']
    assert refs(client, root)[0]['id'] == replacement_id
    assert len(refs(client, keep)) == 1
    child_reference = refs(client, keep)[0]
    assert child_reference['id'] != old
    # The loser must not leave an extra replacement image.
    current = {item.name for item in assets.iterdir()}
    assert len(current - before) in (1, 2)  # replacement and, if preserved, one copy
    assert len(refs(client, root)) == 1


@pytest.mark.parametrize('operation', ['upload', 'reuse'])
@pytest.mark.parametrize('linked', [False, True])
def test_removing_override_and_shadowed_reference_allows_new_reference(studio, monkeypatch, operation, linked):
    client, session, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    shared = upload(client, root, 'source')
    local = client.post(f'/api/projects/{root}/assets/{shared}/reference', json={
        'role': 'source', 'target_card_id': card,
    })
    assert local.status_code == 201, local.text
    local_id = local.json()['id']
    project = child(client, root, 'Linked') if linked else root
    state = client.get(f'/api/projects/{project}/linked-state').json() if linked else None
    target_card = state['card_ids'][card] if linked else card
    image = 'gallery-output'
    with session.begin() as s:
        s.add(Record(id=image, kind='asset', project_id=project, body={
            'role': 'output', 'path': s.get(Record, shared).body['path'], 'name': 'Output',
        }))
    limits = {**reference_limits.get_reference_limits(), 'total': 1}
    monkeypatch.setattr(linked_persistence, 'get_reference_limits', lambda: limits)
    monkeypatch.setattr(reference_limits, 'get_reference_limits', lambda: limits)

    if operation == 'upload':
        response = client.post(f'/api/projects/{project}/assets',
            data={'role': 'style', 'remove_reference_ids': [local_id, shared],
                  **({'expected_version': state['version']} if linked else {})},
            files={'file': ('new.png', png('blue'), 'image/png')})
    else:
        response = client.post(f'/api/projects/{project}/assets/{image}/reference', json={
            'role': 'style', 'target_card_id': target_card, 'remove_reference_ids': [local_id, shared],
            **({'expected_version': state['version']} if linked else {}),
        })
    assert response.status_code == 201, response.text
    assert not refs(client, project, 'source')
    assert [ref['id'] for ref in refs(client, project, 'style')] == [response.json()['id']]
    if linked:
        assert {ref['id'] for ref in refs(client, root, 'source')} == {shared, local_id}


@pytest.mark.parametrize('hidden_depth', [1, 2])
@pytest.mark.parametrize('role', ['source', 'style', 'character'])
def test_scoped_reuse_ignores_hidden_target_in_descendants(studio, hidden_depth, role):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Target'}).json()['id']
    client.post(f'/api/projects/{root}/cards', json={'title': 'Other'})
    source = upload(client, root, 'source')
    linked = child(client, root, 'Linked')
    grandchild = child(client, linked, 'Grandchild')
    hidden_project = linked if hidden_depth == 1 else grandchild

    def change_visibility(hidden):
        state = client.get(f'/api/projects/{hidden_project}/linked-state').json()
        response = client.post(f'/api/projects/{hidden_project}/linked-items/cards/visibility', json={
            'origin_id': card, 'hidden': hidden, 'expected_version': state['version'],
        })
        assert response.status_code == 200, response.text

    change_visibility(True)
    response = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
        'role': role, 'target_card_id': card,
    })
    assert response.status_code == 201, response.text
    reference_id = response.json()['id']
    detail = client.get(f'/api/projects/{grandchild}').json()
    assert [item['title'] for item in detail['cards']] == ['Other']
    run = client.post(f"/api/projects/{grandchild}/cards/{detail['cards'][0]['id']}/generate")
    assert run.status_code < 300, run.text
    assert reference_id not in {ref.get('reference_id') for ref in run.json()[0]['snapshot']['references']}

    change_visibility(False)
    state = client.get(f'/api/projects/{grandchild}/linked-state').json()
    run = client.post(f"/api/projects/{grandchild}/cards/{state['card_ids'][card]}/generate")
    assert run.status_code < 300, run.text
    assert reference_id in {ref.get('reference_id') for ref in run.json()[0]['snapshot']['references']}


@pytest.mark.parametrize('operation', ['upload', 'reuse'])
def test_removing_inherited_override_and_shared_references_validates_final_state(studio, monkeypatch, operation):
    from uuid import UUID
    from app.services import assets

    client, _, files = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    with monkeypatch.context() as ids:
        ids.setattr(assets, 'uuid4', lambda: UUID(int=1))
        override = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
            'role': 'character', 'target_card_id': card,
        })
    assert override.status_code == 201, override.text
    shared = [upload(client, root, 'character') for _ in range(2)]
    linked = child(client, root, 'Linked')
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    edited = client.put(f"/api/projects/{linked}/linked-cards/{state['card_ids'][card]}", json={
        'title': 'Portrait', 'provider': 'comfyui', 'parameters': {},
        'workflow_id': one_character_slot_workflow(client), 'expected_version': state['version'],
    })
    assert edited.status_code == 200, edited.text
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    endpoint = f'/api/projects/{linked}/assets'
    override_id = override.json()['id']

    def replace_selected(selected):
        if operation == 'upload':
            return client.post(endpoint, data={
                'role': 'source', 'expected_version': state['version'],
                'remove_reference_ids': selected,
            }, files={'file': ('new.png', png('blue'), 'image/png')})
        return client.post(f'{endpoint}/{source}/reference', json={
            'role': 'source', 'target_card_id': state['card_ids'][card],
            'expected_version': state['version'], 'remove_reference_ids': selected,
        })

    before = set(files.iterdir())
    rejected = replace_selected([override_id])
    assert rejected.status_code == 409, rejected.text
    assert set(files.iterdir()) == before
    assert client.get(f'/api/projects/{linked}/linked-state').json()['version'] == state['version']

    replaced = replace_selected([*shared, override_id])
    assert replaced.status_code == 201, replaced.text
    assert not refs(client, linked, 'character')
    assert {ref['id'] for ref in refs(client, root, 'character')} == {*shared, override_id}


@pytest.mark.parametrize('operation', ['upload', 'reuse'])
def test_hidden_card_reference_cannot_be_selected_for_removal(studio, operation):
    client, _, files = studio
    root = new_project(client)
    hidden_card = client.post(f'/api/projects/{root}/cards', json={'title': 'Hidden'}).json()['id']
    visible_card = client.post(f'/api/projects/{root}/cards', json={'title': 'Visible'}).json()['id']
    source = upload(client, root, 'source')
    scoped = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
        'role': 'character', 'target_card_id': hidden_card,
    })
    assert scoped.status_code == 201, scoped.text
    scoped_id = scoped.json()['id']
    linked = child(client, root, 'Linked')
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    hidden = client.post(f'/api/projects/{linked}/linked-items/cards/visibility', json={
        'origin_id': hidden_card, 'hidden': True, 'expected_version': state['version'],
    })
    assert hidden.status_code == 200, hidden.text
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    endpoint = f'/api/projects/{linked}/assets'
    before = set(files.iterdir())
    if operation == 'upload':
        rejected = client.post(endpoint, data={
            'role': 'style', 'expected_version': state['version'], 'remove_reference_ids': scoped_id,
        }, files={'file': ('new.png', png('blue'), 'image/png')})
    else:
        rejected = client.post(f'{endpoint}/{source}/reference', json={
            'role': 'style', 'target_card_id': state['card_ids'][visible_card],
            'expected_version': state['version'], 'remove_reference_ids': [scoped_id],
        })
    assert rejected.status_code == 409, rejected.text
    assert 'Choose references' in rejected.json()['detail']
    assert set(files.iterdir()) == before
    assert client.get(f'/api/projects/{linked}/linked-state').json()['version'] == state['version']
    assert [ref['id'] for ref in refs(client, root, 'character')] == [scoped_id]


def test_detaching_ancestor_preserves_reference_on_hidden_descendant_card(studio):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    ancestor = child(client, root, 'Ancestor')
    linked = child(client, ancestor, 'Linked')
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    reuse = client.post(f'/api/projects/{linked}/assets/{source}/reference', json={
        'role': 'style', 'target_card_id': state['card_ids'][card], 'expected_version': state['version'],
    })
    assert reuse.status_code == 201, reuse.text
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    hidden = client.post(f'/api/projects/{linked}/linked-items/cards/visibility', json={
        'origin_id': card, 'hidden': True, 'expected_version': state['version'],
    })
    assert hidden.status_code == 200, hidden.text

    state = client.get(f'/api/projects/{ancestor}/linked-state').json()
    new_card_origin = state['card_ids'][card]
    detached = client.post(f'/api/projects/{ancestor}/detach-linked', json={
        'expected_version': state['version'],
    })
    assert detached.status_code == 200, detached.text

    state = client.get(f'/api/projects/{linked}/linked-state').json()
    restored = client.post(f'/api/projects/{linked}/linked-items/cards/visibility', json={
        'origin_id': new_card_origin, 'hidden': False, 'expected_version': state['version'],
    })
    assert restored.status_code == 200, restored.text
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    run = client.post(f"/api/projects/{linked}/cards/{state['card_ids'][new_card_origin]}/generate")
    assert run.status_code < 300, run.text
    assert reuse.json()['id'] in {ref.get('reference_id') for ref in run.json()[0]['snapshot']['references']}


def test_detaching_with_hidden_card_preserves_inherited_reference_for_archive_restore(studio, monkeypatch):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).json()['id']
    source = upload(client, root, 'source')
    scoped = client.post(f'/api/projects/{root}/assets/{source}/reference', json={
        'role': 'style', 'target_card_id': card,
    })
    assert scoped.status_code == 201, scoped.text
    linked = child(client, root, 'Linked')
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    projected = state['card_ids'][card]
    edited = client.put(f'/api/projects/{linked}/linked-cards/{projected}', json={
        'title': 'Edited portrait', 'expected_version': state['version'],
    })
    assert edited.status_code == 200, edited.text
    state = client.get(f'/api/projects/{linked}/linked-state').json()
    hidden = client.post(f'/api/projects/{linked}/linked-items/cards/visibility', json={
        'origin_id': card, 'hidden': True, 'expected_version': state['version'],
    })
    assert hidden.status_code == 200, hidden.text
    state = client.get(f'/api/projects/{linked}/linked-state').json()

    detached = client.post(f'/api/projects/{linked}/detach-linked', json={
        'expected_version': state['version'],
    })
    assert detached.status_code == 200, detached.text
    # The hidden style reference still counts once the card is restored.
    limits = {**reference_limits.get_reference_limits(), 'total': 1}
    monkeypatch.setattr(linked_persistence, 'get_reference_limits', lambda: limits)
    rejected = client.post(f'/api/projects/{linked}/archived-cards/{projected}/restore')
    assert rejected.status_code == 409, rejected.text
    assert client.get(f'/api/projects/{linked}').json()['cards'] == []
    copied_source = refs(client, linked)[0]['id']
    assert client.delete(f'/api/assets/{copied_source}/reference').status_code == 200
    restored = client.post(f'/api/projects/{linked}/archived-cards/{projected}/restore')
    assert restored.status_code == 200, restored.text
    run = client.post(f'/api/projects/{linked}/cards/{projected}/generate')
    assert run.status_code < 300, run.text
    styles = [ref for ref in run.json()[0]['snapshot']['references'] if ref['role'] == 'style']
    assert len(styles) == 1
    assert styles[0]['id'] != scoped.json()['id']


@pytest.mark.parametrize('operation', ['upload', 'reuse'])
@pytest.mark.parametrize('linked', [False, True])
@pytest.mark.parametrize('shared_count', [2, 3])
def test_shared_character_add_ignores_overridden_single_slot(studio, operation, linked, shared_count):
    client, _, files = studio
    root = new_project(client)
    source = upload(client, root, 'source')
    shared = [upload(client, root, 'character') for _ in range(shared_count)]
    single = client.post(f'/api/projects/{root}/cards', json={'title': 'Single'}).json()['id']
    multiple = client.post(f'/api/projects/{root}/cards', json={'title': 'Multiple'}).json()['id']
    project = child(client, root, 'Linked') if linked else root
    endpoint = f'/api/projects/{project}'

    def version():
        if not linked:
            return {}
        return {'expected_version': client.get(f'{endpoint}/linked-state').json()['version']}

    if linked:
        ids = client.get(f'{endpoint}/linked-state').json()['card_ids']
        single, multiple = ids[single], ids[multiple]
    # Linked workflow edits validate immediately, so mask the shared set until the override exists.
    if linked:
        for ref in shared:
            hidden = client.post(f'{endpoint}/linked-items/references/visibility', json={
                'origin_id': ref, 'hidden': True, **version(),
            })
            assert hidden.status_code == 200, hidden.text
    route = 'linked-cards' if linked else 'cards'
    edited = client.put(f'{endpoint}/{route}/{single}', json={
        'title': 'Single', 'provider': 'comfyui', 'parameters': {},
        'workflow_id': one_character_slot_workflow(client), **version(),
    })
    assert edited.status_code == 200, edited.text
    local = client.post(f'{endpoint}/assets/{source}/reference', json={
        'role': 'character', 'target_card_id': single, **version(),
    })
    assert local.status_code == 201, local.text
    if linked:
        for ref in shared:
            restored = client.post(f'{endpoint}/linked-items/references/visibility', json={
                'origin_id': ref, 'hidden': False, **version(),
            })
            assert restored.status_code == 200, restored.text

    def add(removals):
        payload = {'role': 'character', 'remove_reference_ids': removals, **version()}
        if operation == 'upload':
            return client.post(f'{endpoint}/assets', data=payload,
                               files={'file': ('new.png', png('blue'), 'image/png')})
        return client.post(f'{endpoint}/assets/{source}/reference', json=payload)

    before = set(files.iterdir())
    added = add([])
    if shared_count == 3:
        assert added.status_code == 409, added.text
        assert set(files.iterdir()) == before
        assert {ref['id'] for ref in refs(client, project, 'character')} == {*shared, local.json()['id']}
        added = add([shared[0]])
    assert added.status_code == 201, added.text
    for card, expected in [(single, {local.json()['id']}), (multiple, {*shared[-2:], added.json()['id']})]:
        run = client.post(f'{endpoint}/cards/{card}/generate')
        assert run.status_code < 300, run.text
        assert {ref.get('reference_id', ref['id']) for ref in run.json()[0]['snapshot']['references']
                if ref['role'].startswith('character')} == expected
    if linked:
        assert {ref['id'] for ref in refs(client, root, 'character')} == set(shared)


@pytest.mark.parametrize('operation', ['upload', 'reuse'])
@pytest.mark.parametrize('overridden', [False, True])
def test_single_slot_only_replaces_shared_character_when_consumed(studio, operation, overridden):
    client, _, _ = studio
    root = new_project(client)
    card = client.post(f'/api/projects/{root}/cards', json={
        'title': 'Single', 'provider': 'comfyui', 'parameters': {},
        'workflow_id': one_character_slot_workflow(client),
    }).json()['id']
    source = upload(client, root, 'source')
    first = upload(client, root, 'character')
    endpoint = f'/api/projects/{root}/assets/{source}/reference'
    if overridden:
        override = client.post(endpoint, json={'role': 'character', 'target_card_id': card})
        assert override.status_code == 201, override.text

    if operation == 'upload':
        added = upload(client, root, 'character', 'blue')
    else:
        response = client.post(endpoint, json={'role': 'character'})
        assert response.status_code == 201, response.text
        added = response.json()['id']

    expected = {first, added, override.json()['id']} if overridden else {added}
    assert {ref['id'] for ref in refs(client, root, 'character')} == expected


def test_workflow_import_checks_required_images_against_total(studio, monkeypatch):
    client, _, _ = studio
    fields = ['prompt', 'source', 'character1', 'character2', 'character3', 'style', 'composition']
    workflow = {
        'name': 'Full layout',
        'graph': {'1': {'class_type': 'Example', 'inputs': dict.fromkeys(fields, '')}},
        'mappings': {key: ['1', key] for key in fields},
        'outputs': ['1'],
    }
    limits = {**reference_limits.get_reference_limits(), 'total': 5}
    monkeypatch.setattr(reference_limits, 'get_reference_limits', lambda: limits)
    rejected = client.post('/api/workflows', json=workflow)
    assert rejected.status_code == 400
    assert 'at most 5' in rejected.json()['detail']
    assert client.get('/api/workflows').json() == []
    limits['total'] = 6
    assert client.post('/api/workflows', json=workflow).status_code == 201


def test_reuse_shared_composition_from_card_viewer(studio):
    client, _, _ = studio
    project = new_project(client)
    path = f'/api/projects/{project}'
    card = client.post(path + '/cards', json={'title': 'Portrait'}).json()['id']
    shared = upload(client, project, 'composition')
    response = client.post(f'{path}/assets/{shared}/reference', json={
        'role': 'composition', 'target_card_id': card,
    })
    assert response.status_code == 201, response.text
    override = response.json()
    assert override['asset_id'] == shared
    assert {ref['id'] for ref in refs(client, project, 'composition')} == {shared, override['id']}
    run = client.post(f'{path}/cards/{card}/generate').json()[0]
    assert [ref['id'] for ref in run['snapshot']['references']] == [shared]


@pytest.mark.parametrize('role', ['source', 'composition'])
def test_reusing_singleton_in_same_scope_keeps_original_reference(studio, role):
    client, _, files = studio
    project = new_project(client)
    path = f'/api/projects/{project}'
    client.post(path + '/cards', json={'title': 'Portrait'}).raise_for_status()
    original = upload(client, project, role)
    before = next(item for item in client.get(path).json()['assets'] if item['id'] == original)
    files_before = set(files.iterdir())

    response = client.post(f'{path}/assets/{original}/reference', json={'role': role})

    assert response.status_code == 201, response.text
    after = next(item for item in client.get(path).json()['assets'] if item['id'] == original)
    assert after == before
    assert [item['id'] for item in refs(client, project, role)] == [original]
    assert set(files.iterdir()) == files_before


@pytest.mark.parametrize('role, provider_role', [
    ('source', 'source'), ('character', 'character1'), ('style', 'style'),
])
def test_card_output_reuse_is_a_removable_link_to_the_original(studio, role, provider_role):
    client, session, files = studio
    project = new_project(client)
    path = f'/api/projects/{project}'
    first, target = [client.post(path + '/cards', json={'title': title}).json()['id']
                     for title in ('Portrait', 'Pose')]
    image = card_image(client, project, first)
    before = client.get(path).json()
    original = before['assets'][0]
    contents = {file.name: file.read_bytes() for file in files.iterdir()}
    endpoint = f'{path}/assets/{image}/reference'
    payload = {'role': role, 'target_card_id': target}
    result = client.post(endpoint, json=payload)
    assert result.status_code == 201, result.text
    link = result.json()
    assert link['asset_id'] == image
    assert client.post(endpoint, json=payload).json()['id'] == link['id']
    detail = client.get(path).json()
    assert detail['assets'] == before['assets']
    assert detail['cards'] == before['cards']
    assert detail['runs'] == before['runs']
    assert detail['reference_links'] == [link]
    with session() as s:
        assert s.query(Record).filter_by(kind='asset', project_id=project).count() == 1
        row = s.get(Record, link['id'])
        assert row.kind == 'reference_link'
        assert row.body == {'asset_id': image, 'role': role, 'card_id': target}
    assert client.delete(f'/api/assets/{image}').status_code == 400
    assert client.delete(f'/api/assets/{image}/reference').status_code == 409

    def generate(card):
        response = client.post(f'{path}/cards/{card}/generate')
        assert response.status_code < 300, response.text
        return response.json()[0]['snapshot']['references']

    assert generate(first) == []
    expected = [{'id': image, 'reference_id': link['id'], 'card_id': target,
                 'role': provider_role, 'path': original['path']}]
    assert generate(target) == generate(target) == expected
    assert client.delete(f"/api/assets/{link['id']}/reference").status_code == 200
    assert generate(target) == []
    after = client.get(path).json()
    assert after['reference_links'] == []
    assert after['assets'] == before['assets']
    assert [run['snapshot']['references'] for run in after['runs'] if run['card_id'] == target] == [
        expected, expected, [],
    ]
    assert {file.name: file.read_bytes() for file in files.iterdir()} == contents


def test_stale_reuse_cannot_remove_an_existing_link(studio):
    client, _, files = studio
    project = new_project(client)
    path = f'/api/projects/{project}'
    card = client.post(path + '/cards', json={'title': 'Portrait'}).json()['id']
    original = card_image(client, project, card)
    missing = card_image(client, project, card, 'green')
    payload = {'role': 'source', 'target_card_id': card}
    client.post(f'{path}/assets/{original}/reference', json=payload).raise_for_status()
    before = client.get(path).json()
    (files / (missing + '.png')).unlink()
    for image, target in [(missing, card), ('unknown', card), (original, 'archived')]:
        result = client.post(f'{path}/assets/{image}/reference', json={**payload, 'target_card_id': target})
        assert result.status_code == 409
        assert 'available' in result.json()['detail']
    assert client.get(path).json() == before


def test_replacing_scoped_source_changes_only_the_association(studio):
    client, _, files = studio
    project = new_project(client)
    path = f'/api/projects/{project}'
    card = client.post(path + '/cards', json={'title': 'Portrait'}).json()['id']
    original, next_image = (card_image(client, project, card, color) for color in ('red', 'blue'))
    before = client.get(path).json()['assets']
    for image in (original, next_image):
        response = client.post(f'{path}/assets/{image}/reference', json={
            'role': 'source', 'target_card_id': card,
        })
        assert response.status_code == 201, response.text
        detail = client.get(path).json()
        assert detail['assets'] == before
        assert [ref['asset_id'] for ref in detail['reference_links']] == [image]
    assert len(list(files.iterdir())) == 2


def test_removing_link_can_preserve_a_child_without_touching_parent_output(studio):
    client, _, _ = studio
    root = new_project(client)
    path = f'/api/projects/{root}'
    card = client.post(path + '/cards', json={'title': 'Portrait'}).json()['id']
    output = card_image(client, root, card)
    before = client.get(path).json()['assets']
    link = client.post(f'{path}/assets/{output}/reference', json={'role': 'style', 'target_card_id': card}).json()
    linked = child(client, root, 'Linked')
    endpoint = f"{path}/references/{link['id']}"
    review = client.get(endpoint + '/preservation').json()
    response = client.post(endpoint + '/preserve-and-remove', json={
        'confirmed': True, 'expected_versions': review['versions'], 'choices': {linked: 'preserve'},
    })
    assert response.status_code == 200, response.text
    assert client.get(path).json()['assets'] == before
    assert refs(client, root, 'style') == []
    preserved, = refs(client, linked, 'style')
    assert 'asset_id' not in preserved
    assert preserved['path'] != before[0]['path']


def test_hidden_source_survives_detachment_for_child_and_descendant(studio):
    client, _, files = studio
    root = new_project(client)
    client.post(f'/api/projects/{root}/cards', json={'title': 'Portrait'}).raise_for_status()
    image = upload(client, root, 'source')
    original = client.get(f'/api/assets/{image}/file').content
    linked = child(client, root, 'Child')
    grandchild = child(client, linked, 'Descendant')
    for owner, role in [(linked, 'style'), (grandchild, 'character')]:
        path = f'/api/projects/{owner}'
        version = client.get(path + '/linked-state').json()['version']
        client.post(f'{path}/assets/{image}/reference', json={
            'role': role, 'expected_version': version,
        }).raise_for_status()
    path = f'/api/projects/{linked}'
    version = client.get(path + '/linked-state').json()['version']
    client.post(path + '/linked-items/references/visibility', json={
        'origin_id': image, 'hidden': True, 'expected_version': version,
    }).raise_for_status()
    version = client.get(path + '/linked-state').json()['version']
    client.post(path + '/detach-linked', json={'expected_version': version}).raise_for_status()
    client.delete(f'/api/projects/{root}').raise_for_status()
    assert len(list(files.iterdir())) == 2
    new_id = refs(client, linked, 'style')[0]['asset_id']
    assert new_id != image
    assert client.get(f'/api/assets/{new_id}/file').content == original
    assert refs(client, linked, 'source') == []
    assert refs(client, grandchild, 'character')[0]['asset_id'] == new_id
    card = client.get(path).json()['cards'][0]['id']
    run = client.post(f'{path}/cards/{card}/generate').json()[0]
    assert [(ref['role'], ref['id']) for ref in run['snapshot']['references']] == [('style', new_id)]


def test_reuse_inherited_output_requires_visible_link_and_survives_detach(studio):
    client, _, files = studio
    root = new_project(client)
    path = f'/api/projects/{root}'
    card = client.post(path + '/cards', json={'title': 'Portrait'}).json()['id']
    image = card_image(client, root, card)
    other = card_image(client, root, card, 'red')
    client.post(f'{path}/assets/{image}/reference', json={'role': 'character'}).raise_for_status()
    linked = child(client, root, 'Child')
    path = f'/api/projects/{linked}'
    state = client.get(path + '/linked-state').json()
    payload = {'role': 'style', 'target_card_id': state['card_ids'][card], 'expected_version': state['version']}
    assert client.post(f'{path}/assets/{other}/reference', json=payload).status_code == 409
    result = client.post(f'{path}/assets/{image}/reference', json=payload)
    assert result.status_code == 201, result.text
    assert result.json()['asset_id'] == image
    version = client.get(path + '/linked-state').json()['version']
    client.post(path + '/detach-linked', json={'expected_version': version}).raise_for_status()
    links = client.get(path).json()['reference_links']
    assert {item['role'] for item in links} == {'character', 'style'}
    assert len({item['asset_id'] for item in links}) == 1
    assert links[0]['asset_id'] != image
    assert len(list(files.iterdir())) == 3


@pytest.mark.parametrize('linked', [False, True])
def test_reference_order_matches_numbered_generation_slots(studio, linked):
    client, _, _ = studio
    root = new_project(client)
    path = f'/api/projects/{root}'
    card = client.post(path + '/cards', json={'title': 'Portrait'}).json()['id']
    image = card_image(client, root, card)
    link = client.post(f'{path}/assets/{image}/reference', json={
        'role': 'character', 'target_card_id': card,
    }).json()
    second = upload(client, root, 'character')
    if linked:
        path = '/api/projects/' + child(client, root, 'Child')
    detail = client.get(path).json()
    assert detail['reference_order'] == [link['id'], second]
    card = detail['cards'][0]['id']
    run = client.post(f'{path}/cards/{card}/generate').json()[0]
    assert [(ref['role'], ref['id']) for ref in run['snapshot']['references']] == [
        ('character1', image), ('character2', second),
    ]
