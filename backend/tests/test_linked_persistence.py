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
