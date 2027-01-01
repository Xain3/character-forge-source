from card_routes import card_api_path
import os
import tempfile
os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='forge-test-')
import io
import json
import httpx
import pytest
from PIL import Image
from fastapi.testclient import TestClient
from app.main import app
from app.db import Base, engine, Session, Record, DATA
from app.domain import PRESETS, validate_graph, assemble, map_workflow
from app.worker import tick
from app import providers

@pytest.fixture
def client():
    Base.metadata.drop_all(engine)
    with engine.begin() as conn:
        conn.exec_driver_sql('DROP TABLE IF EXISTS alembic_version')
    with TestClient(app) as c: yield c

def project(c):
    return c.post('/api/projects',json={'name':'Owlbear','instructions':'Six legs; same markings.'}).json()['id']
def card(c,p,**kw):
    return c.post(f'/api/projects/{p}/cards',json={'title':'Pose','prompt':'Rearing up',**kw}).json()['id']
def image_bytes():
    b=io.BytesIO();Image.new('RGBA',(40,60),(200,50,80,128)).save(b,format='PNG');return b.getvalue()
def asset(c,p,role='source'):
    return c.post(f'/api/projects/{p}/assets',files={'file':('ref.png',image_bytes(),'image/png')},data={'role':role}).json()['id']
def mock_provider(monkeypatch, count=1):
    monkeypatch.setattr(providers,'generate',lambda s,p,c:[image_bytes()]*count)
def test_main_image_selection_is_persistent_and_does_not_change_pipeline_selection(client, monkeypatch):
    p = project(client); cid = card(client, p)
    mock_provider(monkeypatch, 2)
    run = client.post(f'/api/projects/{p}/runs', json={'card_ids':[cid]}).json()[0]
    assert tick()
    before = client.get(f'/api/projects/{p}').json()
    first, second = before['runs'][0]['outputs']
    client.post(f"/api/runs/{run['id']}/select/{first}")
    assert client.post(card_api_path(client, cid, '/main-image'), json={'asset_id':second}).status_code == 200
    after = client.get(f'/api/projects/{p}').json()
    assert after['cards'][0]['main_image_id'] == second
    assert after['cards'][0]['prompt'] == before['cards'][0]['prompt']
    assert after['runs'][0]['selected'] == first
    assert after['runs'][0]['outputs'] == [first, second]
    assert client.post(card_api_path(client, card(client,p), '/main-image'), json={'asset_id':second}).status_code == 400
    assert client.post(card_api_path(client, cid, '/main-image'), json={'asset_id':asset(client,p)}).status_code == 400
    client.post(card_api_path(client, cid, '/preview/clear'), json={'output_ids':[first,second]})
    assert 'main_image_id' not in client.get(f'/api/projects/{p}').json()['cards'][0]
    assert client.post(card_api_path(client, cid, '/main-image'), json={'asset_id':second}).status_code == 200
    assert client.delete('/api/assets/'+second).status_code == 200
    assert 'main_image_id' not in client.get(f'/api/projects/{p}').json()['cards'][0]
    assert client.post(card_api_path(client, cid, '/main-image'), json={'asset_id':second}).status_code == 400

def test_main_image_can_change_after_dependent_generation_started(client, monkeypatch):
    p = project(client); parent = card(client, p); child = card(client, p, parent_id=parent)
    mock_provider(monkeypatch, 2)
    assert client.post(f'/api/projects/{p}/runs', json={'card_ids':[child], 'pipeline':True}).status_code == 201
    assert tick()
    root = next(r for r in client.get(f'/api/projects/{p}').json()['runs'] if r['card_id'] == parent)
    first, second = root['outputs']
    client.post(f"/api/runs/{root['id']}/select/{first}")
    assert tick()
    before = client.get(f'/api/projects/{p}').json()
    assert client.post(f"/api/runs/{root['id']}/select/{second}").status_code == 400
    assert client.post(card_api_path(client, parent, '/main-image'), json={'asset_id':second}).status_code == 200
    after = client.get(f'/api/projects/{p}').json()
    assert before['runs'] == after['runs']
    child_run = next(r for r in after['runs'] if r['card_id'] == child)
    assert child_run['snapshot']['references'][0]['id'] == first

def test_rejected_new_generation_does_not_clear_the_main_image(client, monkeypatch):
    p = project(client); cid = card(client, p)
    mock_provider(monkeypatch)
    client.post(f'/api/projects/{p}/runs', json={'card_ids':[cid]})
    assert tick()
    image = client.get(f'/api/projects/{p}').json()['runs'][0]['outputs'][0]
    client.post(card_api_path(client, cid, '/main-image'), json={'asset_id':image})
    def reject(_snapshot):
        raise ValueError('Invalid generation settings')
    monkeypatch.setattr('app.service.validate', reject)
    before = client.get(f'/api/projects/{p}').json()
    assert client.post(card_api_path(client, cid, '/generate')).status_code == 400
    after = client.get(f'/api/projects/{p}').json()
    assert before['cards'] == after['cards'] and before['runs'] == after['runs']

def test_profile_prompt_order_and_revision_use_saved_character(client, monkeypatch):
    p = project(client)
    cid = card(client, p)
    mock_provider(monkeypatch)
    url = f'/api/projects/{p}'
    assert client.patch(url + '/instructions', json={'description': 'Courier'}).is_success
    assert client.patch(url + '/instructions', json={'personality': 'Fearless'}).is_success
    run = client.post(url + '/runs', json={'card_ids': [cid]}).json()[0]
    snap = run['snapshot']
    assert snap['prompt'] == assemble(snap['instructions'], 'Courier', 'Fearless', 'Six legs; same markings.', 'Rearing up')
    assert tick()
    output = client.get(url).json()['runs'][0]['outputs'][0]
    assert client.patch(url + '/instructions', json={'description': '', 'personality': '  '}).is_success
    revision = client.post(f"/api/runs/{run['id']}/revise", json={'asset_id': output, 'feedback': 'Smile'})
    assert revision.json()['snapshot']['prompt'] == snap['prompt'] + '\n\nSmile'
    fresh = client.post(url + '/runs', json={'card_ids': [cid]}).json()[0]
    assert fresh['snapshot']['prompt'] == assemble(snap['instructions'], 'Six legs; same markings.', 'Rearing up')

def test_new_series_preserves_old_images_and_request_only_edit_uses_only_feedback(client, monkeypatch):
    p = project(client); cid = card(client, p, title='Pose')
    assert client.patch(f'/api/projects/{p}/instructions', json={'description': 'Courier'}).is_success
    source = asset(client, p)
    mock_provider(monkeypatch)
    client.post(f'/api/projects/{p}/runs', json={'card_ids':[cid]})
    assert tick()
    first = client.get(f'/api/projects/{p}').json()['runs'][0]
    previous = first['outputs'][0]
    client.post(card_api_path(client, cid, '/main-image'), json={'asset_id':previous})
    fresh = client.post(card_api_path(client, cid, '/generate'))
    assert fresh.status_code == 201
    fresh_run = fresh.json()[0]
    assert fresh_run['series_id'] == fresh_run['id']
    assert fresh_run['snapshot']['references'][0]['id'] == source
    during = client.get(f'/api/projects/{p}').json()
    assert during['cards'][0]['cleared_output_ids'] == [previous]
    assert 'main_image_id' not in during['cards'][0]
    assert during['runs'][0] == first
    assert tick()
    newest = client.get(f'/api/projects/{p}').json()['runs'][-1]
    assert client.post(card_api_path(client, cid, '/main-image'), json={'asset_id':previous}).status_code == 200
    edited = client.post(f"/api/runs/{first['id']}/revise", json={'asset_id':previous,'feedback':'  Change only the cloak to blue.  ','request_only':True})
    assert edited.status_code == 201
    revision = edited.json()
    assert revision['snapshot']['prompt'] == 'Change only the cloak to blue.'
    assert [ref['id'] for ref in revision['snapshot']['references']] == [previous]
    assert revision['snapshot']['card'] == first['snapshot']['card']
    assert revision['snapshot']['model'] == first['snapshot']['model']
    assert revision['series_id'] == first['series_id']
    assert revision['source_asset_id'] == previous
    assert client.post(f"/api/runs/{first['id']}/revise", json={'asset_id':previous,'feedback':' ','request_only':True}).status_code == 422
    assert tick()
    after = client.get(f'/api/projects/{p}').json()
    assert len(after['assets']) == 4
    assert after['runs'][0] == first and after['runs'][1] == newest
    assert after['cards'][0]['prompt'] == 'Rearing up'
    assert client.get('/api/assets/'+previous+'/file').status_code == 200
    assert client.get('/api/assets/'+newest['outputs'][0]+'/file').status_code == 200

def test_clear_preview_and_delete_generated_image(client, monkeypatch):
    p = project(client); cid = card(client, p)
    mock_provider(monkeypatch, 2)
    client.post(f'/api/projects/{p}/runs', json={'card_ids':[cid]})
    assert tick()
    run = client.get(f'/api/projects/{p}').json()['runs'][0]
    first, second = run['outputs']
    assert client.post(card_api_path(client, cid, '/preview/clear'), json={'output_ids':[first, second]}).status_code == 200
    data = client.get(f'/api/projects/{p}').json()
    assert data['cards'][0]['cleared_output_ids'] == sorted([first, second])
    assert client.get(f'/api/assets/{first}/file').status_code == 200
    assert client.put(card_api_path(client, cid), json={'title':'Updated'}).status_code == 200
    assert client.get(f'/api/projects/{p}').json()['cards'][0]['cleared_output_ids'] == sorted([first, second])
    assert client.post('/api/saved-cards', json={'card_id':cid, 'include_connection':False}).status_code == 201
    assert client.post('/api/card-templates', json={'project_id':p, 'name':'Layout'}).status_code == 201
    client.post(f'/api/projects/{p}/runs', json={'card_ids':[cid]})
    assert tick()
    new_output = client.get(f'/api/projects/{p}').json()['runs'][1]['outputs'][0]
    assert client.post(card_api_path(client, cid, '/preview/clear'), json={'output_ids':[first, second]}).status_code == 200
    assert new_output not in client.get(f'/api/projects/{p}').json()['cards'][0]['cleared_output_ids']
    assert client.post(card_api_path(client, cid, '/preview/clear'), json={'output_ids':[new_output, 'not-an-output']}).status_code == 400
    with Session() as s:
        path = DATA / 'assets' / s.get(Record, first).body['path']
    assert client.delete(f'/api/assets/{first}').status_code == 200
    assert not path.exists()
    assert client.get(f'/api/assets/{first}/file').status_code == 404
    data = client.get(f'/api/projects/{p}').json()
    assert data['runs'][0]['outputs'] == [second]
    assert next(a for a in data['assets'] if a['id'] == first)['role'] == 'deleted'
    assert client.delete(f'/api/assets/{first}').status_code == 400

