from card_routes import card_api_path
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

from test_project_lifecycle import studio, new_project, new_card, image
from app import providers, worker
from app.db import Record
from app.domain import CardIn


def copy(client, project, card_id):
    return next(card for card in client.get('/api/projects/' + project).json()['cards'] if card['id'] == card_id)


def content(card):
    return {key: card[key] for key in CardIn.model_fields if key in card}


def save(client, card_id, connection=False):
    response = client.post('/api/saved-cards', json={'card_id': card_id, 'include_connection': connection})
    assert response.status_code == 201, response.text
    return response.json()


def review_decision(card, action, allow_stale=False):
    status = card.get('saved_status') or {}
    return {'card_id':card['id'], 'action':action, 'base_card_version':card['edit_version'],
            'source':card.get('saved_source'), 'latest_revision':status.get('latest_revision'),
            'source_archived':status.get('archived', False), 'allow_stale':allow_stale}


def test_batch_review_applies_new_revision_and_skip_atomically(studio):
    client, _, _ = studio
    project = new_project(client)
    fresh = new_card(client, project, title='New')
    changed = new_card(client, project, title='Changed')
    unchanged = new_card(client, project, title='Unchanged')
    saved = save(client, changed)
    save(client, unchanged)
    card = copy(client, project, changed)
    assert client.put(card_api_path(client, changed), json={**content(card), 'prompt':'Updated'}).status_code == 200
    decisions = [review_decision(copy(client, project, fresh), 'new'),
                 review_decision(copy(client, project, changed), 'revision'),
                 review_decision(copy(client, project, unchanged), 'skip')]
    url = f'/api/projects/{project}/cards/batch-save-review'
    result = client.post(url, json={'decisions':decisions, 'include_connection':False})
    assert result.status_code == 200, result.text
    assert result.json() == {'new':1, 'revision':1, 'skip':1}
    assert copy(client,project,changed)['saved_source'] == {'saved_card_id':saved['id'],'revision':2}
    assert client.get('/api/saved-cards/'+saved['id']).json()['card']['prompt'] == 'Updated'
    assert copy(client,project,unchanged)['saved_source']['revision'] == 1
    assert len(client.get('/api/saved-cards').json()) == 3
    assert client.post(url, json={'decisions':decisions, 'include_connection':False}).status_code == 409
    assert len(client.get('/api/saved-cards').json()) == 3


def test_batch_review_requires_confirmation_and_rejects_duplicate_sources(studio):
    client, _, _ = studio
    project = new_project(client)
    cid = new_card(client,project,prompt='Original')
    saved = save(client,cid)
    older = copy(client,project,cid)
    assert revise(client,saved,{**older,'prompt':'Latest'}).status_code == 200
    stale = copy(client,project,cid)
    second = client.post(f"/api/projects/{project}/saved-cards/{saved['id']}",json={'revision':1}).json()['id']
    url = f'/api/projects/{project}/cards/batch-save-review'
    first = review_decision(stale,'revision')
    other = review_decision(copy(client,project,second),'revision',True)
    assert client.post(url,json={'decisions':[first], 'include_connection':False}).status_code == 409
    first['allow_stale'] = True
    assert client.post(url,json={'decisions':[first,other], 'include_connection':False}).status_code == 400
    assert client.get('/api/saved-cards/'+saved['id']).json()['revision'] == 2
    result = client.post(url,json={'decisions':[first], 'include_connection':False})
    assert result.status_code == 200, result.text
    assert client.get('/api/saved-cards/'+saved['id']).json()['revision'] == 3


def revise(client, saved, card, **changes):
    payload = {'card': content(card), 'base_revision': saved['revision'],
               'source_revision': card.get('saved_source', {}).get('revision', saved['revision']), **changes}
    return client.put('/api/saved-cards/' + saved['id'], json=payload)


