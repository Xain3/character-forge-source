import json
import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict

ROOT = Path(__file__).resolve().parents[2]
DEVELOPER_MODE_ENV = 'CHARFORGE_DEVELOPER_MODE'
TRUE_VALUES = {'1', 'true', 'yes', 'on'}
FALSE_VALUES = {'0', 'false', 'no', 'off'}


class LanguageConfig(BaseModel):
    model_config = ConfigDict(extra='forbid')
    backend_language: Literal['en'] = 'en'
    frontend_language: Literal['en'] = 'en'


def load_config():
    path = Path(os.environ.get('CHARFORGE_CONFIG_PATH', ROOT / 'common' / 'config' / 'config.json'))
    if not path.is_absolute():
        path = ROOT / path
    try:
        contents = path.read_text(encoding='utf-8')
    except FileNotFoundError:
        if 'CHARFORGE_CONFIG_PATH' in os.environ:
            raise
        return LanguageConfig()
    try:
        return LanguageConfig.model_validate(json.loads(contents))
    except ValueError as exc:
        raise ValueError(f'Invalid language configuration in {path}: {exc}') from exc


def developer_mode_enabled(value=None):
    if value is None:
        value = os.environ.get(DEVELOPER_MODE_ENV)
    if value is None:
        return False
    normalized = value.strip().lower()
    if normalized in TRUE_VALUES:
        return True
    if normalized in FALSE_VALUES:
        return False
    raise ValueError(f'{DEVELOPER_MODE_ENV} must be a boolean value (true or false).')
