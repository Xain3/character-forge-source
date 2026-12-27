"""Saved-card history and copy provenance. Connections never form part of overrides."""
from copy import deepcopy
from datetime import datetime, timezone
from hashlib import sha256
import json
from fastapi import HTTPException
from .db import serialize
from .domain import CardIn, SavedSource


def without_values(card):
    return {key: value for key, value in card.items() if key != 'prompt_values'}


def content(card):
    data = CardIn.model_validate({key: card[key] for key in CardIn.model_fields if key in card}).model_dump()
    data['parent_id'] = None
    return without_values(data)


def version(card):
    return sha256(json.dumps(card, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def revisions(saved):
    return deepcopy(saved.body.get('revisions') or [{
        'revision': 1, 'card': content(saved.body['card']),
        'connection_metadata': saved.body.get('connection_metadata'),
        'created': saved.created.replace(tzinfo=timezone.utc).isoformat(),
    }])


def revision(saved, number):
    item = next((item for item in revisions(saved) if item['revision'] == number), None)
    if item is None: raise HTTPException(404, 'Saved card revision not found.')
    return item


def detail(saved):
    history = revisions(saved)
    return {**serialize(saved), 'card': content(saved.body['card']), 'revision': history[-1]['revision'], 'revisions': history,
            'archived': bool(saved.body.get('archived_at'))}


def append(saved, card, connection, name=None):
    history = revisions(saved)
    item = {'revision': history[-1]['revision'] + 1, 'card': content(card),
            'connection_metadata': deepcopy(connection), 'created': datetime.now(timezone.utc).isoformat()}
    if name and name.strip():
        item['name'] = name.strip()
    history.append(item)
    saved.body = {**saved.body, 'card': content(card), 'connection_metadata': deepcopy(connection), 'revisions': history}
    return history[-1]['revision']


def check_base(saved, expected):
    if revisions(saved)[-1]['revision'] != expected:
        raise HTTPException(409, 'Saved card has changed. Refresh its history before retrying; your draft has been kept.')


def check_card(card, expected):
    if not expected or version(card.body) != expected:
        raise HTTPException(409, 'This card has changed. Reopen it before saving; your draft has been kept.')


def validate_source(source, sources):
    if not source: return
    source = SavedSource.model_validate(source).model_dump()
    saved = sources.get(source['saved_card_id'])
    if saved is None: raise ValueError('Saved card source not found.')
    revision(saved, source['revision'])


def status(card, sources):
    source = card.get('saved_source')
    if not source: return None
    saved = sources.get(source['saved_card_id'])
    if saved is None: return {'missing': True, 'archived': True, 'outdated': False, 'overridden': False}
    history = revisions(saved)
    original = next((item for item in history if item['revision'] == source['revision']), None)
    return {'missing': original is None, 'archived': bool(saved.body.get('archived_at')),
            'outdated': source['revision'] < history[-1]['revision'], 'latest_revision': history[-1]['revision'],
            'overridden': original is not None and content(card) != content(original['card'])}


def changed_count(cards, sources):
    return sum(bool(info and any(info.get(key) for key in ('missing', 'archived', 'outdated', 'overridden')))
               for info in (status(card, sources) for card in cards))
