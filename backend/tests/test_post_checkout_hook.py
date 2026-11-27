import os
import shutil
import socket
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
HOOK = ROOT / ".githooks/post-checkout"
SETUP = ROOT / "common/scripts/setup_worktree.sh"
ALLOCATOR = ROOT / "common/scripts/assign_worktree_port.py"


def test_checkout_copies_missing_config_and_only_prints_setup_instructions(tmp_path):
    source = tmp_path / "source"
    worktree = tmp_path / "worktree"
    source.mkdir()
    worktree.mkdir()
    (worktree / "common/scripts").mkdir(parents=True)
    shutil.copy(ALLOCATOR, worktree / "common/scripts/assign_worktree_port.py")
    (source / ".env.local").write_text("source config")
    (source / ".env.gcloud").write_text("source cloud config")
    (worktree / ".env.local").write_text("worktree config")
    subprocess.run(["git", "init", "-q", str(worktree)], check=True)
    subprocess.run(["git", "config", "--local", "charforge.worktreeSource", str(source)], cwd=worktree, check=True)

    result = subprocess.run([str(HOOK), "old", "new", "0"], cwd=worktree, capture_output=True, text=True, check=True)
    assert not (worktree / ".env.gcloud").exists()
    assert not result.stderr

    result = subprocess.run([str(HOOK), "old", "new", "1"], cwd=worktree, capture_output=True, text=True, check=True)
    assert (worktree / ".env.local").read_text().startswith("worktree config\nCHARFORGE_DEFAULT_PORT=")
    assert (worktree / ".env.gcloud").read_text() == "source cloud config"
    assert "make worktree-setup" in result.stderr
    assert not (worktree / ".venv").exists()
    assert not (worktree / "frontend/node_modules").exists()


def test_worktree_ports_are_unique_stable_and_reused_after_removal(tmp_path, request):
    source = tmp_path / "source"
    source.mkdir()
    (source / ".githooks").mkdir()
    (source / "common/scripts").mkdir(parents=True)
    shutil.copy(HOOK, source / ".githooks/post-checkout")
    shutil.copy(ALLOCATOR, source / "common/scripts/assign_worktree_port.py")
    (source / ".env.local").write_text("SECRET=example\nCHARFORGE_DEFAULT_PORT=8002\n")

    def git(*args):
        return subprocess.run(["git", *args], cwd=source, check=True, capture_output=True, text=True)

    git("init", "-q")
    git("config", "user.name", "Test")
    git("config", "user.email", "test@example.test")
    git("add", ".githooks", "common")
    git("commit", "-qm", "Initial")
    git("config", "charforge.worktreeSource", str(source))
    git("config", "core.hooksPath", ".githooks")
    busy = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    request.addfinalizer(busy.close)
    for candidate in range(8001, 65536):
        if candidate == 8002:
            continue
        try:
            busy.bind(("127.0.0.1", candidate))
        except OSError:
            continue
        break
    else:
        pytest.fail("no port available for the test listener")
    busy.listen()
    first, second, third = (tmp_path / name for name in ("first", "second", "third"))
    # Create registered worktrees without running the hook, then run hooks concurrently.
    for path in (first, second):
        git("-c", "core.hooksPath=/dev/null", "worktree", "add", "-qb", path.name, str(path))

    def checkout(path):
        return subprocess.run([str(path / ".githooks/post-checkout"), "old", "new", "1"],
                              cwd=path, check=True, capture_output=True, text=True)

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(checkout, (first, second)))

    def port(path):
        config = (path / ".env.local").read_text()
        assert "SECRET=example\n" in config
        return int(config.split("CHARFORGE_DEFAULT_PORT=")[1].splitlines()[0])

    first_port, second_port = port(first), port(second)
    assert first_port != second_port
    assert first_port != 8002 and second_port != 8002
    assert first_port != candidate and second_port != candidate
    checkout(first)
    assert port(first) == first_port
    assert (source / ".env.local").read_text() == "SECRET=example\nCHARFORGE_DEFAULT_PORT=8002\n"

    git("worktree", "remove", "--force", str(first))
    git("worktree", "add", "-qb", "third", str(third))
    assert port(third) == first_port
    registry = (source / ".git/character-forge-worktree-ports.json").read_text()
    assert str(first) not in registry
    assert str(second) in registry and str(third) in registry


def test_checkout_does_not_modify_a_linked_environment_file(tmp_path):
    source, worktree = tmp_path / "source", tmp_path / "worktree"
    source.mkdir()
    worktree.mkdir()
    (worktree / "common/scripts").mkdir(parents=True)
    shutil.copy(ALLOCATOR, worktree / "common/scripts/assign_worktree_port.py")
    (source / ".env.local").write_text("CHARFORGE_DEFAULT_PORT=8002\n")
    (worktree / ".env.local").symlink_to(source / ".env.local")
    subprocess.run(["git", "init", "-q", str(worktree)], check=True)
    subprocess.run(["git", "config", "charforge.worktreeSource", str(source)], cwd=worktree, check=True)

    result = subprocess.run([str(HOOK), "old", "new", "1"], cwd=worktree, capture_output=True, text=True, check=True)
    assert "refusing to change" in result.stderr
    assert (source / ".env.local").read_text() == "CHARFORGE_DEFAULT_PORT=8002\n"


@pytest.mark.parametrize("existing", ["missing", "symlink", "broken_symlink", "directory"])
def test_setup_installs_local_dependencies(tmp_path, existing):
    source = tmp_path / "source"
    worktree = tmp_path / "worktree"
    (source / ".venv").mkdir(parents=True)
    (source / "node_modules").mkdir()
    (source / ".venv/keep").write_text("keep")
    (source / "node_modules/keep").write_text("keep")
    (worktree / "common/scripts").mkdir(parents=True)
    (worktree / "frontend").mkdir()
    shutil.copy(SETUP, worktree / "common/scripts/setup_worktree.sh")
    venv = worktree / ".venv"
    modules = worktree / "frontend/node_modules"
    if existing in ("symlink", "broken_symlink"):
        venv.symlink_to(source / (".venv" if existing == "symlink" else "missing-venv"))
        modules.symlink_to(source / ("node_modules" if existing == "symlink" else "missing-modules"))
    elif existing == "directory":
        venv.mkdir()
        modules.mkdir()

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    uv = bin_dir / "uv"
    uv.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$UV_TEST_LOG"\nmkdir -p "$UV_PROJECT_ENVIRONMENT"\n')
    uv.chmod(0o755)
    npm = bin_dir / "npm"
    npm.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$NPM_TEST_LOG"\nmkdir -p "$2/node_modules"\n')
    npm.chmod(0o755)
    uv_log, npm_log = tmp_path / "uv.log", tmp_path / "npm.log"
    env = {**os.environ, "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}", "UV_TEST_LOG": str(uv_log),
           "NPM_TEST_LOG": str(npm_log), "UV_PROJECT_ENVIRONMENT": str(source / ".venv")}
    subprocess.run(["sh", str(worktree / "common/scripts/setup_worktree.sh")], cwd=tmp_path, env=env, check=True)

    assert venv.is_dir() and not venv.is_symlink()
    assert modules.is_dir() and not modules.is_symlink()
    assert (source / ".venv/keep").read_text() == "keep"
    assert (source / "node_modules/keep").read_text() == "keep"
    assert uv_log.read_text().splitlines() == ["sync", "--locked", "--project", str(worktree)]
    assert npm_log.read_text().splitlines() == ["--prefix", str(worktree / "frontend"), "ci"]
