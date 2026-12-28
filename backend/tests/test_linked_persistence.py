from pathlib import Path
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


def test_reviews_skip_unrelated_heavy_records_and_keep_versions(database, tmp_path):
    from sqlalchemy import event
    from app.services.linked_recovery import preview_recovery, preview_source_chain
    from app.services.projects import preview_bulk_trash

    (tmp_path / 'assets').mkdir()
    (tmp_path / 'assets' / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    sibling = linked(database, 'root', 'Sibling')
    with database.begin() as s:
        project = s.get(Record, sibling)
        project.body = {**project.body, 'trashed_at': 'now'}

    def versions():
        recovery = preview_recovery(database, tmp_path, sibling)
        assert recovery['version'] == preview_source_chain(database, tmp_path, sibling)['version']
        return recovery['version'], preview_bulk_trash(database, [child])['version']

    initial = versions()
    with database.begin() as s:
        s.add(Record(id='other', kind='project', body={'name': 'Other'}))
        for key, kind, owner in [('history', 'run', 'root'), ('unrelated', 'run', 'other'),
                                 ('recovery-other', 'recovery_snapshot', 'other')]:
            s.add(Record(id=key, kind=kind, project_id=owner, body={'payload': 'x' * 100_000}))
    loaded = set()

    @event.listens_for(database, 'loaded_as_persistent')
    def track_loaded(session, row):
        loaded.add(row.id)

    assert versions() == initial
    assert loaded.isdisjoint({'history', 'unrelated', 'recovery-other'})


def test_bulk_review_tracks_new_descendants_and_shared_inputs(database):
    from app.services.projects import preview_bulk_trash

    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        project = s.get(Record, child)
        project.body = {**project.body, 'variant': {**project.body['variant'], 'instruction_patches': ['patch']}}
        s.add_all([
            Record(id='patch', kind='instruction_patch', body={'instructions': 'Text'}),
            Record(id='source-output', kind='asset', project_id='root',
                   body={'role': 'output', 'path': 'output.png', 'image_tag_ids': ['tag']}),
            Record(id='tag', kind='image_tag', body={'name': 'Red'}),
            Record(id='link', kind='reference_link', project_id=child,
                   body={'asset_id': 'source-output', 'role': 'character'}),
            Record(id='frame', kind='asset', project_id='other', body={'role': 'frame'}),
            Record(id='finished', kind='asset', project_id=child,
                   body={'role': 'finished', 'finish': {'frame_id': 'frame'}}),
        ])

    def version():
        return preview_bulk_trash(database, [child])['version']

    initial = version()
    leaf = linked(database, child, 'New branch')
    previous = version()
    assert previous != initial
    for key in ('card', 'patch', 'source-output', 'tag', 'frame', leaf):
        with database.begin() as s:
            row = s.get(Record, key)
            row.body = {**row.body, 'name': 'Renamed'}
        updated = version()
        assert updated != previous, key
        previous = updated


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


def test_recovery_capture_copies_resolved_state_outputs_and_historical_inputs(database, tmp_path):
    import hashlib
    from app.recovery_snapshot import capture, discard_created

    assets = tmp_path / 'assets'
    assets.mkdir()
    for name in ('ref.png', 'output.png', 'historical.png', 'preview.png', 'frame.png', 'layout.png'):
        (assets / name).write_bytes(name.encode())
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.add_all([
            Record(id='tag', kind='image_tag', body={'name': 'portrait'}),
            Record(id='frame', kind='asset', project_id='root',
                   body={'role': 'frame', 'path': 'frame.png'}),
            Record(id='layout', kind='asset', project_id='root',
                   body={'role': 'composition', 'path': 'layout.png'}),
            Record(id='output', kind='asset', project_id=child,
                   body={'role': 'output', 'path': 'output.png', 'image_tag_ids': ['tag']}),
            Record(id='finished', kind='asset', project_id=child,
                   body={'role': 'finished', 'path': 'output.png', 'source_id': 'output',
                         'finish': {'frame_id': 'frame'}}),
            Record(id='run', kind='run', project_id=child,
                   body={'status': 'completed', 'preview': 'preview.png',
                         'snapshot': {'references': [{'path': 'historical.png'}]}}),
            Record(id='folder', kind='character_folder',
                   body={'name': 'Family', 'item_ids': [child]}),
        ])
    created = []
    try:
        with database.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            result = capture(s, child, data_dir=tmp_path, created=created)
        assert result['resolved']['fields']['instructions'] == 'Root text'
        assert result['character_folder_ids'] == ['folder']
        assert result['tags'][0]['body']['name'] == 'portrait'
        assert result['records']['run'][0]['id'] == 'run'
        assert result['resolved']['references']['layout']['role'] == 'composition'
        assert 'layout' in {ref['id'] for ref in result['chain_records']['root']['references']}
        assert set(result['files']) == {'ref.png', 'output.png', 'historical.png', 'preview.png', 'frame.png', 'layout.png'}
        for original, info in result['files'].items():
            copy = created[0] / info['name']
            assert copy.read_bytes() == original.encode()
            assert info['sha256'] == hashlib.sha256(original.encode()).hexdigest()
        (assets / 'ref.png').write_bytes(b'changed')
        assert (created[0] / result['files']['ref.png']['name']).read_bytes() == b'ref.png'
    finally:
        discard_created(created)
    assert not created[0].exists()


def test_recovery_capture_rejects_missing_files_and_active_runs(database, tmp_path):
    from app.recovery_snapshot import RecoverySnapshotError, capture

    (tmp_path / 'assets').mkdir()
    child = linked(database, 'root', 'Child')
    with database() as s:
        with pytest.raises(RecoverySnapshotError, match='missing'):
            capture(s, child, data_dir=tmp_path, created=[])
    (tmp_path / 'assets' / 'ref.png').write_bytes(b'image')
    with database.begin() as s:
        s.add(Record(id='active', kind='run', project_id=child, body={'status': 'running'}))
    with database() as s:
        with pytest.raises(RecoverySnapshotError, match='active runs'):
            capture(s, child, data_dir=tmp_path, created=[])


def test_recovery_capture_rejects_paths_outside_assets(database, tmp_path):
    from app.recovery_snapshot import RecoverySnapshotError, capture

    (tmp_path / 'assets').mkdir()
    (tmp_path / 'outside.png').write_bytes(b'private')
    with database.begin() as s:
        ref = s.get(Record, 'ref')
        ref.body = {**ref.body, 'path': '../outside.png'}
    child = linked(database, 'root', 'Child')
    with database() as s:
        with pytest.raises(RecoverySnapshotError, match='missing or unavailable'):
            capture(s, child, data_dir=tmp_path, created=[])


def test_recovery_snapshot_replacement_and_orphan_cleanup(database, tmp_path):
    from app.recovery_snapshot import cleanup_orphans, discard_created, store, verify

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'old')
    child = linked(database, 'root', 'Child')
    first_created = []
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        first = store(s, child, data_dir=tmp_path, created=first_created)
    assert verify(first, data_dir=tmp_path)
    (assets / 'ref.png').write_bytes(b'new')
    second_created = []
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        second = store(s, child, data_dir=tmp_path, created=second_created)
    assert first_created[0].exists() and second_created[0].exists()
    cleanup_orphans(session_factory=database, data_dir=tmp_path)
    assert not first_created[0].exists()
    assert second_created[0].exists()
    assert verify(second, data_dir=tmp_path)
    discard_created(second_created)


