import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest


SCRIPT = Path(__file__).resolve().parents[2] / "common" / "scripts" / "run_test.py"
SPEC = importlib.util.spec_from_file_location("run_test", SCRIPT)
run_test = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(run_test)


def test_runner_flags_are_forwarded_as_secondary_args(monkeypatch):
    steps = []
    monkeypatch.setattr(run_test, "run", lambda planned: steps.extend(planned) or 0)

    assert run_test.main(["--backend", "--pytest-args", "-x"]) == 0

    assert steps[0][1][-1] == "-x"


def test_single_vitest_flag_is_forwarded_with_selected_files(monkeypatch):
    steps = []
    monkeypatch.setattr(run_test, "run", lambda planned: steps.extend(planned) or 0)
    test_file = Path(__file__).resolve().parents[2] / "frontend" / "src" / "shared" / "SizeControl.test.tsx"

    assert run_test.main([str(test_file), "--vitest-args", "--passWithNoTests"]) == 0

    assert steps[0][1][-1] == "--passWithNoTests"


def test_wsl_rejects_windows_npm_even_when_linux_node_is_available(monkeypatch, tmp_path, capsys):
    windows_bin = tmp_path / "windows"
    windows_bin.mkdir()
    (windows_bin / "node.exe").touch()
    monkeypatch.setattr(run_test.sys, "platform", "linux")
    monkeypatch.setattr(run_test.platform, "release", lambda: "microsoft-standard-WSL2")
    monkeypatch.setattr(
        run_test.shutil, "which", lambda name: str(windows_bin / "npm") if name == "npm" else "/linux/node"
    )
    monkeypatch.setattr(run_test.subprocess, "run", lambda *args, **kwargs: pytest.fail("must not run Windows npm"))

    assert run_test.run([("frontend", ["npm", "test"], tmp_path)]) == 1
    error = capsys.readouterr().err
    assert "Windows npm in WSL" in error
    assert "nvm use" in error


def test_frontend_requires_node_but_backend_still_runs(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(run_test.shutil, "which", lambda name: "/usr/bin/npm" if name == "npm" else None)
    commands = []
    monkeypatch.setattr(
        run_test.subprocess, "run", lambda command, **kwargs: commands.append(command) or SimpleNamespace(returncode=0)
    )
    steps = [("frontend", ["npm", "test"], tmp_path), ("backend", ["python", "-m", "pytest"], tmp_path)]

    assert run_test.run(steps) == 1
    assert commands == [["python", "-m", "pytest"]]
    assert "Node.js on PATH" in capsys.readouterr().err


def test_frontend_requires_the_requested_runner(monkeypatch, capsys):
    monkeypatch.setattr(run_test.shutil, "which", lambda name: "/usr/bin/node" if name == "node" else None)

    assert not run_test.check_frontend_tools(["npx", "vitest", "related"])
    assert "npx on PATH" in capsys.readouterr().err


def test_linux_frontend_tools_are_accepted_in_wsl(monkeypatch):
    monkeypatch.setattr(run_test.sys, "platform", "linux")
    monkeypatch.setattr(run_test.platform, "release", lambda: "microsoft-standard-WSL2")
    monkeypatch.setattr(run_test.shutil, "which", lambda name: f"/usr/bin/{name}")

    assert run_test.check_frontend_tools(["npm", "test"])