def test_revisions_are_immutable_and_only_initiating_copy_advances(studio):
    client, session, _ = studio
    project = new_project(client)
    parent = new_card(client, project, title='Parent')
    child = new_card(client, project, title='Child', parent_id=parent, prompt='Original')
    saved = save(client, child, True)
    first = deepcopy(saved['revisions'][0])
    other = client.post(f"/api/projects/{project}/saved-cards/{saved['id']}").json()
    before = copy(client, project, child)
    assert before['saved_source'] == {'saved_card_id': saved['id'], 'revision': 1}
    assert before['saved_status']['overridden'] is False
    response = revise(client, saved, {**before, 'prompt': 'Edited'}, card_id=child,
                      base_card_version=before['edit_version'], include_connection=True)
    assert response.status_code == 200, response.text
    current = response.json()
    assert current['revision'] == 2 and current['revisions'][0] == first
    initiator = copy(client, project, child)
    independent = copy(client, project, other['id'])
    assert initiator['prompt'] == 'Edited' and initiator['parent_id'] == parent
    assert initiator['saved_source']['revision'] == 2
    assert independent['prompt'] == 'Original' and independent['parent_id'] is None
    assert independent['saved_source']['revision'] == 1 and independent['saved_status']['outdated']
    assert independent['saved_status']['overridden'] is False
    assert client.get('/api/projects').json()[0]['saved_card_changes'] == 1
    unchanged = revise(client, current, initiator)
    assert unchanged.status_code == 400
    historical = client.post(f"/api/projects/{project}/saved-cards/{saved['id']}", json={'revision': 1}).json()
    assert historical['prompt'] == 'Original' and historical['saved_source']['revision'] == 1
    assert client.post(f"/api/projects/{project}/saved-cards/{saved['id']}", json={'revision': 99}).status_code == 404


def test_stale_copy_requires_confirmation_and_conflicts_preserve_edits(studio):
    client, _, _ = studio
    project = new_project(client)
    cid = new_card(client, project)
    saved = save(client, cid)
    older = copy(client, project, cid)
    latest = revise(client, saved, {**older, 'title': 'Latest'}).json()
    assert revise(client, latest, older).status_code == 409
    promoted = revise(client, latest, older, allow_stale=True)
    assert promoted.status_code == 200 and promoted.json()['revision'] == 3
    assert promoted.json()['card']['title'] == older['title']
    stale_request = revise(client, latest, {**older, 'prompt': 'Keep these edits'}, allow_stale=True)
    assert stale_request.status_code == 409
    current = copy(client, project, cid)
    client.put(card_api_path(client, cid), json={**content(current), 'prompt': 'Changed in another window'})
    before = client.get('/api/saved-cards/' + saved['id']).json()
    conflict = revise(client, promoted.json(), {**current, 'prompt': 'Draft'}, card_id=cid,
                      base_card_version=current['edit_version'], allow_stale=True)
    assert conflict.status_code == 409
    assert client.get('/api/saved-cards/' + saved['id']).json() == before
    assert copy(client, project, cid)['prompt'] == 'Changed in another window'
    assert client.put(card_api_path(client, cid), json={**content(current), 'base_version':current['edit_version']}).status_code == 409


def test_parallel_writers_create_one_revision(studio):
    client, _, _ = studio
    project = new_project(client)
    cid = new_card(client, project)
    saved = save(client, cid)
    original = copy(client, project, cid)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda name: revise(client, saved, {**original, 'title': name}).status_code, ['One', 'Two']))
    assert sorted(results) == [200, 409]
    assert len(client.get('/api/saved-cards/' + saved['id']).json()['revisions']) == 2


