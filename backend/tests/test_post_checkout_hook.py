import os
import shutil
import subprocess
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[2]
HOOK = ROOT / ".githooks/post-checkout"
SETUP = ROOT / "common/scripts/setup_worktree.sh"


def test_checkout_copies_missing_config_and_only_prints_setup_instructions(tmp_path):
    source = tmp_path / "source"
    worktree = tmp_path / "worktree"
    source.mkdir()
    worktree.mkdir()
    (source / ".env.local").write_text("source config")
    (source / ".env.gcloud").write_text("source cloud config")
    (worktree / ".env.local").write_text("worktree config")
    subprocess.run(["git", "init", "-q", str(worktree)], check=True)
    subprocess.run(["git", "config", "--local", "charforge.worktreeSource", str(source)], cwd=worktree, check=True)

    result = subprocess.run([str(HOOK), "old", "new", "0"], cwd=worktree, capture_output=True, text=True, check=True)
    assert not (worktree / ".env.gcloud").exists()
    assert not result.stderr

    result = subprocess.run([str(HOOK), "old", "new", "1"], cwd=worktree, capture_output=True, text=True, check=True)
    assert (worktree / ".env.local").read_text() == "worktree config"
    assert (worktree / ".env.gcloud").read_text() == "source cloud config"
    assert "make worktree-setup" in result.stderr
    assert not (worktree / ".venv").exists()
    assert not (worktree / "frontend/node_modules").exists()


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
