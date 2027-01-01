import argparse
import logging
import os
import signal
import socket
import subprocess
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[2]
PYTHON = ROOT / ".venv" / "bin" / "python"
ENV_FILE = ROOT / ".env.local"

log = logging.getLogger(__name__)


def main() -> int:
    parser, args = initialize_parser()

    values = dotenv_values(args.env_file)
    host, port = get_host_and_port(parser, args, values)
    # Both launcher paths pass the actual bind choice, overriding inherited settings.
    if host == "localhost":
        host = "127.0.0.1"
    os.environ["_CHARFORGE_LAUNCHER_BIND"] = host
    developer_mode = args.developer_mode
    if developer_mode is not None:
        os.environ["CHARFORGE_DEVELOPER_MODE"] = "true" if developer_mode else "false"
    elif "CHARFORGE_DEVELOPER_MODE" not in os.environ and values.get("CHARFORGE_DEVELOPER_MODE") is not None:
        os.environ["CHARFORGE_DEVELOPER_MODE"] = values["CHARFORGE_DEVELOPER_MODE"]

    try:
        if not args.skip_build:
            log.info("Starting build and update process...")
            subprocess.run(["npm", "ci"], cwd=ROOT / "frontend", check=True)
            subprocess.run(["npm", "run", "build"], cwd=ROOT / "frontend", check=True)
            log.info("Frontend build completed.")
        if args.with_worker:
            env = {**{key: value for key, value in values.items() if value is not None}, **os.environ}
            env["PYTHONUNBUFFERED"] = "1"
            return supervise(host, port, env)
        subprocess.run(
            [str(PYTHON), "-m", "alembic", "upgrade", "head"],
            cwd=ROOT / "backend",
            check=True,
        )
        log.info("Database migration completed.")
        os.chdir(ROOT / "backend")
        log.info("Starting backend server...")
        os.execv(
            str(PYTHON),
            [
                str(PYTHON),
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                host,
                "--port",
                port,
            ],
        )
    except subprocess.CalledProcessError as error:
        log.error(f"Command failed with exit code {error.returncode}: {error.cmd}")
        return error.returncode if error.returncode > 0 else 128 - error.returncode
    except OSError as error:
        log.error(f"Unable to start build or backend: {error}")
        return 1
    except KeyboardInterrupt:
        return 130


class ShutdownRequested(Exception):
    def __init__(self, signum):
        self.signum = signum


def supervise(host, port, env):
    children = []
    previous_handlers = {}

    def shutdown(signum, _frame):
        raise ShutdownRequested(signum)

    try:
        for signum in (signal.SIGINT, signal.SIGTERM):
            previous_handlers[signum] = signal.signal(signum, shutdown)
        # Do not let an already-running API pass the new server's readiness check.
        family = socket.AF_INET6 if ":" in host else socket.AF_INET
        with socket.create_server((host, int(port)), family=family):
            pass
        migration = subprocess.Popen(
            [str(PYTHON), "-m", "alembic", "upgrade", "head"],
            cwd=ROOT / "backend", env=env,
        )
        children.append(migration)
        code = migration.wait()
        if code:
            log.error("Database migration failed with exit code %s.", code)
            return code if code > 0 else 128 - code
        server = subprocess.Popen(
            [str(PYTHON), "-m", "uvicorn", "app.main:app", "--host", host, "--port", port],
            cwd=ROOT / "backend", env=env,
        )
        children.append(server)
        wait_for_server(server, host, port)
        worker = subprocess.Popen(
            [str(PYTHON), "-m", "app.worker"], cwd=ROOT / "backend", env=env,
        )
        children.append(worker)
        log.info("API started; worker launched. Press Ctrl+C to stop both.")
        while True:
            for name, process in (("API", server), ("worker", worker)):
                code = process.poll()
                if code is not None:
                    log.error("%s exited with code %s; stopping the studio.", name, code)
                    return code if code > 0 else (128 - code if code < 0 else 1)
            time.sleep(0.2)
    except ShutdownRequested as error:
        log.info("Stopping the studio...")
        return 128 + error.signum
    except (OSError, RuntimeError) as error:
        log.error("Unable to start the studio: %s", error)
        return 1
    finally:
        for signum in previous_handlers:
            signal.signal(signum, signal.SIG_IGN)
        for process in reversed(children):
            if process.poll() is None:
                process.terminate()
        for process in reversed(children):
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                log.warning("Process %s did not stop; killing it.", process.pid)
                process.kill()
                process.wait()
        for signum, handler in previous_handlers.items():
            signal.signal(signum, handler)


def wait_for_server(server, host, port):
    connect_host = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(host, host)
    if ":" in connect_host:
        connect_host = f"[{connect_host}]"
    opener = build_opener(ProxyHandler({}))
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if server.poll() is not None:
            raise RuntimeError(f"API exited before becoming ready (code {server.returncode}).")
        try:
            with opener.open(f"http://{connect_host}:{port}/api/health", timeout=1) as response:
                if response.status == 200:
                    return
        except (URLError, TimeoutError):
            pass
        time.sleep(0.2)
    raise RuntimeError("API did not become ready within 30 seconds; worker was not started.")


def get_host_and_port(parser, args, values):
    defaults = {
        name: os.environ.get(name, values.get(name)) or ""
        for name in ("CHARFORGE_DEFAULT_HOST", "CHARFORGE_DEFAULT_PORT")
    }
    for name, value in defaults.items():
        if "\n" in value or "\r" in value:
            parser.error(f"{name} must not contain a newline")
    host = (
        args.host if args.host is not None else defaults["CHARFORGE_DEFAULT_HOST"]
    ) or "127.0.0.1"
    port = str(
        (args.port if args.port is not None else defaults["CHARFORGE_DEFAULT_PORT"])
        or "8000"
    )
    return host, port


def initialize_parser():
    parser = argparse.ArgumentParser(
        description="Build and launch Character Forge, optionally supervising the API and worker together."
    )
    parser.add_argument("--host", help="Host for the backend server")
    parser.add_argument("--port", "-p", type=int, help="Port for the backend server")
    parser.add_argument(
        "--env-file", help="Path to the environment file", default=str(ENV_FILE)
    )
    parser.add_argument("--with-worker", action="store_true", help="Supervise the API and worker together")
    parser.add_argument("--skip-build", action="store_true", help="Use the existing frontend build")
    developer_mode = parser.add_mutually_exclusive_group()
    developer_mode.add_argument(
        "--developer-mode", dest="developer_mode", action="store_true",
        help="Enable developer mode for the backend",
    )
    developer_mode.add_argument(
        "--no-developer-mode", dest="developer_mode", action="store_false",
        help="Disable developer mode for the backend",
    )
    parser.set_defaults(developer_mode=None)
    args = parser.parse_args()
    return parser, args


if __name__ == "__main__":
    from uvicorn.logging import DefaultFormatter

    handler = logging.StreamHandler()
    handler.setFormatter(DefaultFormatter("%(levelprefix)s %(message)s"))
    logging.basicConfig(level=logging.INFO, handlers=[handler])
    raise SystemExit(main())
