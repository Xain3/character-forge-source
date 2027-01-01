"""Shared operations used by related feature services."""
from copy import deepcopy
from uuid import uuid4
from fastapi import HTTPException
from .. import saved_cards as library, builtin_presets
from ..db import Record, records
from ..prompt_variables import values_for
from ..domain import CardIn, TemplateApplyIn, validate_graph
from ..model_catalog import parameter_definitions
from ..model_resolution import resolve_image_model, uses_workflows
from ..service import get, settings
from .preset_sources import validate_preset_source

def basic_template_cards(s):
    result = []
    studio_config = settings(s)
    for item in builtin_presets.items():
        revision = item['revisions'][-1]
        preset = revision['preset']
        provider = preset.get('provider') or ('comfyui' if preset.get('workflow_id') else
                                             'openai' if preset.get('model_override') else
                                             studio_config.get('new_card_provider', 'openai'))
        # Google defaults belong to the run snapshot so cards can follow Studio model changes.
        if provider != 'google' and not uses_workflows(provider):
            model, _ = resolve_image_model(
                s, provider, preset.get('model_override'), studio_settings=studio_config
            )
            defaults = {key: deepcopy(definition['default']) for key, definition in parameter_definitions(provider, model).items() if 'default' in definition}
        else: defaults = {}
        data = {'title': preset['title'], 'prompt': preset['prompt'], 'provider': provider,
                'model_override': preset.get('model_override'), 'workflow_id': preset.get('workflow_id'),
                'parameters': {**defaults, **(preset.get('parameters') or {})},
                'tags': deepcopy(preset.get('tags') or []), 'export_options': deepcopy(preset.get('export_options')),
                'preset_source': {'preset_id': item['id'], 'revision': revision['revision']}}
        result.append({'id': item['id'][8:], **CardIn.model_validate(data).model_dump()})
    return result


def normalized_template_cards(cards):
    return [{'id': card['id'], **library.content(card), 'parent_id': card.get('parent_id'),
             **({'saved_source': deepcopy(card['saved_source'])} if card.get('saved_source') else {})} for card in cards]


def validate_template_sources(s, cards):
    sources = {row.id: row for row in records(s, 'saved_card')}
    for card in cards:
        library.validate_source(card.get('saved_source'), sources)
        validate_preset_source(s, card.get('preset_source'), allow_archived=True)


def template_revisions(template):
    revisions = template.body.get('revisions') or [{'revision': 1, 'cards': template.body['cards']}]
    return [
        {
            'revision': item['revision'],
            **({'name': item['name']} if item.get('name') else {}),
            'cards': normalized_template_cards(item['cards']),
        }
        for item in revisions
    ]


def template_detail(s, template):
    if template is None:
        cards = basic_template_cards(s)
        return {'id': 'basic', 'name': 'Basic', 'builtin': True, 'card_count': len(cards),
                'revision': 1, 'cards': cards, 'revisions': [{'revision': 1, 'cards': deepcopy(cards)}]}
    revisions = template_revisions(template)
    cards = normalized_template_cards(template.body['cards'])
    return {'id': template.id, 'name': template.body['name'], 'builtin': False,
            'card_count': len(cards), 'revision': revisions[-1]['revision'],
            'cards': cards, 'revisions': revisions}


def project_cards(s, project_id, template_id, existing, body: TemplateApplyIn | None = None, *, prompt_values=None):
    detail = template_detail(s, None if template_id == 'basic' else get(s, template_id, 'card_template'))
    revision = detail['revision'] if body is None else body.revision
    selected_revision = next((item for item in detail['revisions'] if item['revision'] == revision), None)
    if selected_revision is None: raise HTTPException(404, 'Card set revision not found.')
    cards = selected_revision['cards']
    # Validate stored template connections before remapping. `ids.get` below
    # intentionally permits missing parents when the caller selects a subset.
    validate_graph(cards)
    if body is not None:
        selected = set(body.card_ids)
        if len(selected) != len(body.card_ids) or not selected.issubset({card['id'] for card in cards}):
            raise ValueError('Selected cards must be unique and belong to this card set revision.')
        cards = [card for card in cards if card['id'] in selected]
    ids = {card['id']: uuid4().hex for card in cards}
    new_cards = []
    for card in cards:
        data = {**library.content(card), 'parent_id': card.get('parent_id')}
        if card.get('saved_source'): data['saved_source'] = deepcopy(card['saved_source'])
        if data['parent_id']: data['parent_id'] = ids.get(data['parent_id'])
        data['prompt_values'] = values_for(data['prompt'], body.prompt_values if body else prompt_values or {})
        data['provenance'] = {'template_id': template_id, 'revision': revision}
        new_cards.append(Record(id=ids[card['id']], kind='card', project_id=project_id, body=data))
    validate_graph(existing + [{'id': c.id, **c.body} for c in new_cards])
    return new_cards


def editable_template(s, id):
    if id == 'basic': raise HTTPException(403, 'Basic is read-only.')
    return get(s, id, 'card_template')


def preset_update_target(s, kind, id, card_id):
    if kind == 'card':
        row = get(s, id, 'card')
        return row, row.body
    if kind == 'saved':
        row = get(s, id, 'saved_card')
        if row.body.get('archived_at'): raise HTTPException(409, 'Restore the saved card before updating it.')
        return row, row.body['card']
    if kind == 'template':
        row = editable_template(s, id)
        card = next((item for item in row.body['cards'] if item['id'] == card_id), None)
        if card is None: raise HTTPException(404, 'Card set card not found.')
        return row, card
    raise HTTPException(404, 'Preset update target not found.')


def materialize_template_saved_cards(s, cards, ids):
    selected = set(ids)
    if len(selected) != len(ids) or not selected.issubset({card['id'] for card in cards}):
        raise ValueError('Saved-card requests must identify unique draft cards.')
    for card in cards:
        if card['id'] in selected:
            saved = Record(kind='saved_card', body={'card': library.content(card), 'connection_metadata': None})
            s.add(saved)
            s.flush()
            card['saved_source'] = {'saved_card_id': saved.id, 'revision': 1}


def prepare_draft_character_cards(s, cards, ids):
    selected = set(ids)
    if len(selected) != len(ids) or not selected.issubset({card['id'] for card in cards}):
        raise ValueError('Character draft card IDs must be unique and belong to the draft.')
    sources = {row.id: row for row in records(s, 'saved_card')}
    for card in cards:
        if card['id'] not in selected: continue
        status = library.status(card, sources)
        if not card.get('saved_source') or not status or any(status.get(key) for key in ('missing', 'archived', 'outdated', 'overridden')):
            saved = Record(kind='saved_card', body={'card': library.content(card), 'connection_metadata': None})
            s.add(saved); s.flush()
            card['saved_source'] = {'saved_card_id': saved.id, 'revision': 1}
