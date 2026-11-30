import pytest

from app.config import developer_mode_enabled, load_config


@pytest.mark.parametrize(('value', 'expected'), [
    (None, False),
    ('true', True),
    ('YES', True),
    ('1', True),
    ('off', False),
    ('0', False),
])
def test_developer_mode_defaults_off_and_parses_explicit_values(monkeypatch, value, expected):
    monkeypatch.delenv('CHARFORGE_DEVELOPER_MODE', raising=False)
    if value is not None:
        monkeypatch.setenv('CHARFORGE_DEVELOPER_MODE', value)
    assert developer_mode_enabled() is expected


def test_invalid_developer_mode_fails_explicitly(monkeypatch):
    monkeypatch.setenv('CHARFORGE_DEVELOPER_MODE', 'sometimes')
    with pytest.raises(ValueError, match='CHARFORGE_DEVELOPER_MODE must be a boolean'):
        developer_mode_enabled()


def test_config_defaults_and_explicit_languages(tmp_path, monkeypatch):
    monkeypatch.delenv('CHARFORGE_CONFIG_PATH', raising=False)
    monkeypatch.setattr('app.config.ROOT', tmp_path)
    assert load_config().model_dump() == {'backend_language': 'en', 'frontend_language': 'en'}
    path = tmp_path / 'language.json'
    path.write_text('{"backend_language":"en","frontend_language":"en"}', encoding='utf-8')
    monkeypatch.setenv('CHARFORGE_CONFIG_PATH', 'language.json')
    assert load_config().model_dump() == {'backend_language': 'en', 'frontend_language': 'en'}


@pytest.mark.parametrize('content', [
    '{"backend_language":"fr"}',
    '{"frontend_language":"fr"}',
    '{"backend_language":null}',
    '{"unknown":"en"}',
    '{invalid json',
])
def test_invalid_config_fails_explicitly(tmp_path, monkeypatch, content):
    path = tmp_path / 'config.json'
    path.write_text(content, encoding='utf-8')
    monkeypatch.setenv('CHARFORGE_CONFIG_PATH', str(path))
    with pytest.raises(ValueError, match='Invalid language configuration'):
        load_config()


def test_explicit_missing_config_fails(tmp_path, monkeypatch):
    monkeypatch.setenv('CHARFORGE_CONFIG_PATH', str(tmp_path / 'missing.json'))
    with pytest.raises(FileNotFoundError):
        load_config()