def test_delete_rejects_images_needed_by_saved_runs(client, monkeypatch):
    p = project(client); cid = card(client, p)
    mock_provider(monkeypatch)
    client.post(f'/api/projects/{p}/runs', json={'card_ids':[cid]})
    assert tick()
    run = client.get(f'/api/projects/{p}').json()['runs'][0]
    image = run['selected']
    assert client.post(f"/api/runs/{run['id']}/revise", json={'asset_id':image, 'feedback':'Change pose'}).status_code == 201
    response = client.delete(f'/api/assets/{image}')
    assert response.status_code == 400
    assert 'saved generation' in response.json()['detail']
    assert client.get(f'/api/assets/{image}/file').status_code == 200

def test_delete_rejects_image_needed_by_waiting_pipeline(client, monkeypatch):
    p = project(client); parent = card(client, p); child = card(client, p, title='Child', parent_id=parent)
    mock_provider(monkeypatch)
    client.post(f'/api/projects/{p}/runs', json={'card_ids':[parent, child], 'pipeline':True})
    assert tick()
    run = next(r for r in client.get(f'/api/projects/{p}').json()['runs'] if r['card_id'] == parent)
    response = client.delete(f"/api/assets/{run['selected']}")
    assert response.status_code == 400
    assert 'pending dependent' in response.json()['detail']
    assert client.get(f"/api/assets/{run['selected']}/file").status_code == 200

def test_prompt_and_cycles():
    assert assemble('A','B','C','D')=='A\n\nB\n\nC\n\nD'
    with pytest.raises(ValueError):validate_graph([{'id':'a','parent_id':'b'},{'id':'b','parent_id':'a'}])
def test_batch_card_tags_and_deletion_are_atomic(client):
    p = project(client)
    root = card(client, p, title='Root')
    child = card(client, p, title='Child', parent_id=root)
    other = card(client, project(client))
    url = f'/api/projects/{p}/cards'
    assert client.post(url+'/batch-tags', json={'card_ids':[root, child], 'tag':'  Favorite  '}).status_code == 200
    assert client.post(url+'/batch-tags', json={'card_ids':[root], 'tag':'favorite'}).status_code == 200
    cards = client.get(f'/api/projects/{p}').json()['cards']
    assert [c['tags'] for c in cards] == [['Favorite'], ['Favorite']]
    assert client.post(url+'/batch-tags', json={'card_ids':[root, other], 'tag':'New'}).status_code == 400
    assert client.post(url+'/batch-tags', json={'card_ids':[root], 'tag':'  '}).status_code == 422
    assert client.post(url+'/batch-tags', json={'card_ids':[root], 'tag':'FAVORITE', 'action':'remove'}).status_code == 200
    cards = client.get(f'/api/projects/{p}').json()['cards']
    assert [c['tags'] for c in cards] == [[], ['Favorite']]
    assert client.post(url+'/batch-delete', json={'card_ids':[root]}).status_code == 400
    assert client.post(url+'/batch-delete', json={'card_ids':[root, other]}).status_code == 400
    assert len(client.get(f'/api/projects/{p}').json()['cards']) == 2
    run = client.post(f'/api/projects/{p}/runs', json={'card_ids':[root]}).json()[0]
    assert client.post(url+'/batch-delete', json={'card_ids':[root, child]}).status_code == 200
    updated = client.get(f'/api/projects/{p}').json()
    assert updated['cards'] == []
    assert updated['runs'][0]['id'] == run['id']
    assert len(client.get('/api/projects').json()) == 2
def test_batch_save_cards_and_templates_with_parent_policies(client):
    p = project(client)
    root = card(client, p, title='Root', tags=['Favorites'])
    middle = card(client, p, title='Middle', parent_id=root)
    leaf = card(client, p, title='Leaf', parent_id=middle, parameters={'n':2})
    unrelated = card(client, p, title='Other')
    foreign = card(client, project(client))
    url = f'/api/projects/{p}/cards'
    assert client.post(url+'/batch-save', json={'card_ids':[root, foreign], 'include_connection':True}).status_code == 400
    assert client.get('/api/saved-cards').json() == []
    saved = client.post(url+'/batch-save', json={'card_ids':[root, leaf], 'include_connection':True}).json()
    assert len(saved) == 2
    assert saved[0]['card']['tags'] == ['Favorites']
    assert saved[1]['card']['parent_id'] is None
    assert saved[1]['connection_metadata']['parent_card']['id'] == middle
    assert client.post(url+'/batch-save', json={'card_ids':[leaf], 'include_connection':False}).json()[0]['connection_metadata'] is None
    before = len(client.get('/api/saved-cards').json())
    base = {'card_ids':[middle, leaf], 'name':'Layout'}
    assert client.post(url+'/batch-template', json={**base, 'parent_policy':'require_selected'}).status_code == 400
    assert client.post(url+'/batch-template', json={**base, 'card_ids':[leaf, foreign], 'parent_policy':'include'}).status_code == 400
    assert client.post(url+'/batch-template', json={**base, 'name':' ', 'parent_policy':'include'}).status_code == 422
    assert len(client.get('/api/saved-cards').json()) == before
    assert len(client.get('/api/card-templates').json()) == 1
    detached = client.post(url+'/batch-template', json={**base, 'parent_policy':'disconnect'}).json()
    assert detached['card_count'] == 2
    detached_saved = client.get('/api/saved-cards').json()[before:]
    assert len(detached_saved) == 2 and detached_saved[0]['connection_metadata'] is None
    assert detached_saved[1]['connection_metadata']['parent_card']['id'] == middle
    included = client.post(url+'/batch-template', json={'card_ids':[leaf], 'name':' Complete ', 'parent_policy':'include'}).json()
    assert included['name'] == 'Complete' and included['card_count'] == 3
    all_saved = client.get('/api/saved-cards').json()
    assert len(all_saved) == before + 5
    for saved_card in all_saved[before:]:
        assert client.delete('/api/saved-cards/'+saved_card['id']).status_code == 200
    assert client.post(url+'/batch-delete', json={'card_ids':[root, middle, leaf]}).status_code == 200
    other_project = project(client)
    detached_cards = client.post(f"/api/projects/{other_project}/card-templates/{detached['id']}").json()
    assert [c['title'] for c in detached_cards] == ['Middle', 'Leaf']
    assert detached_cards[0]['parent_id'] is None and detached_cards[1]['parent_id'] == detached_cards[0]['id']
    restored = client.post(f"/api/projects/{other_project}/card-templates/{included['id']}").json()
    assert [c['title'] for c in restored] == ['Root', 'Middle', 'Leaf']
    assert restored[1]['parent_id'] == restored[0]['id']
    assert restored[2]['parent_id'] == restored[1]['id'] and restored[2]['parameters'] == {'n':2}
    assert restored[0]['tags'] == ['Favorites']
    assert unrelated in [c['id'] for c in client.get(f'/api/projects/{p}').json()['cards']]

def test_card_templates_persist_and_remap_dependencies(client):
    p = project(client)
    assert client.post('/api/card-templates', json={'name':'Empty', 'project_id':p}).status_code == 400
    basic = client.get('/api/card-templates').json()
    assert basic == [{'id':'basic', 'name':'Basic', 'builtin':True, 'card_count':len(PRESETS)}]
    created = client.post(f'/api/projects/{p}/card-templates/basic')
    assert created.status_code == 201
    assert {c['title']:c['prompt'] for c in created.json()} == PRESETS
    other = project(client)
    root = card(client, other, model_override='model', parameters={'n':2})
    child = card(client, other, parent_id=root, title='Child', provider='comfyui', workflow_id='workflow', parameters={'seed':42})
    saved = client.post('/api/card-templates', json={'name':' My pipeline ', 'project_id':other})
    assert saved.status_code == 201
    template = saved.json()
    assert template['name'] == 'My pipeline' and template['card_count'] == 2
    client.put(card_api_path(client, root), json={'title':'Changed'})
    assert client.get('/api/card-templates').json()[1] == template
    added = client.post(f"/api/projects/{p}/card-templates/{template['id']}").json()
    assert len(added) == 2 and added[0]['title'] == 'Pose'
    assert added[0]['model_override'] == 'model' and added[0]['parameters'] == {'n':2}
    assert added[1]['parent_id'] == added[0]['id'] and added[1]['id'] != child
    assert added[1]['workflow_id'] == 'workflow' and added[1]['parameters'] == {'seed':42}
    assert client.delete('/api/card-templates/'+template['id']).status_code == 200
    assert client.post(f"/api/projects/{p}/card-templates/{template['id']}").status_code == 404
    assert len(client.get(f'/api/projects/{p}').json()['cards']) == len(PRESETS)+2
    assert client.post('/api/card-templates',json={'name':'  ', 'project_id':p}).status_code == 422

