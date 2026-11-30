import importlib.util
import os
import signal
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("stop_studio", ROOT / "common/scripts/stop_studio.py")
stop_studio = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stop_studio)


@pytest.mark.skipif(sys.platform != "linux" or not hasattr(os, "pidfd_open"), reason="Linux pidfds required")
def test_stops_only_this_checkout(tmp_path):
    root = tmp_path / "project"
    backend = root / "backend"
    frontend = root / "frontend"
    (backend / "app").mkdir(parents=True)
    (backend / "app/__init__.py").write_text("")
    sleeper = "import time\nprint('ready', flush=True)\nwhile True: time.sleep(1)\n"
    (backend / "app/worker.py").write_text(sleeper)
    (backend / "uvicorn.py").write_text(sleeper)
    vite = frontend / "node_modules/.bin/vite"
    vite.parent.mkdir(parents=True)
    vite.write_text("console.log('ready'); setInterval(()=>{},1000);\n")
    other = tmp_path / "other/backend"
    (other / "app").mkdir(parents=True)
    (other / "app/__init__.py").write_text("")
    (other / "app/worker.py").write_text(sleeper)
    (root / "common/scripts").mkdir(parents=True)
    proc = tmp_path / "proc"
    proc.mkdir()
    script = (ROOT / "common/scripts/stop_studio.py").read_text()
    # Restrict discovery to the test's own processes while exercising real pidfds.
    assert 'PROC = Path("/proc")' in script
    (root / "common/scripts/stop_studio.py").write_text(script.replace('PROC = Path("/proc")', f'PROC = Path({str(proc)!r})'))
    shutil.copy(ROOT / "Makefile", root / "Makefile")
    processes = []
    try:
        for cwd, args in [
            (backend, [sys.executable, "-m", "app.worker"]),
            (backend, [sys.executable, "-m", "uvicorn", "app.main:app"]),
            (other, [sys.executable, "-m", "app.worker"]),
        ]:
            process = subprocess.Popen(args, cwd=cwd, stdout=subprocess.PIPE, text=True)
            processes.append(process)
            assert process.stdout.readline().strip() == "ready"
        node = shutil.which("node")
        if node:
            process = subprocess.Popen([node, str(vite)], cwd=frontend, stdout=subprocess.PIPE, text=True)
            processes.append(process)
            assert process.stdout.readline().strip() == "ready"
        for process in processes:
            (proc / str(process.pid)).symlink_to(Path('/proc') / str(process.pid))
        result = subprocess.run(["make", "stop"], cwd=root, capture_output=True, text=True, timeout=20)
        assert result.returncode == 0, result.stderr
        assert processes[0].wait(timeout=3) == -signal.SIGTERM
        assert processes[1].wait(timeout=3) == -signal.SIGTERM
        assert processes[2].poll() is None
        if node:
            assert processes[3].wait(timeout=3) == -signal.SIGTERM
        assert "Character Forge processes stopped." in result.stdout
        result = subprocess.run(["make", "stop"], cwd=root, capture_output=True, text=True, timeout=20)
        assert result.returncode == 0 and "No running" in result.stdout
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=3)
            process.stdout.close()

def test_identifies_only_expected_commands(tmp_path, monkeypatch):
    monkeypatch.setattr(stop_studio, "ROOT", tmp_path)
    backend = tmp_path / "backend"
    assert stop_studio.identify(backend, ["python", "-m", "app.worker"]) == "worker"
    assert stop_studio.identify(backend, ["python3.12", "-m", "uvicorn", "app.main:app", "--port", "8002"]) == "API"
    assert stop_studio.identify(tmp_path, ["python", "common/scripts/studio.py", "--with-worker"]) == "launcher"
    assert stop_studio.identify(tmp_path, ["python", "-m", "app.worker"]) is None
    assert stop_studio.identify(backend, ["python", "-m", "uvicorn", "other:app"]) is None
