"""Application-level reference limits, independent of provider capabilities."""
import json
from functools import lru_cache
from pathlib import Path

ROLES = ('source', 'character', 'style')
CONFIG_PATH = Path(__file__).resolve().parents[2] / 'common' / 'config' / 'reference_limits.json'


@lru_cache(maxsize=1)
def get_reference_limits():
    """Return the app policy; provider-specific limits can be layered here later."""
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