def test_template_drafts_revisions_validation_and_legacy_templates(client):
    p = project(client)
    root = card(client, p, title='Root')
    child = card(client, p, title='Child', parent_id=root)
    old = client.post('/api/card-templates', json={'name':'Legacy', 'project_id':p}).json()
    url = '/api/card-templates/' + old['id']
    first = client.get(url).json()
    assert first['revision'] == 1 and first['revisions'] == [{'revision':1, 'cards':first['cards']}]
    assert first['cards'][1]['parent_id'] == root
    draft = client.post('/api/card-templates/drafts', json={'name':'Draft', 'cards':first['cards']})
    assert draft.status_code == 201
    draft_id = draft.json()['id']
    assert draft_id != old['id'] and draft.json()['revision'] == 1
    modified = [dict(c) for c in first['cards']]
    modified[0]['title'] = 'Updated'
    updated = client.put(url, json={'name':'Renamed', 'cards':modified, 'base_revision':1}).json()
    assert updated['revision'] == 2 and updated['cards'][0]['title'] == 'Updated'
    assert updated['revisions'][0]['cards'] == first['cards']
    assert client.put(url, json={'name':'Stale', 'cards':first['cards'], 'base_revision':1}).status_code == 409
    assert client.get(url).json() == updated
    assert client.put(url, json={'name':'Invalid', 'cards':modified, 'base_revision':True}).status_code == 422
    assert client.get('/api/card-templates/'+draft_id).json()['cards'] == first['cards']
    latest = client.post(f"/api/projects/{p}/card-templates/{old['id']}").json()
    assert latest[0]['title'] == 'Updated' and latest[1]['parent_id'] == latest[0]['id']
    assert latest[0]['provenance'] == {'template_id':old['id'], 'revision':2}
    edited = client.put(card_api_path(client, latest[0]['id']), json={'title':'Independent'}).json()
    assert edited['provenance'] == latest[0]['provenance']
    assert client.post(url+'/revisions/9/restore').status_code == 404
    restored = client.post(url+'/revisions/1/restore').json()
    assert restored['revision'] == 3 and restored['cards'] == first['cards']
    assert restored['revisions'][1]['cards'] == modified
    added = client.post(f"/api/projects/{p}/card-templates/{old['id']}").json()
    assert added[1]['parent_id'] == added[0]['id'] and added[1]['id'] != child
    assert all(c['provenance'] == {'template_id':old['id'], 'revision':3} for c in added)
    invalid = [
        [modified[0], modified[0]],
        [modified[0], {**modified[1], 'parent_id':'missing'}],
        [{**modified[0], 'parent_id':child}, modified[1]],
    ]
    for cards in invalid:
        assert client.put(url, json={'name':'Renamed', 'cards':cards}).status_code == 400
    assert client.get(url).json() == restored
    assert client.post('/api/card-templates/drafts', json={'name':' renamed ', 'cards':modified}).status_code == 201
    assert client.post('/api/card-templates', json={'name':' Renamed ', 'project_id':p}).status_code == 201
    assert client.put(url, json={'name':'Draft', 'cards':modified}).status_code == 200
    assert client.post('/api/card-templates/drafts', json={'name':'Basic', 'cards':modified}).status_code == 201
    empty = client.post('/api/card-templates/drafts', json={'name':'Empty', 'cards':[]})
    assert empty.status_code == 201 and empty.json()['cards'] == []
    assert client.post(f"/api/projects/{p}/card-templates/{empty.json()['id']}").json() == []
    assert client.post('/api/card-templates/drafts', json={'name':'Extra', 'cards':[{**modified[0], 'provenance':{}}]}).status_code == 422
    assert client.get('/api/card-templates/missing').status_code == 404

def test_template_provenance_survives_edit_save_duplicate_and_run(client):
    p = project(client)
    basic = client.get('/api/card-templates/basic').json()
    assert basic['builtin'] and basic['revision'] == 1 and len(basic['cards']) == len(PRESETS)
    assert basic['revisions'] == [{'revision':1, 'cards':basic['cards']}]
    assert client.put('/api/card-templates/basic', json={'name':'X', 'cards':basic['cards']}).status_code == 403
    assert client.post('/api/card-templates/basic/revisions/1/restore').status_code == 403
    assert client.delete('/api/card-templates/basic').status_code == 403
    applied = client.post(f'/api/projects/{p}/card-templates/basic').json()[0]
    provenance = {'template_id':'basic', 'revision':1}
    assert applied['provenance'] == provenance
    edited = client.put(card_api_path(client, applied['id']), json={'title':'Edited', 'prompt':'New'})
    assert edited.status_code == 200 and edited.json()['provenance'] == provenance
    assert client.put(card_api_path(client, applied['id']), json={'title':'Bad', 'provenance':provenance}).status_code == 422
    saved = client.post('/api/saved-cards', json={'card_id':applied['id'], 'include_connection':True})
    assert saved.status_code == 201 and 'provenance' not in saved.json()['card']
    template = client.post('/api/card-templates', json={'name':'From basic', 'project_id':p})
    assert template.status_code == 201
    details = client.get('/api/card-templates/'+template.json()['id']).json()
    assert all('provenance' not in c for c in details['cards'])
    batch = client.post(f'/api/projects/{p}/cards/batch-template', json={
        'name':'Selection', 'card_ids':[applied['id']], 'parent_policy':'include'})
    assert batch.status_code == 201
    assert 'provenance' not in client.get('/api/card-templates/'+batch.json()['id']).json()['cards'][0]
    duplicate = client.post(f'/api/projects/{p}/duplicate', json={'name':'Copy', 'include_references':False})
    assert duplicate.status_code == 201
    copied = client.get('/api/projects/'+duplicate.json()['id']).json()['cards'][0]
    assert copied['provenance'] == provenance
    run = client.post(f"/api/projects/{p}/runs", json={'card_ids':[applied['id']]})
    assert run.status_code == 201 and run.json()[0]['snapshot']['card']['provenance'] == provenance

def test_legacy_template_defaults_and_connections_survive_revision(client):
    with Session.begin() as s:
        s.add(Record(id='legacy-layout', kind='card_template', body={'name':'Legacy', 'cards':[
            {'id':'a', 'title':'Parent'}, {'id':'b', 'title':'Child', 'parent_id':'a'}]}))
    url = '/api/card-templates/legacy-layout'
    detail = client.get(url).json()
    assert detail['revision'] == 1 and detail['cards'][0]['provider'] == 'openai'
    assert detail['cards'][1]['parent_id'] == 'a'
    revised = client.put(url, json={'name':'Legacy', 'cards':detail['cards']}).json()
    assert revised['revisions'][0]['cards'] == detail['cards']
    p = project(client)
    added = client.post(f'/api/projects/{p}/card-templates/legacy-layout').json()
    assert added[1]['parent_id'] == added[0]['id']
    assert added[0]['provenance']['revision'] == 2

def test_saved_cards_preserve_optional_connection_metadata_without_restoring_it(client):
    p = project(client)
    root = card(client, p, title='Parent', prompt='Original parent', parameters={'n':2})
    child = card(client, p, title='Child', parent_id=root, provider='comfyui', workflow_id='workflow', parameters={'seed':42})
    assert client.post('/api/saved-cards', json={'card_id':child}).status_code == 422
    with_connection = client.post('/api/saved-cards', json={'card_id':child, 'include_connection':True})
    assert with_connection.status_code == 201
    saved = with_connection.json()
    assert saved['card']['parent_id'] is None
    assert saved['connection_metadata']['source_project_id'] == p
    assert saved['connection_metadata']['source_card_id'] == child
    assert saved['connection_metadata']['parent_card']['id'] == root
    assert saved['connection_metadata']['parent_card']['prompt'] == 'Original parent'
    without = client.post('/api/saved-cards', json={'card_id':child, 'include_connection':False}).json()
    assert without['connection_metadata'] is None
    assert len(client.get('/api/saved-cards').json()) == 2
    client.put(card_api_path(client, root), json={'title':'Changed'})
    other = project(client)
    added = client.post(f"/api/projects/{other}/saved-cards/{saved['id']}")
    assert added.status_code == 201
    assert added.json()['parent_id'] is None
    assert added.json()['workflow_id'] == 'workflow'
    assert added.json()['parameters'] == {'seed':42}
    assert client.get('/api/saved-cards').json()[0]['connection_metadata']['parent_card']['title'] == 'Parent'
    assert client.delete('/api/saved-cards/'+saved['id']).status_code == 200
    assert client.post(f"/api/projects/{other}/saved-cards/{saved['id']}").status_code == 404
    assert client.get(f'/api/projects/{other}').json()['cards'][0]['title'] == 'Child'
def test_references_and_snapshots(client,monkeypatch):
    p=project(client); source=asset(client,p)
    for _ in range(3): asset(client,p,'character')
    assert client.post(f'/api/projects/{p}/assets',files={'file':('a.png',image_bytes())},data={'role':'character'}).status_code==400
    asset(client,p,'style');cid=card(client,p)
    r=client.post(f'/api/projects/{p}/runs',json={'card_ids':[cid]}).json()[0]
    assert len(r['snapshot']['references'])==5
    assert 'Six legs' in r['snapshot']['prompt']
    client.put(card_api_path(client, cid),json={'title':'Changed','prompt':'New prompt'})
    mock_provider(monkeypatch);assert tick()
    done=client.get(f'/api/projects/{p}').json()['runs'][0]
    assert done['status']=='completed' and done['selected']
    revision=client.post(f"/api/runs/{done['id']}/revise",json={'asset_id':done['selected'],'feedback':'Make it smile'}).json()
    assert 'Make it smile' in revision['snapshot']['prompt']
    assert revision['snapshot']['references'][0]['id']==done['selected']
    assert revision['snapshot']['references'][0]['id']!=source
    assert tick()
    assert client.get(f'/api/projects/{p}').json()['runs'][0]['snapshot']==r['snapshot']
