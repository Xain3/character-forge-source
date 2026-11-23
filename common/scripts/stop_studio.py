import os
import re
import select
import signal
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROC = Path("/proc")
TIMEOUT = 15


def identify(cwd, args):
    if not args:
        return None
    executable = Path(args[0]).name
    python = re.fullmatch(r"python(?:\d+(?:\.\d+)*)?", executable)
    if cwd == ROOT / "backend" and python:
        if args[1:3] == ["-m", "app.worker"]:
            return "worker"
        if args[1:4] == ["-m", "uvicorn", "app.main:app"]:
            return "API"
    if cwd == ROOT and python and len(args) > 1:
        if (cwd / args[1]).resolve() == ROOT / "common/scripts/studio.py":
            return "launcher"
    if cwd == ROOT / "frontend" and executable in ("node", "nodejs") and len(args) > 1:
        if (cwd / args[1]).resolve() == (ROOT / "frontend/node_modules/.bin/vite").resolve():
            return "frontend development server"
    return None


def process_details(pid):
    path = PROC / str(pid)
    if path.stat().st_uid != os.getuid():
        return None
    args = os.fsdecode((path / "cmdline").read_bytes()).split("\0")
    if args and args[-1] == "":
        args.pop()
    if len(args) < 2:
        return None
    executable = Path(args[0]).name
    candidate = (
        re.fullmatch(r"python(?:\d+(?:\.\d+)*)?", executable)
        and (args[1:3] == ["-m", "app.worker"]
             or args[1:4] == ["-m", "uvicorn", "app.main:app"]
             or args[1].endswith("common/scripts/studio.py"))
        or executable in ("node", "nodejs") and Path(args[1]).name in ("vite", "vite.js")
    )
    if not candidate:
        return None
    cwd = (path / "cwd").resolve(strict=True)
    return identify(cwd, args)


def main():
    if not PROC.is_dir() or not hasattr(os, "pidfd_open") or not hasattr(signal, "pidfd_send_signal"):
        print("Stopping the studio requires Linux /proc and pidfd support.", file=sys.stderr)
        return 1
    handles = []
    try:
        for path in PROC.iterdir():
            if not path.name.isdecimal() or int(path.name) == os.getpid():
                continue
            pid = int(path.name)
            try:
                role = process_details(pid)
                if role is None:
                    continue
                fd = os.pidfd_open(pid)
                try:
                    if process_details(pid) != role:
                        os.close(fd)
                        continue
                except (FileNotFoundError, ProcessLookupError):
                    os.close(fd)
                    continue
                handles.append((pid, fd, role))
            except (FileNotFoundError, ProcessLookupError):
                continue
            except PermissionError as error:
                print(f"Cannot inspect process {pid}: {error}", file=sys.stderr)
                return 1
        if not handles:
            print("No running Character Forge processes found for this checkout.")
            return 0
        for pid, fd, role in handles:
            try:
                signal.pidfd_send_signal(fd, signal.SIGTERM)
                print(f"Stopping {role} (PID {pid}).")
            except ProcessLookupError:
                pass
        poller = select.poll()
        for _, fd, _ in handles:
            poller.register(fd, select.POLLIN)
        remaining = {fd for _, fd, _ in handles}
        deadline = time.monotonic() + TIMEOUT
        while remaining:
            timeout = max(0, int((deadline - time.monotonic()) * 1000))
            for fd, _ in poller.poll(timeout):
                remaining.discard(fd)
                poller.unregister(fd)
            if remaining and time.monotonic() >= deadline:
                for pid, fd, role in handles:
                    if fd in remaining:
                        print(f"{role} (PID {pid}) did not stop after {TIMEOUT} seconds.", file=sys.stderr)
                return 1
        print("Character Forge processes stopped.")
        return 0
    except OSError as error:
        print(f"Unable to stop Character Forge: {error}", file=sys.stderr)
        return 1
    finally:
        for _, fd, _ in handles:
            os.close(fd)


if __name__ == "__main__":
    raise SystemExit(main())
