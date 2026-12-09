from copy import deepcopy

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db import Base, Record, records
from app.linked_persistence import LinkedConflict, create, descendants, read, replace_state


@pytest.fixture
def database(tmp_path):
    engine = create_engine(f'sqlite:///{tmp_path}/studio.db')
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory.begin() as s:
        s.add_all([
            Record(id='root', kind='project', body={'name': 'Root', 'instructions': 'Root text'}),
            Record(id='card', kind='card', project_id='root', body={'title': 'Portrait', 'prompt': 'Red'}),
            Record(id='ref', kind='asset', project_id='root', body={'role': 'character', 'path': 'ref.png'}),
        ])
    yield factory
    engine.dispose()


def linked(factory, parent, name):
    with factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        return create(s, parent, name).id


def test_reload_multilevel_overrides_and_live_source_changes(database):
    child = linked(database, 'root', 'Child')
    grandchild = linked(database, child, 'Grandchild')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        state = deepcopy(s.get(Record, child).body['variant'])
        state['fields']['instructions'] = {'mode': 'override', 'value': ''}
        state['cards']['overrides']['card'] = {'prompt': {'mode': 'frozen', 'value': 'Red'}}
        replace_state(s, child, read(s, child).version, state)
    with database.begin() as s:
        card = s.get(Record, 'card')
        card.body = {**card.body, 'prompt': 'Blue', 'title': 'Changed'}
    with database() as s:
        view = read(s, grandchild)
        assert view.resolved.fields['instructions'] == ''
        assert view.resolved.cards['card']['prompt'] == 'Red'
        assert view.resolved.cards['card']['title'] == 'Changed'
        assert view.resolved.references['ref']['path'] == 'ref.png'
        assert set(descendants(s, 'root')) == {child, grandchild}


def test_stale_source_update_rejected_without_changing_saved_intent(database):
    child = linked(database, 'root', 'Child')
    with database() as s:
        version = read(s, child).version
        state = deepcopy(s.get(Record, child).body['variant'])
    with database.begin() as s:
        root = s.get(Record, 'root')
        root.body = {**root.body, 'instructions': 'Updated'}
    state['fields']['instructions'] = {'mode': 'override', 'value': 'Draft'}
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        with pytest.raises(LinkedConflict, match='changed'):
            replace_state(s, child, version, state)
    with database() as s:
        assert read(s, child).resolved.fields['instructions'] == 'Updated'
        assert s.get(Record, child).body['variant']['fields'] == {}


def test_failed_descendant_validation_rolls_back_even_when_caught(database):
    child = linked(database, 'root', 'Child')
    grandchild = linked(database, child, 'Grandchild')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        state = deepcopy(s.get(Record, grandchild).body['variant'])
        state['cards']['overrides']['card'] = {'prompt': {'mode': 'override', 'value': 'Mine'}}
        replace_state(s, grandchild, read(s, grandchild).version, state)
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        state = deepcopy(s.get(Record, child).body['variant'])
        state['cards']['hidden'] = ['card']
        with pytest.raises(LinkedConflict, match='missing item'):
            replace_state(s, child, read(s, child).version, state)
    with database() as s:
        assert s.get(Record, child).body['variant']['cards']['hidden'] == []
        assert read(s, grandchild).resolved.cards['card']['prompt'] == 'Mine'


def test_independent_family_is_a_root_and_unavailable_sources_fail(database):
    with database.begin() as s:
        s.add(Record(id='independent', kind='project', body={'name': 'Copy', 'instructions': 'Mine',
              'variant': {'mode': 'independent', 'parent_id': 'missing'}}))
    child = linked(database, 'independent', 'Child')
    with database() as s:
        assert read(s, child).resolved.fields['instructions'] == 'Mine'
    with database.begin() as s:
        source = s.get(Record, 'independent')
        source.body = {**source.body, 'trashed_at': 'now'}
    with database() as s, pytest.raises(LinkedConflict, match='unavailable'):
        read(s, child)


def test_reparent_and_cycle_fail(database):
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        state = deepcopy(s.get(Record, child).body['variant'])
        state['parent_id'] = child
        with pytest.raises(LinkedConflict, match='source'):
            replace_state(s, child, read(s, child).version, state)
    with database.begin() as s:
        row = s.get(Record, child)
        state = deepcopy(row.body['variant'])
        state['parent_id'] = child
        row.body = {**row.body, 'variant': state}
    with database() as s, pytest.raises(LinkedConflict, match='cycle'):
        read(s, child)