def test_pipeline_selection_failure_and_retry(client,monkeypatch):
    p=project(client);a=card(client,p);b=card(client,p,parent_id=a)
    runs=client.post(f'/api/projects/{p}/runs',json={'card_ids':[b],'pipeline':True}).json()
    root=next(r for r in runs if r['card_id']==a); child=next(r for r in runs if r['card_id']==b)
    mock_provider(monkeypatch,2);tick();assert not tick()
    r=client.get(f'/api/projects/{p}').json()['runs'][0]
    assert r['selected'] is None
    client.post(f"/api/runs/{root['id']}/select/{r['outputs'][1]}")
    def fail(*args):raise providers.ProviderError('Missing model')
    monkeypatch.setattr(providers,'generate',fail);tick()
    r=next(r for r in client.get(f'/api/projects/{p}').json()['runs'] if r['id']==child['id'])
    assert r['status']=='failed'
    assert client.post(f"/api/runs/{r['id']}/retry").status_code==200
    mock_provider(monkeypatch);tick()
    assert client.get(f'/api/projects/{p}').json()['runs'][-1]['status']=='completed'
def test_pipeline_runs_missing_cards_with_existing_parent_results(client,monkeypatch):
    p=project(client);root=card(client,p,title='Parent');child=card(client,p,parent_id=root,title='Child');grandchild=card(client,p,parent_id=child,title='Grandchild')
    mock_provider(monkeypatch)
    first=client.post(f'/api/projects/{p}/runs',json={'card_ids':[root]}).json()[0]
    assert tick()
    existing=client.get(f'/api/projects/{p}').json()['runs'][0]
    response=client.post(f'/api/projects/{p}/runs',json={'card_ids':[root,child,grandchild],'pipeline':True,'missing_only':True})
    assert response.status_code==201
    runs=response.json()
    assert {r['card_id'] for r in runs}=={child,grandchild}
    child_run=next(r for r in runs if r['card_id']==child)
    grandchild_run=next(r for r in runs if r['card_id']==grandchild)
    assert child_run['status']=='queued' and child_run['parent_run_id'] is None
    assert child_run['snapshot']['references'][0]['id']==existing['selected']
    assert grandchild_run['status']=='waiting' and grandchild_run['parent_run_id']==child_run['id']
    assert tick() and tick()
    assert client.post(f'/api/projects/{p}/runs',json={'card_ids':[root,child,grandchild],'pipeline':True,'missing_only':True}).json()==[]
    assert client.post(f'/api/projects/{p}/runs',json={'card_ids':[root],'missing_only':True}).status_code==400
    assert client.get(f'/api/projects/{p}').json()['runs'][0]['id']==first['id']

def test_missing_pipeline_requires_selection_from_existing_parent(client,monkeypatch):
    p=project(client);root=card(client,p,title='Parent');child=card(client,p,parent_id=root,title='Child')
    mock_provider(monkeypatch,2)
    client.post(f'/api/projects/{p}/runs',json={'card_ids':[root]})
    assert tick()
    previous=client.get(f'/api/projects/{p}').json()['runs'][0]
    response=client.post(f'/api/projects/{p}/runs',json={'card_ids':[root,child],'pipeline':True,'missing_only':True})
    assert response.status_code==400 and 'Select a result for Parent' in response.json()['detail']
    assert len(client.get(f'/api/projects/{p}').json()['runs'])==1
    assert client.post(f"/api/runs/{previous['id']}/select/{previous['outputs'][1]}").status_code==200
    response=client.post(f'/api/projects/{p}/runs',json={'card_ids':[root,child],'pipeline':True,'missing_only':True})
    assert response.json()[0]['snapshot']['references'][0]['id']==previous['outputs'][1]

def test_missing_pipeline_reuses_most_recent_completed_parent(client,monkeypatch):
    p=project(client);root=card(client,p,title='Parent');child=card(client,p,parent_id=root,title='Child')
    mock_provider(monkeypatch)
    older=client.post(f'/api/projects/{p}/runs',json={'card_ids':[root]}).json()[0]
    client.post(f"/api/runs/{older['id']}/cancel")
    client.post(f'/api/projects/{p}/runs',json={'card_ids':[root]})
    assert tick()
    client.post(f"/api/runs/{older['id']}/retry")
    assert tick()
    completed=next(r for r in client.get(f'/api/projects/{p}').json()['runs'] if r['id']==older['id'])
    response=client.post(f'/api/projects/{p}/runs',json={'card_ids':[root,child],'pipeline':True,'missing_only':True})
    assert response.status_code==201
    assert response.json()[0]['snapshot']['references'][0]['id']==completed['selected']

def test_cancel_and_block(client):
    p=project(client);a=card(client,p);b=card(client,p,parent_id=a)
    runs=client.post(f'/api/projects/{p}/runs',json={'card_ids':[b],'pipeline':True}).json()
    client.post('/api/runs/'+runs[0]['id']+'/cancel');assert not tick()
    assert client.get(f'/api/projects/{p}').json()['runs'][1]['status']=='blocked'
def test_token_and_export(client):
    import zipfile
    p=project(client);aid=asset(client,p)
    result=client.post(f'/api/assets/{aid}/finish',json={'format':'webp','frame_width':0}).json()
    image=Image.open(io.BytesIO(client.get('/api/assets/'+result['id']+'/file').content)).convert('RGBA')
    assert image.size==(512,512) and image.getpixel((0,0))[3]==0
    assert image.getpixel((256,256))[3]==128
    archive=zipfile.ZipFile(io.BytesIO(client.get(f'/api/projects/{p}/export').content))
    assert len(archive.namelist())==1 and archive.namelist()[0].endswith('.webp')
@pytest.fixture
def export_clock(monkeypatch):
    from datetime import datetime, timezone
    from app import main

    class ExportDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 11, 25, 1, 0, 33, tzinfo=timezone.utc)

    monkeypatch.setattr(main, 'datetime', ExportDatetime)

@pytest.mark.parametrize(('name', 'safe_name'), [
    ('Café / Owl:bear"\r\n', 'Café _ Owl_bear___'),
    (' ... ', 'character'),
])
def test_project_export_filename_is_safe_and_counts_no_cards_without_images(client, export_clock, name, safe_name):
    from urllib.parse import quote
    p = client.post('/api/projects', json={'name':name,'instructions':''}).json()['id']
    cid = card(client, p)
    for response in [
        client.get(f'/api/projects/{p}/export'),
        client.post(f'/api/projects/{p}/export', json={'card_options':{cid:{'format':'original'}}}),
    ]:
        assert response.status_code == 200
        filename = f'{safe_name}_2026-11-25_01-00-33Z_0-cards.zip'
        assert response.headers['content-disposition'] == f"attachment; filename*=UTF-8''{quote(filename, safe='')}"

def test_project_export_applies_settings_to_all_card_images_without_mutating_sources(client, export_clock):
    import zipfile
    p = project(client)
    wide = card(client, p, title='Wide')
    small = card(client, p, title='Small')
    originals = {}
    with Session.begin() as session:
        for asset_id, run_id, card_id, name, role, source_id in [
            ('wide-output', 'wide-run', wide, 'Wide', 'output', None),
            ('wide-finished', None, wide, 'Wide token', 'finished', 'wide-output'),
            ('small-output', 'small-run', small, 'Small', 'output', None),
            ('unassigned', None, None, 'Unassigned', 'output', None),
        ]:
            path = asset_id + '.png'
            originals[asset_id] = image_bytes()
            (DATA / 'assets' / path).write_bytes(originals[asset_id])
            if run_id:
                session.add(Record(id=run_id, kind='run', project_id=p, body={'card_id':card_id,'outputs':[asset_id]}))
            body = {'path':path,'name':name,'role':role}
            if run_id: body['run_id'] = run_id
            if source_id: body['source_id'] = source_id
            session.add(Record(id=asset_id, kind='asset', project_id=p, body=body))

    options = {
        wide: {'format':'jpeg','max_width':20,'max_height':None,'quality':80,'lossless':False,'background':'#ffffff'},
        small: {'format':'webp','max_width':None,'max_height':30,'quality':90,'lossless':False,'background':'#ffffff'},
    }
    response = client.post(f'/api/projects/{p}/export', json={'card_options':options})
    assert response.status_code == 200 and response.headers['content-type'] == 'application/zip'
    assert response.headers['content-disposition'] == "attachment; filename*=UTF-8''Owlbear_2026-11-25_01-00-33Z_2-cards.zip"
    archive = zipfile.ZipFile(io.BytesIO(response.content))
    names = archive.namelist()
    assert len(names) == 4
    wide_images = [name for name in names if '/output/Wide-' in name or '/finished/Wide token-' in name]
    assert len(wide_images) == 2 and all('-export-20x30.jpg' in name for name in wide_images)
    small_image = next(name for name in names if '/output/Small-' in name)
    assert small_image.endswith('-export-20x30.webp')
    unassigned_image = next(name for name in names if '/output/Unassigned-' in name)
    assert unassigned_image.endswith('.png') and archive.read(unassigned_image) == originals['unassigned']
    for asset_id, data in originals.items():
        assert (DATA / 'assets' / f'{asset_id}.png').read_bytes() == data
    raw_response = client.get(f'/api/projects/{p}/export')
    assert raw_response.headers['content-disposition'] == "attachment; filename*=UTF-8''Owlbear_2026-11-25_01-00-33Z_2-cards.zip"
    raw_archive = zipfile.ZipFile(io.BytesIO(raw_response.content))
    assert all(name.endswith('.png') for name in raw_archive.namelist())
    assert client.post(f'/api/projects/{p}/export', json={'card_options':{wide:options[wide]}}).status_code == 400
    response = client.post(f'/api/projects/{p}/export', json={'card_options':{small:options[small]},'excluded_card_ids':[wide]})
    assert response.status_code == 200
    assert response.headers['content-disposition'] == "attachment; filename*=UTF-8''Owlbear_2026-11-25_01-00-33Z_1-card.zip"
    archive = zipfile.ZipFile(io.BytesIO(response.content))
    assert len(archive.namelist()) == 2
    assert any('/output/Small-' in name for name in archive.namelist())
    assert archive.read(next(name for name in archive.namelist() if '/output/Unassigned-' in name)) == originals['unassigned']
    response = client.post(f'/api/projects/{p}/export', json={'card_options':{},'excluded_card_ids':[wide,small]})
    assert response.status_code == 200
    assert response.headers['content-disposition'] == "attachment; filename*=UTF-8''Owlbear_2026-11-25_01-00-33Z_0-cards.zip"
    archive = zipfile.ZipFile(io.BytesIO(response.content))
    assert len(archive.namelist()) == 1 and '/output/Unassigned-' in archive.namelist()[0]
    assert client.post(f'/api/projects/{p}/export', json={'card_options':options,'excluded_card_ids':['unknown']}).status_code == 400
    response = client.post(f'/api/projects/{p}/export', json={
        'card_options':{wide:options[wide]}, 'excluded_card_ids':[small],
        'included_asset_ids':['wide-output'], 'include_unassigned':False,
    })
    assert response.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(response.content)).namelist()
    assert len(names) == 1 and '/output/Wide-' in names[0]
    assert all((DATA / 'assets' / f'{asset_id}.png').read_bytes() == data for asset_id, data in originals.items())
    assert client.post(f'/api/projects/{p}/export', json={'card_options':options,'include_unassigned':'false'}).status_code == 422