def test_failed_recovery_snapshot_preserves_previous_manifest_and_cleans_copy(database, tmp_path, monkeypatch):
    from app.recovery_snapshot import RecoverySnapshotError, discard_created, store

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    child = linked(database, 'root', 'Child')
    first_created = []
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        first = store(s, child, data_dir=tmp_path, created=first_created)
    original_open = Path.open
    created = []

    def fail_copy(path, *args, **kwargs):
        if path.parent.parent.name == 'recovery' and args and args[0] == 'xb':
            raise OSError('disk full')
        return original_open(path, *args, **kwargs)

    monkeypatch.setattr(Path, 'open', fail_copy)
    with pytest.raises(RecoverySnapshotError, match='copy'):
        try:
            with database.begin() as s:
                s.connection().exec_driver_sql('BEGIN IMMEDIATE')
                store(s, child, data_dir=tmp_path, created=created)
        finally:
            discard_created(created)
    with database() as s:
        assert s.get(Record, 'recovery-' + child).body['snapshot_id'] == first['snapshot_id']
    assert first_created[0].exists()
    assert created and not created[0].exists()


def test_recovery_verify_rejects_modified_and_unsafe_files(database, tmp_path):
    from app.recovery_snapshot import RecoverySnapshotError, _manifest_digest, store, verify

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    child = linked(database, 'root', 'Child')
    created = []
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        manifest = store(s, child, data_dir=tmp_path, created=created)
    entry = manifest['files']['ref.png']
    (created[0] / entry['name']).write_bytes(b'tampered')
    with pytest.raises(RecoverySnapshotError, match='damaged'):
        verify(manifest, data_dir=tmp_path)
    unsafe = deepcopy(manifest)
    unsafe['files']['ref.png']['name'] = '../outside'
    unsafe['manifest_sha256'] = _manifest_digest(unsafe)
    with pytest.raises(RecoverySnapshotError, match='invalid'):
        verify(unsafe, data_dir=tmp_path)


