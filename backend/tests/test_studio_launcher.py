import importlib.util
import json
import logging
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def project(tmp_path):
    for path in ("common/scripts", "frontend", "backend", ".venv/bin", "bin"):
        (tmp_path / path).mkdir(parents=True)
    script = tmp_path / "common/scripts/studio.py"
    script.write_text((ROOT / "common/scripts/studio.py").read_text())

    python = tmp_path / ".venv/bin/python"
    python.write_text(
        "#!/bin/bash\n"
        'printf "%s\\n" "$*" >> "$TEST_LOG"\n'
        'if [ -n "$MODE_LOG" ]; then printf "%s\\n" "${CHARFORGE_DEVELOPER_MODE-}" >> "$MODE_LOG"; fi\n'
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
def test_launcher_configuration(project, file_content, exported, flags, expected):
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
        [sys.executable, str(project / "common/scripts/studio.py"), *flags],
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


def test_launcher_stops_after_failed_build(project):
    npm = project / "bin/npm"
    npm.write_text('#!/bin/bash\nif [ "$1" = "run" ]; then exit 7; fi\n')
    env = os.environ.copy()
    env.update(PATH=f"{project / 'bin'}:{env['PATH']}", TEST_LOG=str(project / "calls"))
    result = subprocess.run(
        [sys.executable, str(project / "common/scripts/studio.py")],
        cwd=project, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 7
    assert "Command failed" in result.stderr
    assert "INFO:     Starting build and update process..." in result.stderr
    assert "ERROR:    Command failed" in result.stderr
    assert "__main__" not in result.stderr
    assert "\x1b[" not in result.stderr
    assert not (project / "calls").exists()


def test_launcher_rejects_multiline_defaults(project):
    env = os.environ.copy()
    env.update(CHARFORGE_DEFAULT_PORT="8002\n8003", TEST_LOG=str(project / "calls"))
    result = subprocess.run(
        [sys.executable, str(project / "common/scripts/studio.py")],
        cwd=project, env=env, capture_output=True, text=True,
    )
    assert result.returncode != 0
    assert "CHARFORGE_DEFAULT_PORT must not contain a newline" in result.stderr
    assert not (project / "calls").exists()


def test_launcher_custom_env_file(project):
    (project / "custom.env").write_text("CHARFORGE_DEFAULT_PORT=9000\n")
    env = os.environ.copy()
    env.pop("CHARFORGE_DEFAULT_HOST", None)
    env.pop("CHARFORGE_DEFAULT_PORT", None)
    env.update(PATH=f"{project / 'bin'}:{env['PATH']}", TEST_LOG=str(project / "calls"))
    subprocess.run(
        [sys.executable, str(project / "common/scripts/studio.py"), "--env-file", "custom.env"],
        cwd=project, env=env, capture_output=True, text=True, check=True,
    )
    assert (project / "calls").read_text().splitlines()[-1].endswith("--host 127.0.0.1 --port 9000")


@pytest.mark.parametrize(
    ("file_mode", "exported_mode", "flags", "expected"),
    [
        ("true", "false", [], "false"),
        ("false", "true", [], "true"),
        ("false", "true", ["--developer-mode"], "true"),
        ("true", "true", ["--no-developer-mode"], "false"),
    ],
)
def test_launcher_developer_mode_precedence(project, file_mode, exported_mode, flags, expected):
    (project / ".env.local").write_text(f"CHARFORGE_DEVELOPER_MODE={file_mode}\n")
    env = os.environ.copy()
    env.update(
        CHARFORGE_DEVELOPER_MODE=exported_mode,
        PATH=f"{project / 'bin'}:{env['PATH']}",
        TEST_LOG=str(project / "calls"),
        MODE_LOG=str(project / "modes"),
    )
    subprocess.run(
        [sys.executable, str(project / "common/scripts/studio.py"), *flags],
        cwd=project, env=env, capture_output=True, text=True, check=True,
    )
    assert (project / "modes").read_text().splitlines() == [expected, expected]


@pytest.mark.parametrize(('value', 'flag'), [
    ('True', '--developer-mode'), ('yEs', '--developer-mode'), ('ON', '--developer-mode'),
    ('False', '--no-developer-mode'), ('oFf', '--no-developer-mode'), ('No', '--no-developer-mode'),
])
def test_make_accepts_backend_boolean_spellings(project, value, flag):
    env = os.environ.copy()
    env.pop('DEVELOPER_MODE', None)
    env['CHARFORGE_DEVELOPER_MODE'] = value
    result = subprocess.run(
        ['make', '--no-print-directory', '-n', '-f', str(ROOT / 'Makefile'), 'start'],
        cwd=project, env=env, capture_output=True, text=True, check=True,
    )
    assert flag in result.stdout.split()


@pytest.mark.parametrize(
    ("missing", "message"),
    [
        ("python", "Missing this worktree’s Python environment (.venv)."),
        ("frontend", "Missing this worktree’s frontend dependencies (frontend/node_modules)."),
    ],
)
def test_make_start_build_reports_missing_worktree_dependencies(project, missing, message):
    shutil.copy(ROOT / "Makefile", project / "Makefile")
    if missing == "python":
        (project / ".venv/bin/python").unlink()
        (project / "frontend/node_modules").mkdir()

    env = os.environ.copy()
    env["TEST_LOG"] = str(project / "calls")
    result = subprocess.run(
        ["make", "--no-print-directory", "-f", str(project / "Makefile"), "start-build"],
        cwd=project, env=env, capture_output=True, text=True,
    )

    assert result.returncode != 0
    assert message in result.stderr
    assert 'Run "make worktree-setup"' in result.stderr
    assert not (project / "calls").exists()


def test_make_mode_override_takes_precedence_over_export(project):
    env = os.environ.copy()
    env['CHARFORGE_DEVELOPER_MODE'] = 'true'
    result = subprocess.run(
        ['make', '--no-print-directory', '-n', '-f', str(ROOT / 'Makefile'), 'build', 'DEVELOPER_MODE=FaLsE'],
        cwd=project, env=env, capture_output=True, text=True, check=True,
    )
    assert '--no-developer-mode' in result.stdout.split()


@pytest.mark.parametrize('value', ['invalid', 'true false'])
def test_make_validates_mode_only_for_launch_targets(project, value):
    env = os.environ.copy()
    env.pop('DEVELOPER_MODE', None)
    env['CHARFORGE_DEVELOPER_MODE'] = value
    command = ['make', '--no-print-directory', '-n', '-f', str(ROOT / 'Makefile')]
    stopped = subprocess.run([*command, 'stop'], cwd=project, env=env, capture_output=True, text=True)
    started = subprocess.run([*command, 'start'], cwd=project, env=env, capture_output=True, text=True)
    assert stopped.returncode == 0
    assert 'stop_studio.py' in stopped.stdout
    assert started.returncode != 0
    assert 'DEVELOPER_MODE must be true or false' in started.stderr


def test_launcher_rejects_empty_port_flag(project):
    result = subprocess.run(
        [sys.executable, str(project / "common/scripts/studio.py"), "--port="],
        cwd=project, capture_output=True, text=True,
    )
    assert result.returncode != 0
    assert "invalid int value" in result.stderr


def test_imported_main_uses_module_logger_without_configuring_root(project, monkeypatch, caplog):
    script = project / "common/scripts/studio.py"
    spec = importlib.util.spec_from_file_location("studio_launcher", script)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    root_logger = logging.getLogger()
    handlers = root_logger.handlers[:]
    level = root_logger.level
    spec.loader.exec_module(module)
    assert root_logger.handlers == handlers
    assert root_logger.level == level
    assert module.log.name == "studio_launcher"

    monkeypatch.setattr(sys, "argv", [str(script)])
    monkeypatch.setattr(module.subprocess, "run", lambda *args, **kwargs: None)
    monkeypatch.setattr(module.os, "chdir", lambda path: None)
    monkeypatch.setattr(module.os, "execv", lambda *args: (_ for _ in ()).throw(OSError("test error")))
    with caplog.at_level(logging.ERROR):
        assert module.main() == 1
    assert "Unable to start build or backend: test error" in caplog.text


@pytest.fixture
def supervised_project(project):
    python = project / ".venv/bin/python"
    python.write_text(f"""#!{sys.executable}
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

role = sys.argv[2]
with open(os.environ['TEST_LOG'], 'a') as log:
    log.write(json.dumps({{'role': role, 'pid': os.getpid(), 'data': os.environ.get('DATA_DIR')}}) + '\\n')
if role == 'alembic':
    sys.exit(int(os.environ.get('MIGRATION_EXIT', '0')))
if role == 'uvicorn':
    if os.environ.get('API_EXIT'):
        sys.exit(int(os.environ['API_EXIT']))
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{{"status":"ok"}}')
        def log_message(self, *args):
            pass
    port = int(sys.argv[sys.argv.index('--port') + 1])
    HTTPServer(('127.0.0.1', port), Handler).serve_forever()
if role == 'app.worker':
    if os.environ.get('WORKER_EXIT'):
        sys.exit(int(os.environ['WORKER_EXIT']))
    while True:
        time.sleep(0.1)
""")
    (project / "bin/npm").write_text(
        '#!/bin/bash\nprintf "%s\\n" "$*" >> "$NPM_LOG"\n'
    )
    return project


def launch_studio(project, skip_build=True, **overrides):
    env = os.environ.copy()
    for key in ("CHARFORGE_DEFAULT_HOST", "CHARFORGE_DEFAULT_PORT", "DATA_DIR"):
        env.pop(key, None)
    env.update(
        PATH=f"{project / 'bin'}:{env['PATH']}",
        TEST_LOG=str(project / "calls"),
        NPM_LOG=str(project / "npm-calls"),
        **overrides,
    )
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    return subprocess.Popen(
        [sys.executable, str(project / "common/scripts/studio.py"),
         "--with-worker", *(["--skip-build"] if skip_build else []), "--port", str(port)],
        cwd=project, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, start_new_session=True,
    )


def studio_calls(project):
    path = project / "calls"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def assert_children_stopped(project):
    for call in studio_calls(project):
        with pytest.raises(ProcessLookupError):
            os.kill(call["pid"], 0)


@pytest.mark.parametrize("signum,skip_build", [(signal.SIGINT, True), (signal.SIGTERM, False)])
def test_studio_starts_both_and_cleans_up_on_signal(supervised_project, signum, skip_build):
    project = supervised_project
    (project / ".env.local").write_text("DATA_DIR=shared-test-data\n")
    process = launch_studio(project, skip_build=skip_build)
    try:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if any(call["role"] == "app.worker" for call in studio_calls(project)):
                break
            assert process.poll() is None
            time.sleep(0.05)
        else:
            pytest.fail("Worker never started")
        process.send_signal(signum)
        _, stderr = process.communicate(timeout=15)
        assert process.returncode == 128 + signum, stderr
        calls = studio_calls(project)
        assert [call["role"] for call in calls] == ["alembic", "uvicorn", "app.worker"]
        assert all(call["data"] == "shared-test-data" for call in calls)
        if skip_build:
            assert not (project / "npm-calls").exists()
        else:
            assert (project / "npm-calls").read_text().splitlines() == ["ci", "run build"]
        assert_children_stopped(project)
    finally:
        if process.poll() is None:
            process.terminate()
            process.communicate(timeout=15)

@pytest.mark.skipif(sys.platform != "linux" or not hasattr(os, "pidfd_open"), reason="Linux pidfds required")
def test_stop_command_stops_supervised_studio(supervised_project, monkeypatch):
    spec = importlib.util.spec_from_file_location("stop_studio", ROOT / "common/scripts/stop_studio.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "ROOT", supervised_project)
    process = launch_studio(supervised_project)
    try:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if any(call["role"] == "app.worker" for call in studio_calls(supervised_project)):
                break
            assert process.poll() is None
            time.sleep(0.05)
        else:
            pytest.fail("Worker never started")
        # Other sandboxes may expose process IDs without allowing cwd inspection.
        proc = supervised_project / "test-proc"
        proc.mkdir()
        for pid in [process.pid, *(call["pid"] for call in studio_calls(supervised_project) if call["role"] in ("uvicorn", "app.worker"))]:
            (proc / str(pid)).symlink_to(Path('/proc') / str(pid))
        monkeypatch.setattr(module, "PROC", proc)
        assert module.main() == 0
        _, stderr = process.communicate(timeout=15)
        assert process.returncode == 128 + signal.SIGTERM, stderr
        assert_children_stopped(supervised_project)
    finally:
        if process.poll() is None:
            process.terminate()
            process.communicate(timeout=15)


@pytest.mark.parametrize(
    ("failure", "code", "roles"),
    [
        ("MIGRATION_EXIT", 6, ["alembic"]),
        ("API_EXIT", 7, ["alembic", "uvicorn"]),
        ("WORKER_EXIT", 9, ["alembic", "uvicorn", "app.worker"]),
        ("WORKER_EXIT", 0, ["alembic", "uvicorn", "app.worker"]),
    ],
)
def test_studio_stops_on_child_exit(supervised_project, failure, code, roles):
    process = launch_studio(supervised_project, **{failure: str(code)})
    try:
        _, stderr = process.communicate(timeout=15)
        assert process.returncode != 0, stderr
        assert [call["role"] for call in studio_calls(supervised_project)] == roles
        assert_children_stopped(supervised_project)
    finally:
        if process.poll() is None:
            process.terminate()
            process.communicate(timeout=15)