def test_project_export_identifies_unavailable_images_and_allows_retry(client):
    import zipfile
    p = project(client); cid = card(client, p)
    with Session.begin() as session:
        session.add(Record(id='run-one', kind='run', project_id=p, body={'card_id':cid,'outputs':['image-one','image-two']}))
        for image in ['image-one', 'image-two']:
            session.add(Record(id=image, kind='asset', project_id=p, body={'path':image+'.png','name':'Same name','role':'output','run_id':'run-one'}))
    (DATA / 'assets' / 'image-one.png').write_bytes(image_bytes())
    request = {'card_options':{cid:{'format':'png'}}, 'included_asset_ids':['image-one','image-two'], 'include_unassigned':False}
    response = client.post(f'/api/projects/{p}/export', json=request)
    assert response.status_code == 404 and 'image-two' in response.json()['detail']
    (DATA / 'assets' / 'image-two.png').write_bytes(b'not an image')
    response = client.post(f'/api/projects/{p}/export', json=request)
    assert response.status_code == 400 and 'image-two' in response.json()['detail']
    request['included_asset_ids'] = ['image-one']
    response = client.post(f'/api/projects/{p}/export', json=request)
    assert response.status_code == 200
    assert len(zipfile.ZipFile(io.BytesIO(response.content)).namelist()) == 1
    request['included_asset_ids'] = ['image-one', 'missing-id']
    response = client.post(f'/api/projects/{p}/export', json=request)
    assert response.status_code == 400 and 'missing-id' in response.json()['detail']

def test_project_export_version_labels_and_individual_image_selection(client, monkeypatch):
    import zipfile
    p = project(client)
    cid = card(client, p)
    mock_provider(monkeypatch, 2)
    client.post(f'/api/projects/{p}/runs', json={'card_ids':[cid]})
    assert tick()
    first = client.get(f'/api/projects/{p}').json()['runs'][0]['outputs'][0]
    finished = client.post(f'/api/assets/{first}/finish', json={'format':'png'}).json()['id']
    client.post(card_api_path(client, cid, '/generate'))
    assert tick()
    assert client.post(card_api_path(client, cid, '/main-image'), json={'asset_id':first}).status_code == 200
    data = client.get(f'/api/projects/{p}').json()
    newest = data['runs'][-1]['outputs'][0]
    options = {cid: {'format':'original'}}
    for response in [client.get(f'/api/projects/{p}/export'), client.post(f'/api/projects/{p}/export', json={'card_options':options})]:
        assert response.status_code == 200
        names = zipfile.ZipFile(io.BytesIO(response.content)).namelist()
        assert '-S1-v1-shown' in next(name for name in names if first[:8] in name)
        assert '-S1-v1' in next(name for name in names if finished[:8] in name)
        assert '-S2-v1-latest' in next(name for name in names if newest[:8] in name)
    response = client.post(f'/api/projects/{p}/export', json={'card_options':options,'included_asset_ids':[first, finished]})
    assert response.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(response.content)).namelist()
    assert len(names) == 2 and any(first[:8] in name for name in names) and any(finished[:8] in name for name in names)
    assert client.post(f'/api/projects/{p}/export', json={'card_options':options,'included_asset_ids':[]}).status_code == 200
    assert client.post(f'/api/projects/{p}/export', json={'card_options':options,'included_asset_ids':['unknown']}).status_code == 400
    assert client.post(card_api_path(client, cid, '/preview/clear'), json={'output_ids':data['runs'][0]['outputs']}).status_code == 200
    names = zipfile.ZipFile(io.BytesIO(client.get(f'/api/projects/{p}/export').content)).namelist()
    assert '-S2-v1-latest-shown' in next(name for name in names if newest[:8] in name)
    latest_finished = client.post(f'/api/assets/{newest}/finish', json={'format':'png'}).json()['id']
    for output in data['runs'][-1]['outputs']:
        assert client.delete(f'/api/assets/{output}').status_code == 200
    response = client.get(f'/api/projects/{p}/export')
    names = zipfile.ZipFile(io.BytesIO(response.content)).namelist()
    assert '-S2-v1-latest' in next(name for name in names if latest_finished[:8] in name)

def test_mapping_and_validation(client):
    graph={'1':{'class_type':'CLIPTextEncode','inputs':{'text':''}},'2':{'class_type':'SaveImage','inputs':{'images':['1',0]}}}
    payload={'name':'Flux','graph':graph,'mappings':{'prompt':['1','text']},'outputs':['2']}
    w=client.post('/api/workflows',json=payload);assert w.status_code==201
    comfy = next(provider for provider in client.get('/api/providers').json() if provider['id']=='comfyui')
    assert comfy['workflows'][0]['id']==w.json()['id']
    assert comfy['workflows'][0]['capabilities']['text_to_image'] is True
    assert comfy['workflows'][0]['parameters']=={}
    mapped=map_workflow(payload,'New prompt',{},{});assert mapped['1']['inputs']['text']=='New prompt'
    assert graph['1']['inputs']['text']==''
    p=project(client);a=card(client,p,parameters={'unsupported':1})
    assert client.post(f'/api/projects/{p}/runs',json={'card_ids':[a]}).status_code==400
    assert not client.get(f'/api/projects/{p}').json()['runs']
def test_model_catalog_exposes_and_validates_capabilities(client, monkeypatch):
    monkeypatch.setenv('OPENAI_IMAGE_MODEL', 'gpt-image-1')
    openai=next(provider for provider in client.get('/api/providers').json() if provider['id']=='openai')
    assert openai['default_model']=='gpt-image-2.6-sunburst'
    models={model['id']:model for model in openai['models']}
    assert models['gpt-image-2.6-flare']['status']=='current' and models['gpt-image-2.6-flare']['active'] is True
    assert models['gpt-image-1']['status']=='deprecated' and models['gpt-image-1']['active'] is False
    assert models['gpt-image-1-mini']['status']=='deprecated' and models['gpt-image-1-mini']['active'] is False
    assert models['gpt-image-1.5']['status']=='deprecated' and models['gpt-image-1.5']['active'] is False
    assert client.put('/api/settings',json={'instructions':'', 'comfyui_url':'http://localhost:8188', 'openai_model':'gpt-image-1'}).status_code==400
    assert client.get('/api/settings').json()['openai_model'] is None
    model=models['gpt-image-2.6-sunburst']
    assert model['catalogued'] is True
    assert model['capabilities']['image_editing'] is True
    assert model['parameters']['quality']['values']==['auto','low','medium','high','xhigh','max']
    assert model['parameters']['output_format']['default']=='webp'
    assert model['parameters']['output_compression']['default']==100
    p=project(client);default_id=card(client,p)
    defaults=next(item for item in client.get(f'/api/projects/{p}').json()['cards'] if item['id']==default_id)['parameters']
    assert defaults['output_format']=='webp' and defaults['output_compression']==100
    p=project(client);a=card(client,p,parameters={'quality':'ultra'})
    response=client.post(f'/api/projects/{p}/runs',json={'card_ids':[a]})
    assert response.status_code==400
    assert 'quality' in response.json()['detail']
    a=card(client,p,parameters={'size':'500x500'})
    assert client.post(f'/api/projects/{p}/runs',json={'card_ids':[a]}).status_code==400
    a=card(client,p,parameters={'output_compression':50})
    response=client.post(f'/api/projects/{p}/runs',json={'card_ids':[a]})
    assert response.status_code==400 and 'output_format' in response.json()['detail']
    a=card(client,p,parameters={'output_format':'webp','output_compression':50})
    assert client.post(f'/api/projects/{p}/runs',json={'card_ids':[a]}).status_code==201

def test_model_management_persists_order_alias_and_activation(client, monkeypatch):
    monkeypatch.delenv('OPENAI_IMAGE_MODEL', raising=False)
    def openai():
        return next(provider for provider in client.get('/api/providers').json() if provider['id']=='openai')
    original=openai()['models']
    preferences=[{'provider':'openai','model_id':model['id'],'active':model['active'],'alias':''} for model in original]
    legacy=next(item for item in preferences if item['model_id']=='gpt-image-1')
    legacy.update(active=True, alias='  Vintage  ')
    default=next(item for item in preferences if item['model_id']=='gpt-image-2.6-sunburst')
    default['active']=False
    preferences.remove(legacy)
    preferences.insert(0,legacy)
    assert client.put('/api/model-preferences',json={'models':preferences}).status_code==200
    updated=openai()
    assert updated['models'][0]['id']=='gpt-image-1'
    assert updated['models'][0]['alias']=='Vintage'
    assert updated['models'][0]['status']=='deprecated' and updated['models'][0]['active'] is True
    assert updated['default_model']=='gpt-image-1'
    assert next(item for item in updated['models'] if item['id']=='gpt-image-2.6-sunburst')['active'] is False
    config=client.get('/api/settings').json()
    config['instructions']='Saved independently'
    assert client.put('/api/settings',json=config).status_code==200
    assert openai()['models'][0]['alias']=='Vintage'
    p=project(client)
    a=card(client,p,parameters={'size':'1024x1024'})
    run=client.post(f'/api/projects/{p}/runs',json={'card_ids':[a]})
    assert run.status_code==201
    assert run.json()[0]['snapshot']['model']=='gpt-image-1'
    assert run.json()[0]['snapshot']['model_metadata']['status']=='deprecated'
    overridden=card(client,p,model_override='gpt-image-2.6-sunburst')
    historical=client.post(f'/api/projects/{p}/runs',json={'card_ids':[overridden]})
    assert historical.status_code==201
    assert historical.json()[0]['snapshot']['model']=='gpt-image-2.6-sunburst'
    assert client.put('/api/model-preferences',json={'models':[dict(item,active=False) for item in preferences]}).status_code==400
    assert client.put('/api/model-preferences',json={'models':preferences[:-1]}).status_code==400
    assert client.put('/api/model-preferences',json={'models':preferences+[preferences[0]]}).status_code==400
    assert openai()['models'][0]['active'] is True