def test_archived_sources_keep_history_and_can_be_restored(studio):
    client, _, _ = studio
    project = new_project(client)
    cid = new_card(client, project, prompt='Original')
    saved = save(client, cid)
    card = copy(client, project, cid)
    assert client.delete('/api/saved-cards/' + saved['id']).status_code == 200
    assert client.get('/api/saved-cards').json() == []
    archived = client.get('/api/saved-cards?include_archived=true').json()[0]
    assert archived['archived'] and archived['revisions'] == saved['revisions']
    assert copy(client, project, cid)['saved_status']['archived']
    assert revise(client, saved, {**card, 'title':'No'}).status_code == 409
    assert client.post(f"/api/saved-cards/{saved['id']}/revisions/1/restore", json={'base_revision':1}).status_code == 409
    assert client.put(card_api_path(client, cid), json={**content(card), 'saved_revision':1}).status_code == 200
    separate = client.post('/api/saved-cards/drafts', json={'card':content(card), 'card_id':cid,
                            'base_card_version':copy(client,project,cid)['edit_version']})
    assert separate.status_code == 201
    assert copy(client,project,cid)['saved_source']['saved_card_id'] == separate.json()['id']
    restored = client.post('/api/saved-cards/' + saved['id'] + '/restore').json()
    assert not restored['archived'] and restored['revision'] == 1
    latest = revise(client, restored, {**card, 'prompt':'New'}).json()
    assert latest['revision'] == 2
    result = client.post(f"/api/saved-cards/{saved['id']}/revisions/1/restore", json={'base_revision':2})
    assert result.status_code == 200 and result.json()['revision'] == 3
    assert result.json()['card']['prompt'] == 'Original'
    assert len(result.json()['revisions']) == 3
    assert client.post(f"/api/saved-cards/{saved['id']}/revisions/1/restore", json={'base_revision':2}).status_code == 409


def test_restore_draft_preserves_connections_images_and_runs(studio, monkeypatch):
    client, _, _ = studio
    project = new_project(client)
    parent = new_card(client, project)
    cid = new_card(client, project, parent_id=parent, prompt='Original')
    saved = save(client, cid)
    monkeypatch.setattr(providers, 'generate', lambda *_: [image()])
    client.post(f'/api/projects/{project}/runs', json={'card_ids':[cid], 'pipeline':True})
    assert worker.tick() and worker.tick()
    before = client.get('/api/projects/' + project).json()
    current = copy(client, project, cid)
    client.put(card_api_path(client, cid), json={**content(current), 'prompt':'Override'})
    overridden = copy(client,project,cid)
    assert overridden['saved_status']['overridden']
    # Inspecting a revision is read-only; restoring applies only on card Save.
    history = client.get('/api/saved-cards/'+saved['id']).json()
    assert copy(client,project,cid)['prompt'] == 'Override'
    response = client.put(card_api_path(client, cid), json={**history['card'], 'parent_id':parent,
                           'saved_revision':1, 'base_version':overridden['edit_version']})
    assert response.status_code == 200
    after = client.get('/api/projects/'+project).json()
    assert copy(client,project,cid)['parent_id'] == parent
    assert not copy(client,project,cid)['saved_status']['overridden']
    assert after['assets'] == before['assets'] and after['runs'] == before['runs']


def test_template_provenance_survives_revisions_application_and_draft_cancellation(studio):
    client, _, _ = studio
    project = new_project(client)
    cid = new_card(client,project,prompt='Original')
    saved = save(client,cid)
    source = copy(client,project,cid)
    template = client.post('/api/card-templates', json={'name':'Layout','project_id':project}).json()
    detail = client.get('/api/card-templates/'+template['id']).json()
    assert detail['cards'][0]['saved_source'] == source['saved_source']
    revised = revise(client,saved,{**source,'prompt':'From an abandoned template draft'}).json()
    # No template save: its card stays at revision 1, while library revision 2 persists.
    assert client.get('/api/card-templates/'+template['id']).json() == detail
    assert client.get('/api/card-templates').json()[1]['saved_card_changes'] == 1
    applied = client.post(f"/api/projects/{project}/card-templates/{template['id']}").json()[0]
    assert applied['saved_source']['revision'] == 1 and applied['prompt'] == 'Original'
    assert applied['provenance'] == {'template_id':template['id'],'revision':1}
    c = copy(client,project,applied['id'])
    client.put(card_api_path(client, c['id']),json={**content(c),'prompt':'Override'})
    changed = copy(client,project,c['id'])
    assert changed['provenance'] == applied['provenance'] and changed['saved_source'] == applied['saved_source']
    draft_cards = [deepcopy(detail['cards'][0]), {**deepcopy(detail['cards'][0]),'id':'second',
                   'saved_source':{'saved_card_id':saved['id'],'revision':2},'prompt':revised['card']['prompt']}]
    result = client.put('/api/card-templates/'+template['id'],json={'name':'Layout','cards':draft_cards,'base_revision':1})
    assert result.status_code == 200, result.text
    client.delete('/api/saved-cards/'+saved['id'])
    applied = client.post(f"/api/projects/{project}/card-templates/{template['id']}").json()
    assert [card['saved_source']['revision'] for card in applied] == [1,2]
    bad = deepcopy(draft_cards);bad[0]['saved_source']['revision']=99
    assert client.post('/api/card-templates/drafts',json={'name':'Invalid','cards':bad}).status_code == 404