def test_recovery_capture_rejects_symlinked_storage_root(database, tmp_path):
    from app.recovery_snapshot import RecoverySnapshotError, capture

    (tmp_path / 'assets').mkdir()
    (tmp_path / 'assets' / 'ref.png').write_bytes(b'image')
    outside = tmp_path / 'elsewhere'
    outside.mkdir()
    (tmp_path / 'recovery').symlink_to(outside, target_is_directory=True)
    child = linked(database, 'root', 'Child')
    with database() as s:
        with pytest.raises(RecoverySnapshotError, match='storage directory'):
            capture(s, child, data_dir=tmp_path, created=[])
    assert list(outside.iterdir()) == []


def test_recovery_verify_rejects_untrusted_original_paths(database, tmp_path):
    from app.recovery_snapshot import RecoverySnapshotError, _manifest_digest, store, verify

    (tmp_path / 'assets').mkdir()
    (tmp_path / 'assets' / 'ref.png').write_bytes(b'image')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        manifest = store(s, child, data_dir=tmp_path, created=[])
    info = manifest['files'].pop('ref.png')
    manifest['files']['../outside.png'] = info
    manifest['manifest_sha256'] = _manifest_digest(manifest)
    with pytest.raises(RecoverySnapshotError, match='invalid'):
        verify(manifest, data_dir=tmp_path)


def test_recovery_verify_detects_manifest_damage(database, tmp_path):
    from app.recovery_snapshot import RecoverySnapshotError, store, verify

    (tmp_path / 'assets').mkdir()
    (tmp_path / 'assets' / 'ref.png').write_bytes(b'image')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        manifest = store(s, child, data_dir=tmp_path, created=[])
    manifest['resolved']['fields']['instructions'] = 'corrupt'
    with pytest.raises(RecoverySnapshotError, match='manifest is damaged'):
        verify(manifest, data_dir=tmp_path)


def test_recovery_cleanup_stops_on_invalid_manifest_identity(database, tmp_path):
    from app.recovery_snapshot import RecoverySnapshotError, cleanup_orphans

    root = tmp_path / 'recovery'
    root.mkdir()
    existing = root / ('a' * 32)
    existing.mkdir()
    with database.begin() as s:
        s.add(Record(id='bad-snapshot', kind='recovery_snapshot', project_id='root',
                     body={'snapshot_id': '../invalid'}))
    with pytest.raises(RecoverySnapshotError, match='cleanup was stopped'):
        cleanup_orphans(session_factory=database, data_dir=tmp_path)
    assert existing.is_dir()



def test_recovery_restores_missing_files_and_keeps_identical_existing_files(database, tmp_path):
    from app.recovery_snapshot import capture, restore_files

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    (assets / 'output.png').write_bytes(b'output')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.add(Record(id='recovery-output', kind='asset', project_id=child,
                     body={'role': 'output', 'path': 'output.png'}))
    with database() as s:
        manifest = capture(s, child, data_dir=tmp_path, created=[])
    (assets / 'ref.png').unlink()
    created = []
    restore_files(manifest, data_dir=tmp_path, created=created)
    assert (assets / 'ref.png').read_bytes() == b'reference'
    assert (assets / 'output.png').read_bytes() == b'output'
    assert created == [assets / 'ref.png']


