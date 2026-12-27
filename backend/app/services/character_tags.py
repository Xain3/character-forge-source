"""Studio-wide organization independent of project copies and snapshots."""
import hashlib
import json
import unicodedata

from fastapi import HTTPException
from sqlalchemy import text

from ..db import Record, records
from ..domain import CharacterTagAssignment, CharacterTagRename


def normalize(value):
    name = value.strip().lower()
    if not 1 <= len(name) <= 40 or any(unicodedata.category(c) == 'Cc' for c in value):
        raise HTTPException(422, 'Invalid character tag')
    return name


def snapshot(tags, projects):
    items = []
    for tag in tags:
        members = sorted(key for key in tag.body['members'] if key in projects)
        items.append(dict(id=tag.id, name=tag.body['name'], members=members,
                          trashed=sum(projects[key] for key in members)))
    items.sort(key=lambda item: item['name'])
    version = hashlib.sha256(json.dumps(items).encode()).hexdigest()
    return dict(version=version, tags=items)


def catalog(factory, change=None, tag_id=None):
    with factory.begin() as session:
        # Serialize validation and writes, including creation of the first label.
        session.execute(text('BEGIN IMMEDIATE' if change else 'BEGIN'))
        projects = {p.id: bool(p.body.get('trashed_at')) for p in records(session, 'project')}
        tags = records(session, 'character_tag')
        current = snapshot(tags, projects)
        if change is None:
            return current
        if current['version'] != change.version:
            raise HTTPException(409, 'Character tags changed')
        by_name = {tag.body['name']: tag for tag in tags}
        if isinstance(change, CharacterTagAssignment):
            key = change.project_id
            if projects.get(key, True):
                raise HTTPException(404, 'Character unavailable')
            names = {normalize(value) for value in change.names}
            for name in sorted(names - by_name.keys()):
                session.add(Record(kind='character_tag', body=dict(name=name, members=[key])))
            for name, tag in by_name.items():
                members = set(tag.body['members'])
                if name in names:
                    members.add(key)
                else:
                    members.discard(key)
                tag.body = dict(name=name, members=sorted(members))
        else:
            tag = next((item for item in tags if item.id == tag_id), None)
            if tag is None:
                raise HTTPException(404, 'Character tag unavailable')
            if isinstance(change, CharacterTagRename):
                name = normalize(change.name)
                target = by_name.get(name)
                if target and target != tag:
                    if change.merge_into != target.id:
                        raise HTTPException(409, 'Confirm character tag merge')
                    members = set(target.body['members']).union(tag.body['members'])
                    target.body = dict(name=name, members=sorted(members))
                    session.delete(tag)
                elif change.merge_into is not None:
                    raise HTTPException(409, 'Merge target changed')
                else:
                    tag.body = {**tag.body, 'name': name}
            else:
                session.delete(tag)
        session.flush()
        return snapshot(records(session, 'character_tag'), projects)