def test_legacy_cards_default_to_revision_one_without_linking_independent_copies(studio):
    client, session, _ = studio
    project = new_project(client)
    cid = new_card(client,project,title='Legacy')
    with session.begin() as s:
        s.add(Record(id='legacy',kind='saved_card',body={'card':{'title':'Legacy'},'connection_metadata':None}))
    saved = client.get('/api/saved-cards/legacy').json()
    assert saved['revision'] == 1 and saved['revisions'][0]['card']['provider'] == 'openai'
    assert copy(client,project,cid).get('saved_source') is None
    added = client.post(f'/api/projects/{project}/saved-cards/legacy').json()
    assert added['saved_source'] == {'saved_card_id':'legacy','revision':1}
    current = revise(client,saved,{**added,'title':'Updated'}).json()
    assert current['revision'] == 2 and current['revisions'][0]['card']['title'] == 'Legacy'
    assert copy(client,project,cid).get('saved_source') is None


def test_revision_validation_and_connection_changes_are_rejected(studio):
    client, _, _ = studio
    project = new_project(client)
    parent = new_card(client,project)
    cid = new_card(client,project,parent_id=parent)
    saved = save(client,cid)
    card = copy(client,project,cid)
    assert revise(client,saved,{**card,'title':'New'},base_revision=True).status_code == 422
    assert revise(client,saved,{**card,'title':'New'},source_revision=99).status_code == 404
    assert revise(client,saved,{**card,'title':'New'},extra='no').status_code == 422
    assert revise(client,saved,{**card,'parent_id':None},card_id=cid,base_card_version=card['edit_version']).status_code == 400
    assert client.post('/api/saved-cards/drafts',json={'card':content(card),'card_id':cid}).status_code == 409
    assert client.get('/api/saved-cards/'+saved['id']).json()['revision'] == 1


def test_library_edit_and_restore_preserve_informational_connection_history(studio):
    client, _, _ = studio
    project = new_project(client)
    parent = new_card(client, project, title='Original parent')
    child = new_card(client, project, parent_id=parent)
    saved = save(client, child, True)
    data = {**saved['card'], 'title': 'Library edit'}
    updated = revise(client, saved, data, include_connection=True).json()
    assert updated['connection_metadata'] == saved['connection_metadata']
    assert updated['card']['parent_id'] is None
    restored = client.post(f"/api/saved-cards/{saved['id']}/revisions/1/restore", json={'base_revision':2}).json()
    assert restored['connection_metadata'] == saved['connection_metadata']
    assert restored['revisions'][0] == saved['revisions'][0]


def test_export_save_returns_current_token_without_bypassing_concurrent_edits(studio):
    client, _, _ = studio
    project = new_project(client)
    cid = new_card(client, project, title='Original', prompt='Original prompt')
    save(client, cid)
    before = copy(client, project, cid)
    exported = client.put(card_api_path(client, cid) + '/export-options', json={
        'format': 'webp', 'max_width': 512, 'base_version': before['edit_version']})
    assert exported.status_code == 200
    exported = exported.json()
    assert exported['edit_version'] != before['edit_version']
    assert exported['edit_version'] == copy(client, project, cid)['edit_version']
    assert exported['saved_status']['overridden']
    assert 'base_version' not in exported['export_options']
    unchanged = client.put(card_api_path(client, cid) + '/export-options', json={
        **exported['export_options'], 'base_version': exported['edit_version']})
    assert unchanged.status_code == 200 and unchanged.json()['edit_version'] == exported['edit_version']
    edited = client.put(card_api_path(client, cid), json={**content(before),
        'title': 'Draft title', 'prompt': 'Draft prompt', 'export_options': exported['export_options'],
        'base_version': exported['edit_version']})
    assert edited.status_code == 200
    current = copy(client, project, cid)
    assert current['title'] == 'Draft title' and current['prompt'] == 'Draft prompt'
    assert current['export_options']['max_width'] == 512
    stale_export = client.put(card_api_path(client, cid) + '/export-options', json={
        'format': 'jpeg', 'base_version': exported['edit_version']})
    assert stale_export.status_code == 409
    assert copy(client, project, cid) == current
    stale_card = client.put(card_api_path(client, cid), json={**content(current),
        'title': 'Overwrite', 'base_version': exported['edit_version']})
    assert stale_card.status_code == 409