def test_recovery_file_conflict_stops_before_restoring_any_files(database, tmp_path):
    from app.recovery_snapshot import RecoverySnapshotError, capture, restore_files

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    (assets / 'output.png').write_bytes(b'output')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.add(Record(id='recovery-output', kind='asset', project_id=child,
                     body={'role': 'output', 'path': 'output.png'}))
    with database() as s:
        manifest = capture(s, child, data_dir=tmp_path, created=[])
    (assets / 'ref.png').unlink()
    (assets / 'output.png').write_bytes(b'newer work')
    created = []
    with pytest.raises(RecoverySnapshotError, match='conflicts'):
        restore_files(manifest, data_dir=tmp_path, created=created)
    assert not (assets / 'ref.png').exists()
    assert (assets / 'output.png').read_bytes() == b'newer work'
    assert created == []



def test_recovery_cleanup_preserves_unowned_directories(database, tmp_path):
    from app.recovery_snapshot import cleanup_orphans

    root = tmp_path / 'recovery'
    root.mkdir()
    unowned = root / ('a' * 32)
    unowned.mkdir()
    (unowned / 'personal-file').write_text('keep')
    cleanup_orphans(session_factory=database, data_dir=tmp_path)
    assert (unowned / 'personal-file').read_text() == 'keep'



def test_recovery_restores_only_requested_historical_files(database, tmp_path):
    from app.recovery_snapshot import capture, restore_files

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    (assets / 'output.png').write_bytes(b'output')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.add(Record(id='recovery-output', kind='asset', project_id=child,
                     body={'role': 'output', 'path': 'output.png'}))
    with database() as s:
        manifest = capture(s, child, data_dir=tmp_path, created=[])
    (assets / 'output.png').unlink()
    (assets / 'ref.png').write_bytes(b'newer reference')
    restore_files(manifest, data_dir=tmp_path, created=[], originals=['output.png'])
    assert (assets / 'output.png').read_bytes() == b'output'
    assert (assets / 'ref.png').read_bytes() == b'newer reference'



def test_bulk_trash_stages_snapshot_before_moving_linked_family(database, tmp_path):
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    preview = preview_bulk_trash(database, ['root', child], data_dir=tmp_path)
    body = BulkCharacterTrashApplyIn(project_ids=['root', child], expected_version=preview['version'],
                                      detach_ids=[], confirmed=True)
    assert apply_bulk_trash(database, tmp_path, body) == {'ok': True}
    with database() as s:
        snapshot = s.get(Record, 'recovery-' + child)
        assert snapshot.body['resolved']['fields']['instructions'] == 'Root text'
        assert snapshot.body['project']['body']['variant']['parent_id'] == 'root'
        assert s.get(Record, child).body.get('trashed_at')
        assert s.get(Record, 'root').body.get('trashed_at')


def test_bulk_snapshot_failures_require_exact_review_and_keep_old_snapshot(database, tmp_path):
    from fastapi import HTTPException
    from app.domain import BulkCharacterTrashApplyIn
    from app.recovery_snapshot import store
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        old = store(s, child, data_dir=tmp_path, created=[])
    (assets / 'ref.png').unlink()
    preview = preview_bulk_trash(database, [child], data_dir=tmp_path)
    body = BulkCharacterTrashApplyIn(project_ids=[child], expected_version=preview['version'],
                                      detach_ids=[], confirmed=True)
    with pytest.raises(HTTPException) as warning:
        apply_bulk_trash(database, tmp_path, body)
    detail = warning.value.detail
    assert detail['code'] == 'recovery_snapshot_failed'
    assert detail['failures'][0]['id'] == child
    assert detail['failures'][0]['fallback_captured_at'] == old['captured_at']
    with database() as s:
        assert not s.get(Record, child).body.get('trashed_at')
        assert s.get(Record, 'recovery-' + child).body['snapshot_id'] == old['snapshot_id']
    body.snapshot_failure_token = 'unreviewed'
    with pytest.raises(HTTPException):
        apply_bulk_trash(database, tmp_path, body)
    body.snapshot_failure_token = detail['token']
    assert apply_bulk_trash(database, tmp_path, body) == {'ok': True}
    with database() as s:
        assert s.get(Record, child).body.get('trashed_at')
        assert s.get(Record, 'recovery-' + child).body['snapshot_id'] == old['snapshot_id']