def test_field_freeze_reset_and_confirmed_clear_survive_reload(database):
    from app.linked_persistence import clear_overrides, update_field

    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        version = read(s, child).version
        version = update_field(s, child, version, 'instructions', 'override', '').version
        assert read(s, child).resolved.fields['instructions'] == ''
        version = update_field(s, child, version, 'instructions', 'freeze').version
        with pytest.raises(LinkedConflict, match='Confirm'):
            clear_overrides(s, child, version, confirmed=False)
    with database.begin() as s:
        root = s.get(Record, 'root')
        root.body = {**root.body, 'instructions': 'Changed'}
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        assert read(s, child).resolved.fields['instructions'] == ''
        version = read(s, child).version
        version = update_field(s, child, version, 'instructions', 'reset').version
        assert read(s, child).resolved.fields['instructions'] == 'Changed'
        version = update_field(s, child, version, 'instructions', 'override', '').version
        clear_overrides(s, child, version, confirmed=True)
    with database() as s:
        assert read(s, child).resolved.fields['instructions'] == 'Changed'
        assert s.get(Record, child).body['variant']['fields'] == {}


def test_invalid_card_override_and_wrong_field_type_leave_state_unchanged(database):
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        state = deepcopy(s.get(Record, child).body['variant'])
        state['cards']['overrides']['card'] = {'provider': {'mode': 'override', 'value': 'invalid'}}
        with pytest.raises(LinkedConflict):
            replace_state(s, child, read(s, child).version, state)
        state['cards']['overrides'] = {}
        state['fields']['instructions'] = {'mode': 'override', 'value': None}
        with pytest.raises(LinkedConflict):
            replace_state(s, child, read(s, child).version, state)
    with database() as s:
        assert s.get(Record, child).body['variant']['fields'] == {}
        assert read(s, child).resolved.cards['card']['prompt'] == 'Red'


def test_two_concurrent_edits_with_same_version_do_not_overwrite(database):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from app.linked_persistence import update_field

    child = linked(database, 'root', 'Child')
    with database() as s:
        version = read(s, child).version
    barrier = Barrier(2)

    def edit(value):
        barrier.wait()
        try:
            with database.begin() as s:
                s.connection().exec_driver_sql('BEGIN IMMEDIATE')
                update_field(s, child, version, 'instructions', 'override', value)
            return 'saved'
        except LinkedConflict:
            return 'conflict'

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(edit, ['first', 'second']))
    assert sorted(results) == ['conflict', 'saved']
    with database() as s:
        assert read(s, child).resolved.fields['instructions'] in ('first', 'second')


def test_local_cards_and_reference_masks_are_persisted(database):
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='local', kind='card', project_id=child,
                     body={'title': 'Pose', 'parent_id': 'card'}))
        s.flush()
        state = deepcopy(s.get(Record, child).body['variant'])
        state['references']['hidden'] = ['ref']
        replace_state(s, child, read(s, child).version, state)
    with database() as s:
        result = read(s, child).resolved
        assert result.cards['local']['parent_id'] == 'card'
        assert result.references == {}


def test_detach_materializes_and_remaps_descendants(database, tmp_path):
    from app.linked_lifecycle import detach

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    child = linked(database, 'root', 'Child')
    grandchild = linked(database, child, 'Grandchild')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        s.add(Record(id='pose', kind='card', project_id=grandchild,
                     body={'title': 'Pose', 'parent_id': 'card'}))
        s.flush()
        state = deepcopy(s.get(Record, grandchild).body['variant'])
        state['cards']['overrides']['card'] = {'prompt': {'mode': 'override', 'value': 'Blue'}}
        replace_state(s, grandchild, read(s, grandchild).version, state)
        version = read(s, child).version
    result = detach(child, version, session_factory=database, data_dir=tmp_path)
    card_id, ref_id = result['cards']['card'], result['references']['ref']
    assert card_id != 'card' and ref_id != 'ref'
    with database() as s:
        assert s.get(Record, child).body['variant']['mode'] == 'independent'
        assert read(s, child).resolved.cards[card_id]['prompt'] == 'Red'
        view = read(s, grandchild)
        assert view.resolved.cards[card_id]['prompt'] == 'Blue'
        assert view.resolved.cards['pose']['parent_id'] == card_id
        assert (assets / view.resolved.references[ref_id]['path']).read_bytes() == b'image'
        assert not descendants(s, 'root')
    with database.begin() as s:
        root_card = s.get(Record, 'card')
        root_card.body = {**root_card.body, 'prompt': 'Changed'}
    with database() as s:
        assert read(s, child).resolved.cards[card_id]['prompt'] == 'Red'


