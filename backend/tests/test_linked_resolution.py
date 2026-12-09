from copy import deepcopy

import pytest

from app.linked_resolution import ResolutionError, freeze, resolve


def layer_chain():
    return {
        'root': {'fields': {'instructions': 'original'},
                 'cards': {'portrait': {'prompt': 'red', 'parameters': {'n': 1}}},
                 'references': {'ref': {'role': 'character', 'path': 'ref.png'}}},
        'child': {'parent_id': 'root', 'field_entries': {'instructions': {'mode': 'override', 'value': ''}},
                  'cards_layer': {'overrides': {'portrait': {'prompt': {'mode': 'override', 'value': ''}}}}},
        'grandchild': {'parent_id': 'child',
                       'cards_layer': {'local': {'pose': {'prompt': 'standing'}}}},
    }


def test_multilevel_resolution_preserves_empty_overrides_and_local_cards():
    chain = layer_chain()
    chain['root']['cards']['portrait']['parameters']['n'] = 3
    result = resolve('grandchild', chain)
    assert result.fields['instructions'] == ''
    assert result.cards['portrait'] == {'prompt': '', 'parameters': {'n': 3}}
    assert result.cards['pose']['prompt'] == 'standing'
    assert result.references['ref']['path'] == 'ref.png'
    assert result.provenance['fields']['instructions'] == {'owner': 'child', 'mode': 'override'}
    assert result.provenance['cards']['portrait']['fields']['prompt']['owner'] == 'child'


def test_freeze_is_a_copy_and_reset_restores_inheritance():
    chain = layer_chain()
    chain['child']['cards_layer']['overrides']['portrait']['parameters'] = freeze(
        chain['root']['cards']['portrait']['parameters'])
    chain['root']['cards']['portrait']['parameters']['n'] = 5
    assert resolve('grandchild', chain).cards['portrait']['parameters']['n'] == 1
    del chain['child']['cards_layer']['overrides']['portrait']['parameters']
    assert resolve('grandchild', chain).cards['portrait']['parameters']['n'] == 5
    del chain['child']['field_entries']['instructions']
    assert resolve('grandchild', chain).fields['instructions'] == 'original'


def test_reference_and_card_masks_and_no_mutation_of_input():
    chain = layer_chain()
    chain['grandchild']['references_layer'] = {'hidden': ['ref'], 'local': {'other': {'role': 'style'}}}
    original = deepcopy(chain)
    result = resolve('grandchild', chain)
    assert result.references == {'other': {'role': 'style'}}
    result.cards['portrait']['parameters']['n'] = 100
    assert chain == original


@pytest.mark.parametrize('change', ['missing', 'trashed', 'cycle', 'orphan_override', 'duplicate'])
def test_invalid_chains_fail_closed(change):
    chain = layer_chain()
    if change == 'missing': del chain['root']
    elif change == 'trashed': chain['root']['trashed'] = True
    elif change == 'cycle': chain['root']['parent_id'] = 'grandchild'
    elif change == 'orphan_override': chain['root']['cards'] = {}
    else: chain['grandchild']['cards_layer']['local']['portrait'] = {'prompt': 'duplicate'}
    with pytest.raises(ResolutionError):
        resolve('grandchild', chain)
