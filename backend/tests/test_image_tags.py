import os
import tempfile
os.environ.setdefault('DATA_DIR', tempfile.mkdtemp(prefix='forge-image-tags-'))
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app import main, service, worker
from app.db import Base, Record

@pytest.fixture
def studio(tmp_path, monkeypatch):
    (tmp_path / 'assets').mkdir()
    engine = create_engine(f'sqlite:///{tmp_path}/studio.db', connect_args={'check_same_thread': False})
    Base.metadata.create_all(engine)
    session = sessionmaker(engine, expire_on_commit=False)
    for module in (main, service, worker): monkeypatch.setattr(module, 'Session', session)
    monkeypatch.setattr(main, 'DATA', tmp_path)
    with session.begin() as s:
        s.add_all([Record(id='p', kind='project', body={'name':'First'}), Record(id='q', kind='project', body={'name':'Second','trashed_at':'2026-01-01'}), Record(id='a', kind='asset', project_id='p', body={'role':'output','name':'Image','path':'a.png'}), Record(id='b', kind='asset', project_id='q', body={'role':'output','name':'Other','path':'a.png'})])
    Image.new('RGB',(16,16)).save(tmp_path/'assets'/'a.png')
    with TestClient(main.app, raise_server_exceptions=False) as client: yield client,session
    engine.dispose()

def test_catalog_batch_merge_delete_and_trashed_search(studio):
    client, session = studio
    tag=client.post('/api/image-tags',json={'name':'  Portrait  '}).json()
    assert tag['name']=='portrait'
    assert client.post('/api/image-tags',json={'name':'PORTRAIT'}).status_code==409
    assert client.post('/api/image-tags/batch',json={'asset_ids':['a','missing'],'tag_id':tag['id'],'action':'add'}).status_code==404
    with session() as s: assert 'image_tag_ids' not in s.get(Record,'a').body
    assert client.post('/api/image-tags/batch',json={'asset_ids':['a','b'],'tag_id':tag['id'],'action':'add'}).status_code==200
    assert [a['id'] for a in client.get('/api/image-tags/assets').json()]==['a']
    assert len(client.get('/api/image-tags/assets?include_trashed=true').json())==2
    assert client.get('/api/image-tags/assets/b/file').status_code==200
    second=client.post('/api/image-tags',json={'name':'favorite'}).json()
    assert client.patch('/api/image-tags/'+tag['id'],json={'name':'favorite'}).status_code==409
    assert client.patch('/api/image-tags/'+tag['id'],json={'name':'favorite','merge':True}).status_code==200
    with session() as s: assert s.get(Record,'a').body['image_tag_ids']==[second['id']]
    assert client.delete('/api/image-tags/'+second['id']).status_code==200
    with session() as s: assert s.get(Record,'a').body['image_tag_ids']==[]

def test_finished_asset_copies_tags_independently(studio):
    client, session=studio
    tag=client.post('/api/image-tags',json={'name':'favorite'}).json()['id']
    client.post('/api/image-tags/batch',json={'asset_ids':['a'],'tag_id':tag,'action':'add'})
    response=client.post('/api/assets/a/finish',json={'size':256})
    assert response.status_code==201, response.text
    finished=response.json()['id']
    assert response.json()['image_tag_ids']==[tag]
    client.post('/api/image-tags/batch',json={'asset_ids':['a'],'tag_id':tag,'action':'remove'})
    with session() as s: assert s.get(Record,finished).body['image_tag_ids']==[tag]

def test_unicode_equivalent_tags_conflict_and_merge(studio):
    client, session = studio
    first = client.post('/api/image-tags', json={'name': 'Straße'}).json()
    assert client.post('/api/image-tags', json={'name': 'STRASSE'}).status_code == 409
    other = client.post('/api/image-tags', json={'name': 'other'}).json()
    client.post('/api/image-tags/batch', json={'asset_ids': ['a'], 'tag_id': other['id'], 'action': 'add'})
    assert client.patch('/api/image-tags/' + other['id'], json={'name': 'STRASSE'}).status_code == 409
    assert client.patch('/api/image-tags/' + other['id'], json={'name': 'STRASSE', 'merge': True}).status_code == 200
    with session() as s:
        assert s.get(Record, 'a').body['image_tag_ids'] == [first['id']]


def test_batch_tag_updates_only_changed_projects_including_trash(studio):
    client, session = studio
    tag = client.post('/api/image-tags', json={'name': 'test'}).json()['id']
    request = {'asset_ids': ['a', 'b'], 'tag_id': tag, 'action': 'add'}
    assert client.post('/api/image-tags/batch', json=request).status_code == 200
    with session() as s:
        first = {id: s.get(Record, id).body['last_edited_at'] for id in ('p', 'q')}
    assert client.post('/api/image-tags/batch', json=request).status_code == 200
    with session() as s:
        assert {id: s.get(Record, id).body['last_edited_at'] for id in ('p', 'q')} == first

def test_merge_and_delete_clean_archived_assets_before_finishing(studio):
    client, session = studio
    old = client.post('/api/image-tags', json={'name': 'old'}).json()['id']
    target = client.post('/api/image-tags', json={'name': 'target'}).json()['id']
    with session.begin() as s:
        asset = s.get(Record, 'a')
        asset.body = {**asset.body, 'role': 'archived', 'image_tag_ids': [old, target]}
    assert client.patch('/api/image-tags/' + old, json={'name': 'target', 'merge': True}).status_code == 200
    with session() as s: assert s.get(Record, 'a').body['image_tag_ids'] == [target]
    assert client.post('/api/assets/a/finish', json={'size': 256}).json()['image_tag_ids'] == [target]
    assert client.delete('/api/image-tags/' + target).status_code == 200
    with session() as s: assert s.get(Record, 'a').body['image_tag_ids'] == []
    assert client.post('/api/assets/a/finish', json={'size': 256}).json()['image_tag_ids'] == []