def test_detach_in_transaction_rolls_back_with_outer_operation(database, tmp_path):
    from app.linked_lifecycle import detach_in_transaction

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    child = linked(database, 'root', 'Child')
    with database() as s:
        version = read(s, child).version
    copied = []
    with pytest.raises(RuntimeError, match='later operation failed'):
        try:
            with database.begin() as s:
                s.connection().exec_driver_sql('BEGIN IMMEDIATE')
                detach_in_transaction(s, child, version, data_dir=tmp_path, copied=copied)
                assert copied and copied[0].is_file()
                raise RuntimeError('later operation failed')
        finally:
            for path in copied:
                path.unlink(missing_ok=True)
    with database() as s:
        assert s.get(Record, child).body['variant']['mode'] == 'linked'
        assert read(s, child).version == version
    assert sorted(p.name for p in assets.iterdir()) == ['ref.png']


def test_detach_missing_reference_rolls_back_and_cleans_files(database, tmp_path):
    from app.linked_lifecycle import detach

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    with database.begin() as s:
        s.add(Record(id='missing', kind='asset', project_id='root',
                     body={'role': 'style', 'path': 'missing.png'}))
    child = linked(database, 'root', 'Child')
    with database() as s:
        version = read(s, child).version
    with pytest.raises(LinkedConflict, match='preserve'):
        detach(child, version, session_factory=database, data_dir=tmp_path)
    assert sorted(p.name for p in assets.iterdir()) == ['ref.png']
    with database() as s:
        assert s.get(Record, child).body['variant']['mode'] == 'linked'
        assert read(s, child).version == version


def test_detach_rejects_stale_version_and_migrates_inherited_history(database, tmp_path):
    from app.linked_lifecycle import detach

    (tmp_path / 'assets').mkdir()
    child = linked(database, 'root', 'Child')
    with database() as s:
        version = read(s, child).version
    with pytest.raises(LinkedConflict, match='changed'):
        detach(child, 'stale', session_factory=database, data_dir=tmp_path)
    with database.begin() as s:
        s.add(Record(id='run', kind='run', project_id=child, body={'card_id': 'card'}))
    (tmp_path / 'assets' / 'ref.png').write_bytes(b'reference')
    result = detach(child, version, session_factory=database, data_dir=tmp_path)
    with database() as s:
        assert s.get(Record, 'run').body['card_id'] == result['cards']['card']


def test_hide_and_restore_inherited_item_keeps_overrides(database):
    from app.linked_persistence import set_item_hidden

    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        state = deepcopy(s.get(Record, child).body['variant'])
        state['cards']['overrides']['card'] = {'prompt': {'mode': 'override', 'value': ''}}
        version = replace_state(s, child, read(s, child).version, state).version
        version = set_item_hidden(s, child, version, 'cards', 'card', hidden=True).version
        assert 'card' not in read(s, child).resolved.cards
        set_item_hidden(s, child, version, 'cards', 'card', hidden=False)
    with database() as s:
        assert read(s, child).resolved.cards['card']['prompt'] == ''


