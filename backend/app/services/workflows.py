"""Workflow catalog validation and persistence."""
import json
from pathlib import Path

from fastapi import HTTPException

from .. import providers
from ..db import Record, records, serialize
from ..model_catalog import validate_parameter_definitions
from ..reference_limits import WORKFLOW_REFERENCE_ROLES, total_reference_limit
from ..service import get, settings

PRESET_DIRECTORY = Path(__file__).parents[1] / 'workflow_presets'


def list_presets():
    return [
        {'id': path.stem, **json.loads(path.read_text(encoding='utf-8'))}
        for path in sorted(PRESET_DIRECTORY.glob('*.json'))
    ]


def validate_definitions(body):
    try:
        validate_parameter_definitions('comfyui', body.name, body.parameters, 'workflow')
    except RuntimeError as exc:
        raise ValueError(str(exc)) from exc
    for name, definition in body.parameters.items():
        if 'param:' + name not in body.mappings:
            raise ValueError(f'Map parameter {name!r} before defining it.')
        if definition.get('randomize') and definition['type'] != 'integer':
            raise ValueError(f'Only integer parameters can be randomized, not {name!r}.')


def list_workflows(session_factory):
    with session_factory() as session:
        return [serialize(workflow) for workflow in records(session, 'workflow')]


def create_workflow(session_factory, body):
    for node in body.graph.values():
        if not isinstance(node, dict) or 'class_type' not in node or 'inputs' not in node:
            raise ValueError('Import API-format workflow JSON, not editor-format JSON.')
    for key, target in body.mappings.items():
        if key != 'prompt' and key not in WORKFLOW_REFERENCE_ROLES and not key.startswith('param:'):
            raise ValueError('Unknown mapping role')
        if not isinstance(target, list) or len(target) != 2 or target[0] not in body.graph or target[1] not in body.graph[target[0]]['inputs']:
            raise ValueError('Invalid mapping target')
    # Every mapped image is required when the workflow runs.
    maximum = total_reference_limit()
    if maximum is not None and len(body.mappings.keys() & WORKFLOW_REFERENCE_ROLES) > maximum:
        raise ValueError(f'Map at most {maximum} reference images for this workflow.')
    if 'prompt' not in body.mappings: raise ValueError('Map a prompt input')
    if any(node not in body.graph for node in body.outputs): raise ValueError('Unknown output node')
    validate_definitions(body)
    with session_factory.begin() as session:
        workflow = Record(kind='workflow', body=body.model_dump())
        session.add(workflow)
        session.flush()
        return serialize(workflow)


def validate_workflow(session_factory, id):
    with session_factory() as session:
        workflow = serialize(get(session, id, 'workflow'))
        url = settings(session)['comfyui_url']
    try:
        return {'issues': providers.inspect_workflow(url, workflow)}
    except Exception:
        raise HTTPException(502, 'Could not reach ComfyUI. Check URL and server availability.')