def test_single_trash_cannot_bypass_snapshot_failure(database, tmp_path):
    from fastapi import HTTPException
    from app.services.projects import trash_project

    (tmp_path / 'assets').mkdir()
    child = linked(database, 'root', 'Child')
    with pytest.raises(HTTPException):
        trash_project(database, tmp_path, None, lambda s, project_id: None, child)
    with database() as s:
        assert not s.get(Record, child).body.get('trashed_at')



def test_bulk_trash_rolls_back_snapshots_when_detachment_fails(database, tmp_path, monkeypatch):
    from fastapi import HTTPException
    from app.domain import BulkCharacterTrashApplyIn
    from app.linked_persistence import LinkedConflict
    from app.services import projects

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    boundary = linked(database, child, 'Survivor')
    review = projects.preview_bulk_trash(database, [child], data_dir=tmp_path)
    body = BulkCharacterTrashApplyIn(project_ids=[child], expected_version=review['version'],
                                      detach_ids=[boundary], confirmed=True)

    def fail_detach(*args, **kwargs):
        raise LinkedConflict('Cannot preserve descendant.')

    monkeypatch.setattr(projects.linked_lifecycle, 'detach_in_transaction', fail_detach)
    with pytest.raises(HTTPException):
        projects.apply_bulk_trash(database, tmp_path, body)
    with database() as s:
        assert not s.get(Record, child).body.get('trashed_at')
        assert s.get(Record, 'recovery-' + child) is None
    assert not list((tmp_path / 'recovery').iterdir())


def test_cleanup_failure_does_not_remove_committed_snapshot(database, tmp_path, monkeypatch):
    from app.domain import BulkCharacterTrashApplyIn
    from app import recovery_snapshot
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    review = preview_bulk_trash(database, [child], data_dir=tmp_path)
    body = BulkCharacterTrashApplyIn(project_ids=[child], expected_version=review['version'],
                                      detach_ids=[], confirmed=True)

    def fail_cleanup(**kwargs):
        raise OSError('storage unavailable')

    monkeypatch.setattr(recovery_snapshot, 'cleanup_orphans', fail_cleanup)
    assert apply_bulk_trash(database, tmp_path, body) == {'ok': True}
    with database() as s:
        snapshot = s.get(Record, 'recovery-' + child).body
        assert s.get(Record, child).body.get('trashed_at')
    assert recovery_snapshot.verify(snapshot, data_dir=tmp_path)



def test_restore_source_chain_is_reviewed_and_restores_selected_folders(database, tmp_path):
    from app.domain import BulkCharacterTrashApplyIn, RestoreSourceChainIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash
    from app.services.linked_recovery import preview_source_chain, restore_source_chain

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    leaf = linked(database, child, 'Leaf')
    with database.begin() as s:
        s.add(Record(id='folder', kind='character_folder',
                     body={'name': 'Family', 'item_ids': [leaf]}))
    trash = preview_bulk_trash(database, ['root', child, leaf], data_dir=tmp_path)
    apply_bulk_trash(database, tmp_path, BulkCharacterTrashApplyIn(
        project_ids=['root', child, leaf], expected_version=trash['version'], detach_ids=[], confirmed=True))
    review = preview_source_chain(database, tmp_path, leaf)
    assert [item['id'] for item in review['source_chain']] == [leaf, child, 'root']
    body = RestoreSourceChainIn(expected_version=review['version'], folder_ids=['folder'], confirmed=True)
    restore_source_chain(database, tmp_path, leaf, body)
    with database() as s:
        assert all(not s.get(Record, key).body.get('trashed_at') for key in ('root', child, leaf))
        assert s.get(Record, 'folder').body['item_ids'] == [leaf]
        assert s.get(Record, leaf).body['variant']['parent_id'] == child
        assert read(s, leaf).resolved.fields['instructions'] == 'Root text'