def test_missing_key_is_actionable(client,monkeypatch):
    monkeypatch.delenv('OPENAI_API_KEY',raising=False)
    p=project(client);a=card(client,p)
    client.post(f'/api/projects/{p}/runs',json={'card_ids':[a]});tick()
    assert 'not configured' in client.get(f'/api/projects/{p}').json()['runs'][0]['message']

def test_model_defaults_overrides_and_snapshots(client, monkeypatch):
    monkeypatch.setenv('OPENAI_IMAGE_MODEL', 'env-model')
    with Session.begin() as s:
        s.add(Record(id='settings', kind='settings', body={'instructions': 'Legacy', 'comfyui_url': 'http://localhost:8188'}))
    settings = client.get('/api/settings').json()
    assert settings['openai_model'] is None
    assert settings['open_character_on_startup'] is True
    assert client.get('/api/providers').json()[0]['model'] == 'env-model'
    p = project(client)
    inherited = card(client, p)
    overridden = card(client, p, model_override='  card-model  ')
    def run(cid):
        response = client.post(f'/api/projects/{p}/runs', json={'card_ids': [cid]})
        assert response.status_code == 201
        return response.json()[0]
    old = run(inherited)
    assert old['snapshot']['model'] == 'env-model'
    assert old['snapshot']['model_metadata']['catalogued'] is False
    assert old['snapshot']['model_metadata']['parameters']['complexity']['default'] == 'high'
    settings['openai_model'] = ' studio-model '
    saved = client.put('/api/settings', json=settings)
    assert saved.status_code == 200 and saved.json()['openai_model'] == 'studio-model'
    assert client.get('/api/providers').json()[0]['model'] == 'studio-model'
    current = run(inherited)
    specific = run(overridden)
    assert current['snapshot']['model'] == 'studio-model'
    assert specific['snapshot']['model'] == 'card-model'
    assert client.get(f'/api/projects/{p}').json()['runs'][0]['snapshot']['model'] == 'env-model'
    mock_provider(monkeypatch)
    assert tick()
    completed = client.get(f'/api/projects/{p}').json()['runs'][0]
    revised = client.post(f"/api/runs/{old['id']}/revise", json={'asset_id': completed['selected'], 'feedback': 'Revise'}).json()
    assert revised['snapshot']['model'] == 'env-model'
    settings['openai_model'] = ' '
    assert client.put('/api/settings', json=settings).json()['openai_model'] is None
    assert run(inherited)['snapshot']['model'] == 'env-model'
    assert run(overridden)['snapshot']['model'] == 'card-model'

def test_startup_preference_persists_with_settings(client):
    settings = client.get('/api/settings').json()
    assert settings['open_character_on_startup'] is True
    settings['open_character_on_startup'] = False
    assert client.put('/api/settings', json=settings).json()['open_character_on_startup'] is False
    assert client.get('/api/settings').json()['open_character_on_startup'] is False
    settings['openai_model'] = 'another-model'
    assert client.put('/api/settings', json=settings).json()['open_character_on_startup'] is False
    for mode in ['home', 'last_opened', 'last_edited']:
        settings['startup_page'] = mode
        assert client.put('/api/settings', json=settings).status_code == 200
        assert client.get('/api/settings').json()['startup_page'] == mode
    settings['startup_page'] = 'invalid'
    assert client.put('/api/settings', json=settings).status_code == 422

def test_reference_limits_are_read_only_settings(client):
    settings = client.get('/api/settings').json()
    expected_limits = settings['reference_limits']
    expected_total = settings['total_reference_limit']
    assert set(expected_limits) == {'source', 'character', 'style', 'composition'}
    settings['reference_limits'] = {
        role: limit + 1 if limit is not None else 0
        for role, limit in expected_limits.items()
    }
    settings['total_reference_limit'] = (
        expected_total + 1 if expected_total is not None else 0
    )

    response = client.put('/api/settings', json=settings)

    assert response.status_code == 200
    assert response.json()['reference_limits'] == expected_limits
    assert response.json()['total_reference_limit'] == expected_total
    with Session() as session:
        saved = session.get(Record, 'settings')
        assert 'reference_limits' not in saved.body
        assert 'total_reference_limit' not in saved.body

def test_default_export_format_persists_and_validates(client):
    settings = client.get('/api/settings').json()
    assert settings['default_export_format'] == 'original'
    settings['default_export_format'] = 'webp'
    assert client.put('/api/settings', json=settings).status_code == 200
    assert client.get('/api/settings').json()['default_export_format'] == 'webp'
    settings['default_export_format'] = 'gif'
    assert client.put('/api/settings', json=settings).status_code == 422

def test_sidebar_order_persists_and_validates(client):
    settings = client.get('/api/settings').json()
    assert settings['sidebar_order'] == 'hybrid'
    for order in ('instructions_first', 'hybrid', 'images_first'):
        settings['sidebar_order'] = order
        assert client.put('/api/settings', json=settings).status_code == 200
        assert client.get('/api/settings').json()['sidebar_order'] == order
    settings['sidebar_order'] = 'invalid'
    assert client.put('/api/settings', json=settings).status_code == 422

def test_template_count_placement_persists_and_validates(client):
    settings = client.get('/api/settings').json()
    assert settings['template_count_placement'] == 'right'
    settings['template_count_placement'] = 'below'
    assert client.put('/api/settings', json=settings).status_code == 200
    assert client.get('/api/settings').json()['template_count_placement'] == 'below'
    settings['template_count_placement'] = 'invalid'
    assert client.put('/api/settings', json=settings).status_code == 422

def test_backend_language_is_not_editable_from_studio_settings(client, monkeypatch):
    monkeypatch.delenv('PROMPT_MODEL', raising=False)
    with Session.begin() as s:
        s.add(Record(id='settings', kind='settings', body={'instructions': 'Legacy', 'comfyui_url': 'http://localhost:8188', 'backend_locale': 'en'}))
    settings = client.get('/api/settings').json()
    assert 'backend_locale' not in settings
    original_mode = app.state.developer_mode
    try:
        app.state.developer_mode = False
        assert client.get('/api/frontend-config').json() == {'frontend_language': 'en', 'developer_mode': False}
        assert client.put('/api/settings', json=settings).status_code == 200
        settings['backend_locale'] = 'en'
        assert client.put('/api/settings', json=settings).status_code == 422
        assert 'backend_locale' not in client.get('/api/settings').json()
    finally:
        app.state.developer_mode = original_mode

def test_frontend_config_reports_backend_mode(client):
    original_mode = app.state.developer_mode
    try:
        app.state.developer_mode = False
        assert client.get('/api/frontend-config').json()['developer_mode'] is False
        app.state.developer_mode = True
        assert client.get('/api/frontend-config').json()['developer_mode'] is True
    finally:
        app.state.developer_mode = original_mode

@pytest.fixture
def prompt_provider(monkeypatch):
    for name in ('GEMINI_API_KEY', 'PROMPT_PROVIDER', 'PROMPT_BASE_URL', 'PROMPT_API_KEY', 'PROMPT_REASONING_EFFORT'):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv('PROMPT_MODEL', 'prompt-test')
    monkeypatch.setenv('OPENAI_API_KEY', 'image-test')
    requests = []

    async def send(self, request):
        requests.append(request)
        return httpx.Response(200, json={'choices': [
            {'finish_reason': 'stop', 'message': {'content': '  Un ciel bleu  '}}
        ]})

    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', send)
    return requests


def test_prompt_suggestion_requires_opt_in_and_separate_custom_key(client, prompt_provider, monkeypatch):
    body = {'prompt': '', 'kind': 'image'}
    for name, value in [('PROMPT_MODEL', ''), ('PROMPT_BASE_URL', 'https://example.org/v1'),
                        ('PROMPT_REASONING_EFFORT', 'invalid')]:
        with monkeypatch.context() as patch:
            patch.setenv(name, value)
            assert 'prompt_assistance' not in client.get('/api/frontend-config').json()
            assert client.post('/api/prompt-suggestion', json=body).status_code == 503
    assert not prompt_provider
    config = client.get('/api/frontend-config')
    assert config.json()['prompt_assistance'] is True
    assert 'image-test' not in config.text and 'prompt-test' not in config.text
    assert client.post('/api/prompt-suggestion', json=body).json() == {'prompt': 'Un ciel bleu'}
    request, = prompt_provider
    assert request.url == 'https://api.openai.com/v1/chat/completions'
    assert request.headers['authorization'].split() == ['Bearer', 'image-test']
    payload = json.loads(request.content)
    assert 'reasoning_effort' not in payload
    assert 'Generate' in payload['messages'][0]['content']
    assert json.loads(payload['messages'][1]['content']) == {'prompt': '', 'instructions': ''}


