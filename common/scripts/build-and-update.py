import argparse
import logging
import os
import subprocess
import sys
from pathlib import Path

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[2]
PYTHON = ROOT / ".venv" / "bin" / "python"
ENV_FILE = ROOT / ".env.local"

log = logging.getLogger(__name__)


def main() -> int:
    parser, args = initialize_parser()

    values = dotenv_values(args.env_file)
    host, port = get_host_and_port(parser, args, values)

    try:
        log.info("Starting build and update process...")
        subprocess.run(["npm", "ci"], cwd=ROOT / "frontend", check=True)
        subprocess.run(["npm", "run", "build"], cwd=ROOT / "frontend", check=True)
        log.info("Frontend build completed.")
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
        description="Build the frontend and start the backend."
    )
    parser.add_argument("--host", help="Host for the backend server")
    parser.add_argument("--port", "-p", type=int, help="Port for the backend server")
    parser.add_argument(
        "--env-file", help="Path to the environment file", default=str(ENV_FILE)
    )
    args = parser.parse_args()
    return parser, args


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    raise SystemExit(main())