def test_restore_source_chain_checks_staleness_and_missing_files(database, tmp_path):
    from fastapi import HTTPException
    from app.domain import BulkCharacterTrashApplyIn, RestoreSourceChainIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash
    from app.services.linked_recovery import preview_source_chain, restore_source_chain

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    trash = preview_bulk_trash(database, ['root', child], data_dir=tmp_path)
    apply_bulk_trash(database, tmp_path, BulkCharacterTrashApplyIn(
        project_ids=['root', child], expected_version=trash['version'], detach_ids=[], confirmed=True))
    review = preview_source_chain(database, tmp_path, child)
    body = RestoreSourceChainIn(expected_version=review['version'], folder_ids=[], confirmed=True)
    with database.begin() as s:
        row = s.get(Record, 'root')
        row.body = {**row.body, 'name': 'Changed'}
    with pytest.raises(HTTPException) as stale:
        restore_source_chain(database, tmp_path, child, body)
    assert stale.value.status_code == 409
    (assets / 'ref.png').unlink()
    with pytest.raises(HTTPException) as missing:
        preview_source_chain(database, tmp_path, child)
    assert missing.value.status_code == 409
    with database() as s:
        assert s.get(Record, child).body.get('trashed_at')
        assert s.get(Record, 'root').body.get('trashed_at')



def test_bulk_snapshot_confirmation_does_not_cover_a_new_missing_file(database, tmp_path):
    from fastapi import HTTPException
    from app.domain import BulkCharacterTrashApplyIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'output.png').write_bytes(b'output')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.add(Record(id='output', kind='asset', project_id=child,
                     body={'role': 'output', 'path': 'output.png'}))
    review = preview_bulk_trash(database, [child], data_dir=tmp_path)
    body = BulkCharacterTrashApplyIn(project_ids=[child], expected_version=review['version'],
                                      detach_ids=[], confirmed=True)
    with pytest.raises(HTTPException) as warning:
        apply_bulk_trash(database, tmp_path, body)
    body.snapshot_failure_token = warning.value.detail['token']
    (assets / 'ref.png').write_bytes(b'reference')
    (assets / 'output.png').unlink()
    with pytest.raises(HTTPException) as next_warning:
        apply_bulk_trash(database, tmp_path, body)
    assert next_warning.value.detail['token'] != warning.value.detail['token']
    assert 'output.png' in next_warning.value.detail['failures'][0]['reason']
    with database() as s:
        assert not s.get(Record, child).body.get('trashed_at')



def test_recovery_cleanup_preserves_snapshots_when_manifest_identity_is_corrupt(database, tmp_path):
    from app.recovery_snapshot import RecoverySnapshotError, cleanup_orphans, store

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    created = []
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        store(s, child, data_dir=tmp_path, created=created)
    with database.begin() as s:
        row = s.get(Record, 'recovery-' + child)
        row.body = {**row.body, 'snapshot_id': 'a' * 32}
    with pytest.raises(RecoverySnapshotError, match='cleanup was stopped'):
        cleanup_orphans(session_factory=database, data_dir=tmp_path)
    assert created[0].is_dir()



def test_recover_from_current_source_requires_warning_and_keeps_source_trashed(database, tmp_path):
    from fastapi import HTTPException
    from app.domain import RestoreCurrentSourceIn
    from app.linked_persistence import include_trashed
    from app.services.linked_recovery import preview_source_chain, restore_from_current_source

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'current reference')
    child = linked(database, 'root', 'Child')
    leaf = linked(database, child, 'Leaf')
    with database.begin() as s:
        for key in ('root', child, leaf):
            row = s.get(Record, key)
            row.body = {**row.body, 'trashed_at': '2026-01-01', 'instructions': 'current'}
    review = preview_source_chain(database, tmp_path, child)
    body = RestoreCurrentSourceIn(expected_version=review['version'], folder_ids=[],
                                  confirmed=True, accept_current_source=False)
    with pytest.raises(HTTPException):
        restore_from_current_source(database, tmp_path, child, body)
    body.accept_current_source = True
    result = restore_from_current_source(database, tmp_path, child, body)
    assert result['id'] == child
    with database() as s:
        assert s.get(Record, 'root').body.get('trashed_at')
        assert not s.get(Record, child).body.get('trashed_at')
        assert s.get(Record, child).body['variant']['mode'] == 'independent'
        assert s.get(Record, leaf).body['variant']['parent_id'] == child
        with include_trashed():
            assert read(s, leaf).resolved.fields['instructions'] == 'current'
    assert len(list(assets.glob('project-copy-*'))) == 1