def test_prompt_suggestion_only_allows_http_on_loopback(client, prompt_provider, monkeypatch):
    monkeypatch.setenv('PROMPT_API_KEY', 'custom-test')
    body = {'prompt': 'A lake', 'kind': 'image'}
    for host in ('example.org', '192.168.1.5'):
        monkeypatch.setenv('PROMPT_BASE_URL', f'http://{host}/v1')
        assert 'prompt_assistance' not in client.get('/api/frontend-config').json()
        assert client.post('/api/prompt-suggestion', json=body).status_code == 503
    assert not prompt_provider
    for host in ('localhost', '127.0.0.1', '[::1]'):
        monkeypatch.setenv('PROMPT_BASE_URL', f'http://{host}:8080/v1')
        assert client.post('/api/prompt-suggestion', json=body).status_code == 200
        assert prompt_provider[-1].url == f'http://{host}:8080/v1/chat/completions'


def test_prompt_suggestion_only_sends_field_and_steering(client, prompt_provider, monkeypatch):
    monkeypatch.setenv('PROMPT_BASE_URL', 'https://example.org/custom/v1/')
    monkeypatch.setenv('PROMPT_API_KEY', 'custom-test')
    monkeypatch.setenv('PROMPT_REASONING_EFFORT', 'low')
    body = {'prompt': 'Ciel bleu, sans "{{nuages}}"', 'instructions': 'Plus clair'}
    for kind in ('edit', 'shared'):
        response = client.post('/api/prompt-suggestion', json={**body, 'kind': kind})
        assert response.json() == {'prompt': 'Un ciel bleu'}
        request = prompt_provider[-1]
        assert request.url == 'https://example.org/custom/v1/chat/completions'
        assert request.headers['authorization'].split() == ['Bearer', 'custom-test']
        payload = json.loads(request.content)
        assert payload['reasoning_effort'] == 'low'
        assert payload['model'] == 'prompt-test'
        system, user = payload['messages']
        assert json.loads(user['content']) == body
        assert ('edit request' if kind == 'edit' else 'reusable guidance') in system['content']
    assert len(prompt_provider) == 2


def test_prompt_suggestion_rejects_invalid_input_before_provider(client, prompt_provider):
    body = {'prompt': '', 'instructions': '', 'kind': 'image'}
    for invalid in ({'prompt': 'a' * 20001}, {'instructions': 'a' * 2001}, {'prompt': 42},
                    {'kind': 'other'}, {'model': 'unexpected'}):
        assert client.post('/api/prompt-suggestion', json=body | invalid).status_code == 422
    assert not prompt_provider


@pytest.mark.parametrize('reply', [
    httpx.Response(401, text='private'),
    httpx.Response(200, text='private'),
    httpx.Response(200, json={'choices': [{'finish_reason': 'length', 'message': {'content': 'private'}}]}),
    httpx.Response(200, json={'choices': [{'finish_reason': 'stop', 'message': {'content': ' '}}]}),
    httpx.Response(200, json={'choices': [{'finish_reason': 'stop', 'message': {'content': 'x' * 20001}}]}),
    httpx.ReadTimeout('private'),
])
def test_prompt_suggestion_fails_safely(client, prompt_provider, monkeypatch, reply):
    async def send(self, request):
        if isinstance(reply, Exception):
            raise reply
        return reply

    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', send)
    body = {'prompt': 'original', 'instructions': '', 'kind': 'image'}
    response = client.post('/api/prompt-suggestion', json=body)
    assert response.status_code == 502
    assert 'private' not in response.text and 'image-test' not in response.text


def test_developer_mode_guard_rejects_disabled_mode():
    from types import SimpleNamespace
    from fastapi import HTTPException
    from app.routes.developer_samples import require_developer_mode

    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(developer_mode=False)))
    with pytest.raises(HTTPException) as error:
        require_developer_mode(request)
    assert error.value.status_code == 403
    request.app.state.developer_mode = True
    assert require_developer_mode(request) is None

def test_last_edited_tracks_changes_not_views_or_noop_saves(client, monkeypatch):
    p = project(client)
    def edited():
        return next(r for r in client.get('/api/projects').json() if r['id'] == p).get('last_edited_at')
    cid = card(client, p)
    first = edited()
    assert first
    client.get(f'/api/projects/{p}')
    client.put(f'/api/projects/{p}', json={'name':'Owlbear', 'instructions':'Six legs; same markings.'})
    client.put(card_api_path(client, cid), json={'title':'Pose', 'prompt':'Rearing up'})
    assert edited() == first
    client.put(card_api_path(client, cid), json={'title':'New pose'})
    second = edited()
    assert second > first
    mock_provider(monkeypatch)
    assert client.post(f'/api/projects/{p}/runs', json={'card_ids':[cid]}).status_code == 201
    assert tick()
    assert edited() == second
    client.post(f'/api/projects/{p}/cards',json={'title':'Invalid', 'parent_id':'missing'})
    assert edited() == second
    aid = asset(client, p, 'style')
    third = edited()
    assert third > second
    client.delete(f'/api/assets/{aid}/reference')
    fourth = edited()
    assert fourth > third
    client.post(f'/api/projects/{p}/card-templates/basic')
    fifth = edited()
    assert fifth > fourth
    client.delete(card_api_path(client, cid))
    assert edited() > fifth

def test_card_model_override_validation_and_clearing(client):
    p = project(client)
    assert client.post(f'/api/projects/{p}/cards', json={'title': 'Invalid', 'model_override': 'x' * 121}).status_code == 422
    cid = card(client, p, model_override='card-model')
    updated = client.put(card_api_path(client, cid), json={'title': 'Pose', 'prompt': 'Updated', 'model_override': ' '})
    assert updated.json()['model_override'] is None

def test_card_export_options_are_validated_and_persisted(client):
    p = project(client)
    created = client.post(f'/api/projects/{p}/cards', json={'title': 'Pose'}).json()
    other = client.post(f'/api/projects/{p}/cards', json={'title': 'Other'}).json()
    foreign = card(client, project(client))
    assert created['export_options'] is None

    body = {key: value for key, value in created.items() if key not in ('id', 'created')}
    body['export_options'] = {
        'format': 'webp', 'max_width': 512, 'max_height': 768,
        'quality': 75, 'lossless': True, 'background': '#112233',
    }
    updated = client.put(card_api_path(client, created['id']), json=body)
    assert updated.status_code == 200
    assert updated.json()['export_options'] == body['export_options']

    body['title'] = 'Changed title'
    updated = client.put(card_api_path(client, created['id']), json=body)
    options = {
        'format': 'jpeg', 'max_width': 300, 'max_height': None,
        'quality': 80, 'lossless': False, 'background': '#112233',
    }
    saved = client.put(card_api_path(client, created['id'], '/export-options'), json=options)
    assert saved.status_code == 200
    assert saved.json()['title'] == 'Changed title'
    assert saved.json()['export_options'] == options
    without_options = {key: value for key, value in body.items() if key != 'export_options'}
    assert client.put(card_api_path(client, created['id']), json=without_options).json()['export_options'] == options

    options['max_width'] = 8193
    assert client.put(card_api_path(client, created['id'], '/export-options'), json=options).status_code == 422
    body['export_options']['max_width'] = 8193
    assert client.put(card_api_path(client, created['id']), json=body).status_code == 422

    batch_options = {
        'format': 'webp', 'max_width': 640, 'max_height': 640,
        'quality': 70, 'lossless': True, 'background': '#445566',
    }
    batch_url = f"/api/projects/{p}/cards/batch-export-options"
    assert client.post(batch_url, json={'card_ids': [created['id'], foreign], 'export_options': batch_options}).status_code == 400
    assert client.post(batch_url, json={'card_ids': [created['id']], 'export_options': {'format': 'jpeg', 'max_width': 9000}}).status_code == 422
    assert client.post(batch_url, json={'card_ids': [created['id']], 'export_options': batch_options}).status_code == 200
    after_set = client.get(f'/api/projects/{p}').json()['cards']
    assert next(item for item in after_set if item['id'] == created['id'])['export_options'] == batch_options
    assert next(item for item in after_set if item['id'] == other['id'])['export_options'] is None
    assert client.post(batch_url, json={'card_ids': [created['id'], other['id']], 'export_options': None}).status_code == 200
    after_reset = client.get(f'/api/projects/{p}').json()['cards']
    assert all(item['export_options'] is None for item in after_reset)

def test_origin_and_bad_image(client):
    assert client.post('/api/projects',json={'name':'bad'},headers={'Origin':'https://unrelated.example'}).status_code==403
    p=project(client)
    assert client.post(f'/api/projects/{p}/assets',files={'file':('bad.png',b'not image')},data={'role':'source'}).status_code==400

def test_restart_recovery_and_cancel_during_execution(client,monkeypatch):
    from app.worker import recover
    p=project(client);a=card(client,p)
    r=client.post(f'/api/projects/{p}/runs',json={'card_ids':[a]}).json()[0]
    with Session.begin() as s:
        row=s.get(Record,r['id']);row.body={**row.body,'status':'running'}
    recover()
    assert client.get(f'/api/projects/{p}').json()['runs'][0]['status']=='interrupted'
    client.post('/api/runs/'+r['id']+'/retry')
    def cancel_in_generation(snap,progress,cancelled):
        client.post('/api/runs/'+r['id']+'/cancel')
        assert cancelled()
        return [image_bytes()]
    monkeypatch.setattr(providers,'generate',cancel_in_generation)
    tick()
    done=client.get(f'/api/projects/{p}').json()['runs'][0]
    assert done['status']=='cancelled' and done['outputs']==[]

def test_composition_and_pipeline_source_share_the_total_limit(client):
    p = project(client)
    parent = card(client, p)
    child = card(client, p, parent_id=parent, model_override='custom-model')
    for role in ('character', 'character', 'character', 'style', 'composition'):
        asset(client, p, role)
    response = client.post(f'/api/projects/{p}/runs', json={'card_ids': [child], 'pipeline': True})
    assert response.status_code == 400
    assert 'including the source image' in response.text
    assert client.get(f'/api/projects/{p}').json()['runs'] == []
    assert client.post(f'/api/projects/{p}/runs', json={'card_ids': [child]}).status_code == 201


