"""Application reference policy and provider constraints."""
from collections import Counter
import json
from functools import lru_cache
from pathlib import Path
from typing import get_args
from .db import Record
from .domain import ReferenceRole
from .model_resolution import IMAGE_EDITING, supports_image, UnsupportedOperationError, get_provider, is_image_provider, uses_workflows, is_custom_provider_id, custom_provider_spec

ROLES = get_args(ReferenceRole)
SINGLETON_ROLES = tuple(role for role in ROLES if role != 'character')
WORKFLOW_REFERENCE_ROLES = (*SINGLETON_ROLES, 'character1', 'character2', 'character3')
CONFIG_PATH = Path(__file__).resolve().parents[2] / 'common' / 'config' / 'reference_limits.json'


@lru_cache(maxsize=1)
def get_reference_limits():
    """Return the app policy independent of provider capabilities."""
    data = json.loads(CONFIG_PATH.read_text(encoding='utf-8'))
    if not isinstance(data, dict) or set(data) != {*ROLES, 'total'} or any(
        value is not None and (type(value) is not int or value < 0)
        for value in data.values()
    ):
        raise RuntimeError(f'Invalid reference limit configuration in {CONFIG_PATH}.')
    return data


def limit_for_role(role):
    return get_reference_limits().get(role)


def total_reference_limit():
    return get_reference_limits()['total']


def validate_reference_roles(spec, references):
    # Revisions and parent outputs add sources after the card's reference checks.
    if spec.reference_role_limits is None:
        return
    counts = Counter(ref['role'].rstrip('0123456789') for ref in references)
    for role, maximum in spec.reference_role_limits.items():
        if counts[role] > maximum:
            raise UnsupportedOperationError(
                f'{spec.name} supports at most {maximum} {role} references.'
            )


def provider_limits(s, card):
    provider_id = card.get('provider')
    # A removed custom provider keeps the default limits.
    if not provider_id or not is_image_provider(provider_id) or (
        is_custom_provider_id(provider_id) and not custom_provider_spec(provider_id)
    ):
        return {}
    if not uses_workflows(provider_id):
        spec = get_provider(provider_id)
        if spec.reference_role_limits is not None:
            return dict(spec.reference_role_limits)
        return {'character': 3, **dict.fromkeys(SINGLETON_ROLES, 1)}
    workflow_id = card.get('workflow_id')
    if not workflow_id:
        settings = s.get(Record, 'settings')
        workflow_id = settings.body.get('comfyui_workflow') if settings else None
    if not workflow_id:
        return {}
    workflow = s.get(Record, workflow_id)
    mappings = workflow.body.get('mappings', {}) if workflow and workflow.kind == 'workflow' else {}
    slots = 0
    for index in range(1, 4):
        if not mappings.get(f'character{index}'):
            break
        slots += 1
    return {'character': slots, **{role: int(bool(mappings.get(role))) for role in SINGLETON_ROLES}}


def effective_limit(configured, provider):
    if configured is None:
        return provider
    return min(configured, provider) if provider is not None else configured


def replaces_shared(role, character_limit):
    return role in SINGLETON_ROLES or role == 'character' and character_limit == 1


def validate_model_references(model_id, capabilities, count):
    if count and not supports_image(capabilities, IMAGE_EDITING):
        raise UnsupportedOperationError(f'Model {model_id!r} does not support image editing.')
    maximum = capabilities.get('max_reference_images')
    if maximum is not None and count > maximum:
        raise UnsupportedOperationError(f'Model {model_id!r} supports at most {maximum} reference images.')