def test_current_source_fallback_refuses_to_override_available_snapshot(database, tmp_path):
    from fastapi import HTTPException
    from app.domain import BulkCharacterTrashApplyIn, RestoreCurrentSourceIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash
    from app.services.linked_recovery import preview_source_chain, restore_from_current_source

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    trash = preview_bulk_trash(database, [child], data_dir=tmp_path)
    apply_bulk_trash(database, tmp_path, BulkCharacterTrashApplyIn(
        project_ids=[child], expected_version=trash['version'], detach_ids=[], confirmed=True))
    review = preview_source_chain(database, tmp_path, child)
    body = RestoreCurrentSourceIn(expected_version=review['version'], folder_ids=[],
                                  confirmed=True, accept_current_source=True)
    with pytest.raises(HTTPException):
        restore_from_current_source(database, tmp_path, child, body)
    with database() as s:
        assert s.get(Record, child).body.get('trashed_at')


def test_recovery_rechecks_snapshot_folders_tag_matches_and_files(database, tmp_path):
    from fastapi import HTTPException
    from app.domain import RestoreSnapshotIn
    from app.recovery_snapshot import _manifest_digest, store
    from app.services.linked_recovery import preview_recovery, restore_from_snapshot

    (tmp_path / 'assets').mkdir()
    (tmp_path / 'assets' / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.add_all([
            Record(id='tag', kind='image_tag', body={'name': 'Red'}),
            Record(id='folder', kind='character_folder', body={'name': 'Family', 'item_ids': [child]}),
        ])
        ref = s.get(Record, 'ref')
        ref.body = {**ref.body, 'image_tag_ids': ['tag']}
        manifest = store(s, child, data_dir=tmp_path, created=[])
        project = s.get(Record, child)
        project.body = {**project.body, 'trashed_at': 'now'}
        s.get(Record, 'folder').body = {'name': 'Family', 'item_ids': []}
        s.delete(s.get(Record, 'tag'))

    def version():
        return preview_recovery(database, tmp_path, child)['version']

    body = RestoreSnapshotIn(expected_version=version(), confirmed=True, tag_choices={'tag': 'skip'})
    with database.begin() as s:
        s.add(Record(id='same-name', kind='image_tag', body={'name': 'RED'}))
    with pytest.raises(HTTPException, match='changed'):
        restore_from_snapshot(database, tmp_path, child, body)
    body.expected_version = version()
    with database.begin() as s:
        s.get(Record, 'folder').body = {'name': 'Renamed', 'item_ids': []}
    with pytest.raises(HTTPException, match='changed'):
        restore_from_snapshot(database, tmp_path, child, body)
    body.expected_version = version()
    with database.begin() as s:
        row = s.get(Record, 'recovery-' + child)
        damaged = {**row.body, 'character_folder_ids': [{}]}
        row.body = {**damaged, 'manifest_sha256': _manifest_digest(damaged)}
    review = preview_recovery(database, tmp_path, child)
    assert review['snapshot_available'] and not review['available_folders']
    assert body.expected_version != review['version']
    body.expected_version = review['version']
    (tmp_path / 'recovery' / manifest['snapshot_id'] / manifest['files']['ref.png']['name']).unlink()
    with pytest.raises(HTTPException, match='changed'):
        restore_from_snapshot(database, tmp_path, child, body)
    with database() as s:
        assert s.get(Record, child).body['trashed_at']


def test_snapshot_recovery_is_independent_and_requires_missing_tag_choices(database, tmp_path):
    from app.domain import BulkCharacterTrashApplyIn, RestoreSnapshotIn
    from app.services.projects import apply_bulk_trash, preview_bulk_trash
    from app.services.linked_recovery import preview_recovery, restore_from_snapshot

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'trash-time reference')
    (assets / 'output.png').write_bytes(b'output')
    (assets / 'frame.png').write_bytes(b'trash-time frame')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.add(Record(id='tag-red', kind='image_tag', project_id=None, body={'name': 'Red'}))
        s.add(Record(id='root-frame', kind='asset', project_id='root',
                     body={'role': 'frame', 'path': 'frame.png'}))
        s.add(Record(id='tagged-output', kind='asset', project_id=child,
                     body={'role': 'output', 'path': 'output.png', 'image_tag_ids': ['tag-red'],
                           'finish': {'frame_id': 'root-frame'}}))
    review = preview_bulk_trash(database, [child], data_dir=tmp_path)
    apply_bulk_trash(database, tmp_path, BulkCharacterTrashApplyIn(
        project_ids=[child], expected_version=review['version'], detach_ids=[], confirmed=True))
    (assets / 'ref.png').unlink()
    (assets / 'frame.png').unlink()
    with database.begin() as s:
        s.delete(s.get(Record, 'tag-red'))
        s.get(Record, 'root').body = {**s.get(Record, 'root').body, 'instructions': 'new source value'}

    choice = preview_recovery(database, tmp_path, child)
    assert choice['snapshot_available']
    assert not choice['source_chain_available']
    assert choice['missing_tags'] == [{'id': 'tag-red', 'name': 'Red', 'matching_tag': None}]
    body = RestoreSnapshotIn(expected_version=choice['version'], folder_ids=[],
                             tag_choices={'tag-red': 'restore'}, confirmed=True)
    restored = restore_from_snapshot(database, tmp_path, child, body)
    assert restored['id'] == child
    with database() as s:
        project = s.get(Record, child)
        assert not project.body.get('trashed_at')
        assert project.body['variant']['mode'] == 'independent'
        assert project.body['instructions'] == 'Root text'
        assert s.get(Record, 'root').body.get('trashed_at') is None
        assert s.get(Record, 'root').body['instructions'] == 'new source value'
        assert s.get(Record, 'tag-red').body['name'] == 'Red'
        assert s.get(Record, 'tagged-output').body['image_tag_ids'] == ['tag-red']
        frame_id = s.get(Record, 'tagged-output').body['finish']['frame_id']
        assert frame_id != 'root-frame'
        assert s.get(Record, frame_id).project_id == child
        assert s.get(Record, frame_id).body['role'] == 'archived'
        frame_path = s.get(Record, frame_id).body['path']
        view = read(s, child)
        assert list(view.resolved.references.values())[0]['path']
    assert (assets / 'ref.png').read_bytes() == b'trash-time reference'
    assert (assets / frame_path).read_bytes() == b'trash-time frame'