def test_save_new_card_can_name_the_library_copy_without_renaming_the_working_card(studio):
    client, _, _ = studio
    project = new_project(client)
    parent = new_card(client, project, title='Parent')
    cid = new_card(client, project, title='Working portrait', parent_id=parent, prompt='Keep the prompt')
    response = client.post('/api/saved-cards', json={
        'card_id': cid, 'include_connection': True, 'title': '  Library portrait  '})
    assert response.status_code == 201
    saved = response.json()
    assert saved['card']['title'] == 'Library portrait'
    assert saved['revisions'][0]['card']['title'] == 'Library portrait'
    assert saved['connection_metadata']['parent_card']['id'] == parent
    working = copy(client, project, cid)
    assert working['title'] == 'Working portrait' and working['parent_id'] == parent
    assert working['prompt'] == saved['card']['prompt'] == 'Keep the prompt'
    assert working['saved_source'] == {'saved_card_id': saved['id'], 'revision': 1}
    added = client.post(f"/api/projects/{project}/saved-cards/{saved['id']}").json()
    assert added['title'] == 'Library portrait' and added['parent_id'] is None
    for title in ['', '   ', 'x' * 121]:
        invalid = client.post('/api/saved-cards', json={
            'card_id': cid, 'include_connection': False, 'title': title})
        assert invalid.status_code == 422
    assert len(client.get('/api/saved-cards').json()) == 1


def test_saved_card_revision_accepts_and_returns_name(studio):
    client, _, _ = studio
    project = new_project(client)
    card_id = new_card(client, project, title='Portrait')
    saved = save(client, card_id)
    card = copy(client, project, card_id)
    card['prompt'] = 'Named revision'
    response = client.put('/api/saved-cards/' + saved['id'], json={
        'card': content(card),
        'include_connection': False,
        'base_revision': 1,
        'source_revision': 1,
        'revision_name': '  Final pose  ',
    })
    assert response.status_code == 200, response.text
    detail = response.json()
    assert detail['revisions'][-1]['name'] == 'Final pose'


def test_layout_draft_connection_uses_parent_title(studio):
    client, _, _ = studio
    data = {'title': 'Child', 'parent_id': 'local-parent'}
    response = client.post('/api/saved-cards/drafts', json={'card': data, 'include_connection': True, 'parent_title': 'Parent Name'})
    assert response.status_code == 201, response.text
    saved = response.json()
    assert saved['connection_metadata']['parent_card'] == {'id': 'local-parent', 'title': 'Parent Name'}
    data['prompt'] = 'Changed'
    response = client.put('/api/saved-cards/' + saved['id'], json={'card': data, 'include_connection': True, 'parent_title': 'Parent Name', 'base_revision': 1, 'source_revision': 1})
    assert response.status_code == 200, response.text
    assert response.json()['connection_metadata']['parent_card']['title'] == 'Parent Name'