def reference_bytes(client, project_id, source_id, fmt):
    if fmt == 'png':
        return client.get(f'/api/assets/{source_id}/file').content
    token = client.post(f'/api/assets/{source_id}/finish', json={'format': 'webp'}).json()
    response = client.post(f"/api/projects/{project_id}/assets/{token['id']}/reference", json={'role': 'source'})
    assert response.is_success
    return client.get(f"/api/assets/{token['id']}/file").content


@pytest.mark.parametrize('composition,fmt', [(False, 'png'), (True, 'png'), (True, 'webp')])
def test_openai_adapter_edits_with_labeled_references(client,monkeypatch,composition,fmt):
    import base64
    import httpx
    p = project(client)
    source = asset(client, p)
    a = card(client, p, model_override='card-model')
    raw = reference_bytes(client, p, source, fmt)
    if composition:
        asset(client, p, 'composition')
    snap=client.post(f'/api/projects/{p}/runs',json={'card_ids':[a]}).json()[0]['snapshot']
    monkeypatch.setenv('OPENAI_API_KEY','test-key-not-a-secret')
    real_client=httpx.Client
    def handler(request):
        assert request.url.path=='/v1/images/edits'
        content=request.read()
        assert b'Reference image order: 1: source' in content
        assert (b'2: composition' in content) == composition
        assert f'filename="source.{fmt}"'.encode() in content
        assert f'Content-Type: image/{fmt}'.encode() in content
        assert raw in content
        assert (b'framing, layout, and spatial arrangement' in content) == composition
        assert b'name="image[]"' in content
        assert b'card-model' in content
        return httpx.Response(200,json={'data':[{'b64_json':base64.b64encode(image_bytes()).decode()}]})
    monkeypatch.setattr(providers.httpx,'Client',lambda **kw:real_client(transport=httpx.MockTransport(handler),**kw))
    output=providers.generate(snap,lambda *args:None,lambda:False)
    assert len(output)==1 and Image.open(io.BytesIO(output[0])).size==(40,60)

def test_openai_generation_uses_saved_model(client, monkeypatch):
    import base64
    import httpx
    import json
    p = project(client)
    a = card(client, p, model_override='saved-model')
    snap = client.post(f'/api/projects/{p}/runs', json={'card_ids': [a]}).json()[0]['snapshot']
    monkeypatch.setenv('OPENAI_API_KEY', 'test-key-not-a-secret')
    monkeypatch.setenv('OPENAI_IMAGE_MODEL', 'changed-model')
    real_client = httpx.Client
    def handler(request):
        assert request.url.path == '/v1/images/generations'
        payload=json.loads(request.read())
        assert payload['model'] == 'saved-model'
        assert payload['complexity']=='high' and payload['output_format']=='webp' and payload['output_compression']==100
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(image_bytes()).decode()}]})
    monkeypatch.setattr(providers.httpx, 'Client', lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))
    assert len(providers.generate(snap, lambda *args: None, lambda: False)) == 1

@pytest.mark.parametrize('fmt', ['png', 'webp'])
def test_comfy_adapter_upload_mapping_and_outputs(client,monkeypatch,fmt):
    import httpx,json
    p = project(client)
    source = asset(client, p)
    graph={'1':{'class_type':'LoadImage','inputs':{'image':'placeholder.png'}},'2':{'class_type':'CLIPTextEncode','inputs':{'text':''}},'3':{'class_type':'SaveImage','inputs':{'images':['1',0]}}}
    w=client.post('/api/workflows',json={'name':'Test','graph':graph,'mappings':{'source':['1','image'],'prompt':['2','text']},'outputs':['3']}).json()
    a=card(client,p,provider='comfyui',parameters={},workflow_id=w['id'],model_override='ignored-openai-model')
    raw = reference_bytes(client, p, source, fmt)
    snap=client.post(f'/api/projects/{p}/runs',json={'card_ids':[a]}).json()[0]['snapshot']
    assert snap['model'] is None
    real_client=httpx.Client
    def handler(request):
        path=request.url.path
        if path=='/object_info':return httpx.Response(200,json={name:{'input':{}} for name in ['LoadImage','CLIPTextEncode','SaveImage']})
        if path == '/upload/image':
            content = request.read()
            assert f'Content-Type: image/{fmt}'.encode() in content
            assert raw in content
            return httpx.Response(200, json={'name': 'uploaded.png', 'subfolder': 'inputs'})
        if path=='/prompt':
            body=json.loads(request.read());assert body['prompt']['1']['inputs']['image']=='inputs/uploaded.png';assert 'Rearing up' in body['prompt']['2']['inputs']['text']
            return httpx.Response(200,json={'prompt_id':'job'})
        if path=='/history/job':return httpx.Response(200,json={'job':{'outputs':{'3':{'images':[{'filename':'result.png','type':'output','subfolder':''}]}}}})
        if path=='/view':return httpx.Response(200,content=image_bytes())
        raise AssertionError(path)
    monkeypatch.setattr(providers.httpx,'Client',lambda **kw:real_client(transport=httpx.MockTransport(handler),**kw))
    def no_ws(*args,**kw):raise OSError('No websocket in test')
    monkeypatch.setattr(providers,'connect',no_ws)
    assert len(providers.generate(snap,lambda *args:None,lambda:False))==1

def test_comfy_websocket_progress_and_preview(monkeypatch):
    import httpx,json
    history_calls=0
    real_client=httpx.Client
    def handler(request):
        nonlocal history_calls
        if request.url.path=='/object_info':return httpx.Response(200,json={'SaveImage':{'input':{}}})
        if request.url.path=='/prompt':return httpx.Response(200,json={'prompt_id':'job'})
        if request.url.path=='/history/job':
            history_calls+=1
            return httpx.Response(200,json={} if history_calls<3 else {'job':{'outputs':{'1':{'images':[{'filename':'out.png'}]}}}})
        if request.url.path=='/view':return httpx.Response(200,content=image_bytes())
        raise AssertionError(request.url.path)
    events=iter([json.dumps({'type':'execution_start','data':{'prompt_id':'job'}}),b'12345678'+image_bytes(),json.dumps({'type':'progress','data':{'value':5,'max':10,'prompt_id':'job'}})])
    class Socket:
        def __enter__(self):return self
        def __exit__(self,*args):pass
        def recv(self,**kw):return next(events)
    monkeypatch.setattr(providers,'connect',lambda *a,**k:Socket())
    monkeypatch.setattr(providers.time,'sleep',lambda n:None)
    monkeypatch.setattr(providers.httpx,'Client',lambda **kw:real_client(transport=httpx.MockTransport(handler),**kw))
    snap={'card':{'provider':'comfyui','parameters':{}},'references':[],'prompt':'Test','comfyui_url':'http://local','workflow':{'graph':{'1':{'class_type':'SaveImage','inputs':{'text':''}}},'mappings':{'prompt':['1','text']},'outputs':['1']}}
    updates=[]
    assert len(providers.generate(snap,lambda *args:updates.append(args),lambda:False))==1
    assert any(len(u)==3 and u[2]==image_bytes() for u in updates)
    assert any(u[1]==50 for u in updates)

def test_history_visibility_is_project_scoped_reversible_and_preserves_runs(client, monkeypatch):
    p = project(client); cid = card(client, p)
    mock_provider(monkeypatch)
    finished = client.post(f'/api/projects/{p}/runs', json={'card_ids': [cid]}).json()[0]
    assert tick()
    active = client.post(f'/api/projects/{p}/runs', json={'card_ids': [cid]}).json()[0]
    other = project(client); other_card = card(client, other)
    foreign = client.post(f'/api/projects/{other}/runs', json={'card_ids': [other_card]}).json()[0]
    before = client.get(f'/api/projects/{p}').json()
    endpoint = f'/api/projects/{p}/history'
    assert client.post(endpoint + '/clear', json={'run_ids': [finished['id'], foreign['id']]}).status_code == 404
    assert client.get(f'/api/projects/{p}').json()['cleared_run_ids'] == []
    response = client.post(endpoint + '/clear', json={'run_ids': [finished['id'], active['id']]})
    assert response.json()['cleared_run_ids'] == [finished['id']]
    after = client.get(f'/api/projects/{p}').json()
    assert after['runs'] == before['runs'] and after['assets'] == before['assets'] and after['cards'] == before['cards']
    assert client.get(f'/api/projects/{other}').json()['cleared_run_ids'] == []
    assert client.post(endpoint + '/restore', json={'run_ids': [finished['id']]}).json()['cleared_run_ids'] == []
    assert client.get(f'/api/projects/{p}').json()['cleared_run_ids'] == []


def test_prompt_inspiration_and_append(client, prompt_provider, monkeypatch):
    import base64

    buf = io.BytesIO()
    Image.new('RGB', (8, 8)).save(buf, 'JPEG')
    body = {'kind': 'personality', 'operation': 'add', 'prompt': '  Guard. ',
            'references': [{'field': 'description', 'text': 'Steel armour'}],
            'image': base64.b64encode(buf.getvalue()).decode()}
    monkeypatch.setenv('PROMPT_ALLOW_IMAGES', 'false')
    assert client.post('/api/prompt-suggestion', json=body).is_error
    monkeypatch.setenv('PROMPT_ALLOW_IMAGES', 'true')
    assert client.get('/api/frontend-config').json()['prompt_images']
    assert client.post('/api/prompt-suggestion', json=body | {'image': 'invalid'}).is_error
    assert client.post('/api/prompt-suggestion', json=body | {'operation': 'replace'}).is_error
    assert not prompt_provider
    response = client.post('/api/prompt-suggestion', json=body)
    assert response.json() == {'prompt': '  Guard. \nUn ciel bleu'}
    system, user = json.loads(prompt_provider[0].content)['messages']
    assert 'personality' in system['content'] and 'continuation' in system['content']
    text, image = user['content']
    assert json.loads(text['text']) == {'references': body['references'],
                                        'prompt': body['prompt'], 'instructions': ''}
    assert image['image_url']['url'] == 'data:image/jpeg;base64,' + body['image']