def test_detach_preserves_hidden_override_in_archive(database, tmp_path):
    from app.linked_lifecycle import detach
    from app.linked_persistence import set_item_hidden

    (tmp_path / 'assets').mkdir()
    (tmp_path / 'assets' / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        state = deepcopy(s.get(Record, child).body['variant'])
        state['cards']['overrides']['card'] = {'prompt': {'mode': 'override', 'value': 'Mine'}}
        version = replace_state(s, child, read(s, child).version, state).version
        version = set_item_hidden(s, child, version, 'cards', 'card', hidden=True).version
    result = detach(child, version, session_factory=database, data_dir=tmp_path)
    with database() as s:
        archived = records(s, 'archived_card', child)
        assert len(archived) == 1 and archived[0].body['prompt'] == 'Mine'
        assert archived[0].body['archived_card_id'] == result['cards']['card']
        assert read(s, child).resolved.cards == {}


def test_restoring_inherited_reference_rejects_effective_limit_overflow(database):
    from app.linked_persistence import set_item_hidden

    with database.begin() as s:
        for index in range(2):
            s.add(Record(id=f'root-ref-{index}', kind='asset', project_id='root',
                         body={'role': 'character', 'path': f'root-{index}.png'}))
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        set_item_hidden(s, child, read(s, child).version, 'references', 'ref', hidden=True)
        s.add(Record(id='child-ref', kind='asset', project_id=child,
                     body={'role': 'character', 'path': 'child.png'}))
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        version = read(s, child).version
        with pytest.raises(LinkedConflict, match='reference limits'):
            set_item_hidden(s, child, version, 'references', 'ref', hidden=False)
    with database() as s:
        assert len(read(s, child).resolved.references) == 3
        assert s.get(Record, child).body['variant']['references']['hidden'] == ['ref']


def test_history_migration_moves_previews_and_keeps_snapshot(database):
    from app.linked_lifecycle import _migrate_card_history

    with database.begin() as s:
        s.add_all([
            Record(id='history', kind='run', project_id='root', body={'card_id': 'old', 'snapshot': {'card_id': 'old'}}),
            Record(id='card-preview-old', kind='card_preview', project_id='root', body={'card_id': 'old', 'asset_id': 'image'}),
            Record(id='cleared-preview-old', kind='cleared_preview', project_id='root', body={'card_id': 'old', 'output_ids': ['image']}),
        ])
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        _migrate_card_history(s, 'root', {'old': 'new'})
    with database() as s:
        assert s.get(Record, 'history').body == {'card_id': 'new', 'snapshot': {'card_id': 'old'}}
        assert s.get(Record, 'card-preview-new').body['asset_id'] == 'image'
        assert s.get(Record, 'cleared-preview-new').body['output_ids'] == ['image']
        assert s.get(Record, 'card-preview-old') is None


def test_history_collision_rolls_back_migration(database):
    from app.linked_lifecycle import _migrate_card_history

    with database.begin() as s:
        s.add_all([
            Record(id='history', kind='run', project_id='root', body={'card_id': 'old'}),
            Record(id='card-preview-old', kind='card_preview', project_id='root', body={'card_id': 'old'}),
            Record(id='card-preview-new', kind='card_preview', project_id='other', body={'card_id': 'new'}),
        ])
    with pytest.raises(LinkedConflict, match='collision'):
        with database.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            _migrate_card_history(s, 'root', {'old': 'new'})
    with database() as s:
        assert s.get(Record, 'history').body['card_id'] == 'old'
        assert s.get(Record, 'card-preview-old') is not None


def test_bulk_trash_preview_identifies_surviving_boundary_and_nested_descendants(database):
    from app.services.projects import preview_bulk_trash

    child = linked(database, 'root', 'Child')
    grandchild = linked(database, child, 'Grandchild')
    preview = preview_bulk_trash(database, ['root'])
    assert {item['id'] for item in preview['affected']} == {'root', child, grandchild}
    assert [item['id'] for item in preview['boundary']] == [child]
    assert preview['boundary'][0]['descendants'] == [grandchild]
    assert preview['boundary'][0]['reference_count'] == 1
    assert preview['blockers'] == []

    chain_preview = preview_bulk_trash(database, ['root', child])
    assert [item['id'] for item in chain_preview['boundary']] == [grandchild]
    assert chain_preview['requires_review'] is True
    entire_chain = preview_bulk_trash(database, ['root', child, grandchild])
    assert not entire_chain['boundary'] and entire_chain['requires_review'] is True


def test_bulk_trash_preview_reports_trashed_descendants_and_fingerprints_changes(database):
    from app.services.projects import preview_bulk_trash

    child = linked(database, 'root', 'Child')
    initial = preview_bulk_trash(database, ['root'])
    with database.begin() as s:
        row = s.get(Record, child)
        row.body = {**row.body, 'trashed_at': 'now'}
    preview = preview_bulk_trash(database, ['root'])
    assert preview['version'] != initial['version']
    assert preview['boundary'] == []
    assert preview['blockers'] == []
    assert next(item for item in preview['affected'] if item['id'] == child)['trashed'] is True
    with database.begin() as s:
        s.add(Record(id='folder', kind='character_folder',
                     body={'name': 'Folder', 'item_ids': ['root']}))
    assert preview_bulk_trash(database, ['root'])['version'] != preview['version']


def test_bulk_trash_preview_rejects_unavailable_and_duplicate_selection(database):
    from fastapi import HTTPException
    from app.services.projects import preview_bulk_trash

    for ids in ([], ['root', 'root'], ['missing']):
        with pytest.raises(HTTPException):
            preview_bulk_trash(database, ids)


def test_bulk_trash_apply_detaches_boundary_and_keeps_descendants(database, tmp_path):
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    child = linked(database, 'root', 'Child')
    grandchild = linked(database, child, 'Grandchild')
    with database.begin() as s:
        s.add(Record(id='folder', kind='character_folder',
                     body={'name': 'Folder', 'item_ids': ['root', child]}))
    preview = preview_bulk_trash(database, ['root'])
    body = BulkCharacterTrashApplyIn(project_ids=['root'], expected_version=preview['version'],
                                      detach_ids=[child], confirmed=True)
    assert apply_bulk_trash(database, tmp_path, body) == {'ok': True}
    with database() as s:
        assert s.get(Record, 'root').body.get('trashed_at')
        assert s.get(Record, child).body['variant']['mode'] == 'independent'
        assert s.get(Record, grandchild).body['variant']['parent_id'] == child
        assert read(s, grandchild).resolved.fields['instructions'] == 'Root text'
        assert s.get(Record, 'folder').body['item_ids'] == [child]


def test_bulk_trash_apply_rejects_stale_review_and_rolls_back_copy_failure(database, tmp_path):
    from fastapi import HTTPException
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    assets = tmp_path / 'assets'
    assets.mkdir()
    child = linked(database, 'root', 'Child')
    preview = preview_bulk_trash(database, ['root'])
    body = BulkCharacterTrashApplyIn(project_ids=['root'], expected_version=preview['version'],
                                      detach_ids=[child], confirmed=True)
    with database.begin() as s:
        root = s.get(Record, 'root')
        root.body = {**root.body, 'name': 'Renamed'}
    with pytest.raises(HTTPException, match='changed'):
        apply_bulk_trash(database, tmp_path, body)
    body.expected_version = preview_bulk_trash(database, ['root'])['version']
    with pytest.raises(HTTPException, match='blockers'):
        apply_bulk_trash(database, tmp_path, body)
    with database() as s:
        assert not s.get(Record, 'root').body.get('trashed_at')
        assert s.get(Record, child).body['variant']['mode'] == 'linked'
    assert list(assets.iterdir()) == []


def test_bulk_trash_apply_requires_review_of_every_boundary(database, tmp_path):
    from fastapi import HTTPException
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    (tmp_path / 'assets').mkdir()
    (tmp_path / 'assets' / 'ref.png').write_bytes(b'image')
    linked(database, 'root', 'Child')
    preview = preview_bulk_trash(database, ['root'])
    body = BulkCharacterTrashApplyIn(project_ids=['root'], expected_version=preview['version'],
                                      detach_ids=[], confirmed=True)
    with pytest.raises(HTTPException, match='every surviving'):
        apply_bulk_trash(database, tmp_path, body)
    with database() as s:
        assert not s.get(Record, 'root').body.get('trashed_at')


def test_bulk_trash_review_token_is_bound_to_selection(database, tmp_path):
    from fastapi import HTTPException
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    with database.begin() as s:
        s.add(Record(id='other', kind='project', body={'name': 'Other', 'instructions': ''}))
    preview = preview_bulk_trash(database, ['root'])
    body = BulkCharacterTrashApplyIn(project_ids=['other'], expected_version=preview['version'],
                                      detach_ids=[], confirmed=True)
    with pytest.raises(HTTPException, match='changed'):
        apply_bulk_trash(database, tmp_path, body)
    with database() as s:
        assert not s.get(Record, 'other').body.get('trashed_at')


def test_bulk_trash_preserves_trashed_descendant_relationships(database, tmp_path):
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    child = linked(database, 'root', 'Child')
    grandchild = linked(database, child, 'Grandchild')
    with database.begin() as s:
        row = s.get(Record, grandchild)
        row.body = {**row.body, 'trashed_at': 'yesterday'}
    preview = preview_bulk_trash(database, ['root'])
    assert not preview['blockers']
    body = BulkCharacterTrashApplyIn(project_ids=['root'], expected_version=preview['version'],
                                      detach_ids=[child], confirmed=True)
    apply_bulk_trash(database, tmp_path, body)
    with database() as s:
        assert s.get(Record, child).body['variant']['mode'] == 'independent'
        grand = s.get(Record, grandchild)
        assert grand.body['trashed_at'] == 'yesterday'
        assert grand.body['variant']['parent_id'] == child
        grand.body = {k: v for k, v in grand.body.items() if k != 'trashed_at'}
        s.flush()
        assert read(s, grandchild).resolved.fields['instructions'] == 'Root text'


def test_bulk_trash_retains_trashed_direct_child_source_link(database, tmp_path):
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        row = s.get(Record, child)
        row.body = {**row.body, 'trashed_at': 'yesterday'}
    preview = preview_bulk_trash(database, ['root'])
    body = BulkCharacterTrashApplyIn(project_ids=['root'], expected_version=preview['version'],
                                      detach_ids=[], confirmed=True)
    apply_bulk_trash(database, tmp_path, body)
    with database() as s:
        assert s.get(Record, child).body['variant']['parent_id'] == 'root'
        assert s.get(Record, child).body['trashed_at'] == 'yesterday'


def test_bulk_trash_nested_boundaries_keep_each_surviving_branch(database, tmp_path):
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    first = linked(database, 'root', 'First boundary')
    selected = linked(database, first, 'Selected descendant')
    second = linked(database, selected, 'Second boundary')
    leaf = linked(database, second, 'Leaf')
    preview = preview_bulk_trash(database, ['root', selected])
    assert {item['id'] for item in preview['boundary']} == {first, second}
    body = BulkCharacterTrashApplyIn(project_ids=['root', selected], expected_version=preview['version'],
                                      detach_ids=[first, second], confirmed=True)
    apply_bulk_trash(database, tmp_path, body)
    with database() as s:
        assert s.get(Record, 'root').body.get('trashed_at')
        assert s.get(Record, selected).body.get('trashed_at')
        assert s.get(Record, first).body['variant']['mode'] == 'independent'
        assert s.get(Record, second).body['variant']['mode'] == 'independent'
        assert s.get(Record, leaf).body['variant']['parent_id'] == second
        assert read(s, leaf).resolved.fields['instructions'] == 'Root text'


def test_bulk_trash_cleans_all_files_if_later_boundary_copy_fails(database, tmp_path, monkeypatch):
    from fastapi import HTTPException
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash
    from app import linked_lifecycle

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    first = linked(database, 'root', 'First')
    second = linked(database, 'root', 'Second')
    preview = preview_bulk_trash(database, ['root'])
    body = BulkCharacterTrashApplyIn(project_ids=['root'], expected_version=preview['version'],
                                      detach_ids=[first, second], confirmed=True)
    original_copy = linked_lifecycle.shutil.copyfileobj
    calls = 0

    def fail_second(source, target):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise OSError('copy failed')
        original_copy(source, target)

    monkeypatch.setattr(linked_lifecycle.shutil, 'copyfileobj', fail_second)
    with pytest.raises(HTTPException, match='preserve'):
        apply_bulk_trash(database, tmp_path, body)
    with database() as s:
        assert not s.get(Record, 'root').body.get('trashed_at')
        assert s.get(Record, first).body['variant']['mode'] == 'linked'
        assert s.get(Record, second).body['variant']['mode'] == 'linked'
    assert sorted(path.name for path in assets.iterdir()) == ['ref.png']


def test_bulk_trash_concurrent_reviews_allow_only_one_apply(database, tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from fastapi import HTTPException
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    child = linked(database, 'root', 'Child')
    preview = preview_bulk_trash(database, ['root'])
    body = BulkCharacterTrashApplyIn(project_ids=['root'], expected_version=preview['version'],
                                      detach_ids=[child], confirmed=True)
    barrier = Barrier(2)

    def apply():
        barrier.wait()
        try:
            apply_bulk_trash(database, tmp_path, body)
            return 'applied'
        except HTTPException as exc:
            assert exc.status_code == 409
            return 'conflict'

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(lambda _: apply(), range(2))) == ['applied', 'conflict']
    with database() as s:
        assert s.get(Record, 'root').body.get('trashed_at')
        assert s.get(Record, child).body['variant']['mode'] == 'independent'
    assert len(list(assets.glob('project-copy-*'))) == 1
