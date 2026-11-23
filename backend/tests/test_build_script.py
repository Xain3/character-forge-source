import importlib.util
import logging
import os
import subprocess
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def project(tmp_path):
    for path in ("common/scripts", "frontend", "backend", ".venv/bin", "bin"):
        (tmp_path / path).mkdir(parents=True)
    script = tmp_path / "common/scripts/build-and-update.py"
    script.write_text((ROOT / "common/scripts/build-and-update.py").read_text())

    python = tmp_path / ".venv/bin/python"
    python.write_text(
        "#!/bin/bash\n"
        'printf "%s\\n" "$*" >> "$TEST_LOG"\n'
    )
    python.chmod(0o755)
    npm = tmp_path / "bin/npm"
    npm.write_text("#!/bin/bash\nexit 0\n")
    npm.chmod(0o755)
    return tmp_path


@pytest.mark.parametrize(
    ("file_content", "exported", "flags", "expected"),
    [
        (None, {}, [], "127.0.0.1 8000"),
        ("CHARFORGE_DEFAULT_HOST=127.0.0.2\nCHARFORGE_DEFAULT_PORT=8002\n", {}, [], "127.0.0.2 8002"),
        ("CHARFORGE_DEFAULT_PORT=8002\n", {"CHARFORGE_DEFAULT_PORT": "8003"}, [], "127.0.0.1 8003"),
        ("CHARFORGE_DEFAULT_PORT=8002\n", {"CHARFORGE_DEFAULT_PORT": "8003"}, ["--port=8004"], "127.0.0.1 8004"),
        ("CHARFORGE_DEFAULT_HOST=127.0.0.2\nCHARFORGE_DEFAULT_PORT=8002\n", {}, ["--host=127.0.0.3"], "127.0.0.3 8002"),
        ("CHARFORGE_DEFAULT_PORT=8002\n", {"CHARFORGE_DEFAULT_PORT": ""}, [], "127.0.0.1 8000"),
        ("CHARFORGE_DEFAULT_PORT=8002\n", {}, ["-p", "8005"], "127.0.0.1 8005"),
        ("CHARFORGE_DEFAULT_HOST=127.0.0.2\n", {}, ["--host="], "127.0.0.1 8000"),
    ],
)
def test_build_script_configuration(project, file_content, exported, flags, expected):
    if file_content is not None:
        (project / ".env.local").write_text(file_content + "OPENAI_API_KEY=secret-not-printed\n")
    env = os.environ.copy()
    for name in ("CHARFORGE_DEFAULT_HOST", "CHARFORGE_DEFAULT_PORT"):
        env.pop(name, None)
    env.update(exported)
    env.update(
        PATH=f"{project / 'bin'}:{env['PATH']}",
        TEST_LOG=str(project / "calls"),
    )
    result = subprocess.run(
        [sys.executable, str(project / "common/scripts/build-and-update.py"), *flags],
        cwd=project,
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    host, port = expected.split()
    assert (project / "calls").read_text().splitlines() == [
        "-m alembic upgrade head",
        f"-m uvicorn app.main:app --host {host} --port {port}",
    ]
    assert "secret-not-printed" not in result.stdout + result.stderr


def test_build_script_stops_after_failed_build(project):
    npm = project / "bin/npm"
    npm.write_text('#!/bin/bash\nif [ "$1" = "run" ]; then exit 7; fi\n')
    env = os.environ.copy()
    env.update(PATH=f"{project / 'bin'}:{env['PATH']}", TEST_LOG=str(project / "calls"))
    result = subprocess.run(
        [sys.executable, str(project / "common/scripts/build-and-update.py")],
        cwd=project, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 7
    assert "Command failed" in result.stderr
    assert not (project / "calls").exists()


def test_build_script_rejects_multiline_defaults(project):
    env = os.environ.copy()
    env.update(CHARFORGE_DEFAULT_PORT="8002\n8003", TEST_LOG=str(project / "calls"))
    result = subprocess.run(
        [sys.executable, str(project / "common/scripts/build-and-update.py")],
        cwd=project, env=env, capture_output=True, text=True,
    )
    assert result.returncode != 0
    assert "CHARFORGE_DEFAULT_PORT must not contain a newline" in result.stderr
    assert not (project / "calls").exists()


def test_build_script_custom_env_file(project):
    (project / "custom.env").write_text("CHARFORGE_DEFAULT_PORT=9000\n")
    env = os.environ.copy()
    env.pop("CHARFORGE_DEFAULT_HOST", None)
    env.pop("CHARFORGE_DEFAULT_PORT", None)
    env.update(PATH=f"{project / 'bin'}:{env['PATH']}", TEST_LOG=str(project / "calls"))
    subprocess.run(
        [sys.executable, str(project / "common/scripts/build-and-update.py"), "--env-file", "custom.env"],
        cwd=project, env=env, capture_output=True, text=True, check=True,
    )
    assert (project / "calls").read_text().splitlines()[-1].endswith("--host 127.0.0.1 --port 9000")


def test_build_script_rejects_empty_port_flag(project):
    result = subprocess.run(
        [sys.executable, str(project / "common/scripts/build-and-update.py"), "--port="],
        cwd=project, capture_output=True, text=True,
    )
    assert result.returncode != 0
    assert "invalid int value" in result.stderr


def test_imported_main_uses_module_logger_without_configuring_root(project, monkeypatch, caplog):
    script = project / "common/scripts/build-and-update.py"
    spec = importlib.util.spec_from_file_location("build_and_update", script)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    root_logger = logging.getLogger()
    handlers = root_logger.handlers[:]
    level = root_logger.level
    spec.loader.exec_module(module)
    assert root_logger.handlers == handlers
    assert root_logger.level == level
    assert module.log.name == "build_and_update"

    monkeypatch.setattr(sys, "argv", [str(script)])
    monkeypatch.setattr(module.subprocess, "run", lambda *args, **kwargs: None)
    monkeypatch.setattr(module.os, "chdir", lambda path: None)
    monkeypatch.setattr(module.os, "execv", lambda *args: (_ for _ in ()).throw(OSError("test error")))
    with caplog.at_level(logging.ERROR):
        assert module.main() == 1
    assert "Unable to start build or backend: test error" in caplog.text