def test_character_draft_cards_save_atomically_and_preserve_sources(studio):
    client, _, _ = studio
    project = new_project(client)
    linked_id = new_card(client, project, title='Linked')
    changed_id = new_card(client, project, title='Changed')
    linked = save(client, linked_id)
    changed = save(client, changed_id)
    character_changed = copy(client, project, changed_id)
    assert client.put(card_api_path(client, changed_id), json={**content(character_changed), 'prompt':'Override'}).status_code == 200
    cards = [{**content(c), 'id':c['id'], 'saved_source':c.get('saved_source')} for c in (copy(client,project,linked_id), copy(client,project,changed_id))]
    before = len(client.get('/api/saved-cards').json())
    invalid = cards + [{**cards[0], 'id':'invalid', 'saved_source':{'saved_card_id':'missing','revision':1}}]
    response = client.post('/api/card-templates/drafts', json={'name':'Fail', 'cards':invalid, 'character_card_ids':[changed_id]})
    assert response.status_code == 400
    assert len(client.get('/api/saved-cards').json()) == before
    result = client.post('/api/card-templates/drafts', json={'name':'Layout', 'cards':cards, 'character_card_ids':[linked_id,changed_id]})
    assert result.status_code == 201, result.text
    result_cards = result.json()['cards']
    assert result_cards[0]['saved_source']['saved_card_id'] == linked['id']
    new_source = result_cards[1]['saved_source']['saved_card_id']
    assert new_source != changed['id']
    assert client.get('/api/saved-cards/'+new_source).json()['card']['prompt'] == 'Override'
    assert copy(client,project,changed_id)['saved_source']['saved_card_id'] == changed['id']


def test_apply_selected_cards_from_historical_revision(studio):
    client, _, _ = studio
    project = new_project(client)
    cards = [{'id':'parent','title':'Parent'}, {'id':'child','title':'Child','parent_id':'parent'}]
    template = client.post('/api/card-templates/drafts', json={'name':'Layout','cards':cards}).json()
    url = '/api/card-templates/'+template['id']
    updated = [{**card, 'title':'New '+card['title']} for card in template['cards']]
    assert client.put(url, json={'name':'Layout','cards':updated,'base_revision':1}).status_code == 200
    apply = f"/api/projects/{project}/card-templates/{template['id']}"
    both = client.post(apply,json={'revision':1,'card_ids':['parent','child']}).json()
    assert [card['title'] for card in both] == ['Parent','Child']
    assert both[1]['parent_id'] == both[0]['id']
    assert both[0]['provenance']['revision'] == 1
    child = client.post(apply,json={'revision':1,'card_ids':['child']}).json()
    assert child[0]['parent_id'] is None
    assert client.post(apply,json={'revision':1,'card_ids':['bad']}).status_code == 400


def test_saved_tag_removal_is_revision_scoped_and_atomic(studio):
    client, _, _ = studio
    project = new_project(client)
    source = new_card(client, project, tags=['Winter', 'portrait'])
    first = save(client, source)
    second = save(client, new_card(client, project, tags=['winter']))
    archived = save(client, new_card(client, project, tags=['winter']))
    client.delete('/api/saved-cards/' + archived['id'])
    url = '/api/saved-card-tags'
    tags = {entry['tag'].casefold(): entry for entry in client.get(url).json()}
    winter = tags['winter']
    assert winter['expected_revisions'] == {first['id']: 1, second['id']: 1}
    stale = {**winter, 'expected_revisions': {first['id']: 1, second['id']: 2}}
    assert client.post(url + '/remove', json=stale).status_code == 409
    assert client.post(url + '/remove', json={**winter, 'extra': 1}).status_code == 422
    result = client.post(url + '/remove', json=winter)
    assert result.json() == [{'tag': 'portrait', 'expected_revisions': {first['id']: 2}}]
    assert client.post(url + '/remove', json=winter).status_code == 409
    latest = client.get('/api/saved-cards/' + first['id']).json()
    assert latest['card']['tags'] == ['portrait']
    assert latest['revisions'][0]['card']['tags'] == ['Winter', 'portrait']
    assert copy(client, project, source)['tags'] == ['Winter', 'portrait']
    assert client.get('/api/saved-cards/' + archived['id']).json()['revision'] == 1
    added = client.post(f"/api/projects/{project}/saved-cards/{first['id']}", json={'revision': 2})
    assert copy(client, project, added.json()['id'])['tags'] == ['portrait']