def test_snapshot_recovery_remaps_local_and_archived_card_parents(database, tmp_path):
    from app.domain import BulkCharacterTrashApplyIn, RestoreSnapshotIn
    from app.linked_persistence import projected_card_id
    from app.services.projects import apply_bulk_trash, preview_bulk_trash
    from app.services.linked_recovery import preview_recovery, restore_from_snapshot

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'image')
    child = linked(database, 'root', 'Child')
    leaf = linked(database, child, 'Leaf')
    with database.begin() as s:
        s.add(Record(id='local', kind='card', project_id=child,
                     body={'title': 'Local', 'parent_id': 'card'}))
        s.add(Record(id='archived', kind='archived_card', project_id=child,
                     body={'title': 'Archived', 'parent_id': 'card'}))
    review = preview_bulk_trash(database, [child, leaf], data_dir=tmp_path)
    apply_bulk_trash(database, tmp_path, BulkCharacterTrashApplyIn(
        project_ids=[child, leaf], expected_version=review['version'], detach_ids=[], confirmed=True))
    review = preview_recovery(database, tmp_path, child)
    restore_from_snapshot(database, tmp_path, child, RestoreSnapshotIn(
        expected_version=review['version'], folder_ids=[], tag_choices={}, confirmed=True))
    with database() as s:
        parent = projected_card_id(child, 'card')
        assert read(s, child).resolved.cards['local']['parent_id'] == parent
        assert s.get(Record, 'archived').body['parent_id'] == parent
        from app.linked_persistence import include_trashed
        with include_trashed():
            assert read(s, leaf).resolved.cards['local']['parent_id'] == parent


def test_recovery_rejects_semantically_inconsistent_snapshot(database, tmp_path):
    from app.recovery_snapshot import RecoverySnapshotError, _manifest_digest, store, validate_contents, verify

    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / 'ref.png').write_bytes(b'reference')
    child = linked(database, 'root', 'Child')
    with database.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        manifest = store(s, child, data_dir=tmp_path, created=[])
    manifest['resolved']['fields']['instructions'] = 'different from captured chain'
    manifest['manifest_sha256'] = _manifest_digest(manifest)
    assert verify(manifest, data_dir=tmp_path)
    with pytest.raises(RecoverySnapshotError, match='contents are inconsistent'):
        validate_contents(manifest, child)
