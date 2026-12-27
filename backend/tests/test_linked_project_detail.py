from test_project_lifecycle import new_project, studio as studio
from sqlalchemy import event
from app.db import Record
from app.linked_persistence import create, empty_state


def test_linked_controls_share_project_detail_snapshot(request):
    client, session, _ = request.getfixturevalue('studio')
    root = new_project(client)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add_all([
            Record(id='card', kind='card', project_id=root, body={'title': 'Original'}),
            Record(id='image', kind='asset', project_id=root,
                   body={'name': 'Reused', 'path': 'output.png', 'role': 'output'}),
            Record(id='link', kind='reference_link', project_id=root,
                   body={'asset_id': 'image', 'role': 'character'}),
            Record(id='ref', kind='asset', project_id=root,
                   body={'name': 'Uploaded', 'path': 'ref.png', 'role': 'style'}),
        ])
        parent = create(s, root, 'Parent')
        state = empty_state(root)
        state['cards']['overrides']['card'] = {'title': {'mode': 'override', 'value': 'Portrait'}}
        parent.body = {**parent.body, 'variant': state}
        child = create(s, parent.id, 'Child')
        state = empty_state(parent.id)
        state['cards']['hidden'] = ['card']
        state['references']['hidden'] = ['link', 'ref']
        child.body = {**child.body, 'variant': state}
        leaf = create(s, child.id, 'Leaf')
        leaf.body = {**leaf.body, 'trashed_at': '2026-01-01T00:00:00Z'}

    detail = client.get(f'/api/projects/{child.id}').json()
    assert detail['linked_hidden'] == {
        'cards': [{'id': 'card', 'name': 'Portrait'}],
        'references': [{'id': 'link', 'name': 'Reused'}, {'id': 'ref', 'name': 'Uploaded'}],
    }
    assert not detail['cards'] and not detail['assets'] and not detail['reference_links']
    assert detail['linked_dependents'] == [
        {'id': leaf.id, 'name': 'Leaf', 'marker': leaf.body['marker'], 'trashed': True},
    ]
    root_detail = client.get(f'/api/projects/{root}').json()
    assert root_detail['linked_children'] == 1
    assert [item['id'] for item in root_detail['linked_dependents']] == [parent.id, child.id, leaf.id]


def test_project_detail_queries_do_not_scale_with_inherited_cards(request):
    client, session, _ = request.getfixturevalue('studio')
    root = new_project(client)
    with session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(kind='card', project_id=root, body={'title': 'Portrait'}))
        child = create(s, root, 'Child')

    def read_detail():
        queries = []
        engine = session.kw['bind']
        def capture(conn, cursor, statement, parameters, context, executemany):
            if statement.startswith('SELECT'):
                queries.append(statement)
        event.listen(engine, 'before_cursor_execute', capture)
        try:
            detail = client.get(f'/api/projects/{child.id}').json()
        finally:
            event.remove(engine, 'before_cursor_execute', capture)
        return detail['cards'], len(queries)

    first, initial_queries = read_detail()
    with session.begin() as s:
        s.add_all(Record(kind='card', project_id=root, body={'title': f'Pose {i}'}) for i in range(12))
    cards, queries = read_detail()
    assert len(cards) == 13 and cards[0] == first[0]
    assert queries == initial_queries
