"""Assign a stable port to a linked worktree before its dependencies exist."""

import errno
import fcntl
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

PORT_LINE = re.compile(r"^\s*(?:export\s+)?CHARFORGE_DEFAULT_PORT\s*=")
PORT_VALUE = re.compile(
    r"^\s*(?:export\s+)?CHARFORGE_DEFAULT_PORT\s*=\s*['\"]?(\d+)['\"]?\s*(?:#.*)?$"
)


def configured_port(path):
    try:
        lines = path.read_text().splitlines()
    except FileNotFoundError:
        return None
    port = None
    for line in lines:
        if PORT_LINE.match(line):
            match = PORT_VALUE.match(line)
            port = int(match.group(1)) if match else None
    return port


def atomic_write(path, data, mode=0o600):
    fd, name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "w") as output:
            os.fchmod(output.fileno(), mode)
            output.write(data)
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def port_available(port):
    # Bind wildcards to detect listeners on any local IPv4 or IPv6 address.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as ipv4:
        try:
            ipv4.bind(("0.0.0.0", port))
        except OSError:
            return False
        if not socket.has_ipv6:
            return True
        try:
            with socket.socket(socket.AF_INET6, socket.SOCK_STREAM) as ipv6:
                ipv6.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
                ipv6.bind(("::", port))
        except OSError as error:
            return error.errno in (
                errno.EAFNOSUPPORT,
                errno.EADDRNOTAVAIL,
                errno.EPROTONOSUPPORT,
            )
        return True


def assign(root, source):
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=root)

    common = Path(
        os.fsdecode(
            git("rev-parse", "--path-format=absolute", "--git-common-dir")
        ).rstrip("\n")
    )
    registry = common / "character-forge-worktree-ports.json"
    with (common / "character-forge-worktree-ports.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        output = git("worktree", "list", "--porcelain", "-z")
        paths = {
            os.fsdecode(field[9:])
            for field in output.split(b"\0")
            if field.startswith(b"worktree ")
        }
        root = str(root)
        if root not in paths:
            raise RuntimeError("current worktree is not registered with Git")
        try:
            allocations = json.loads(registry.read_text())
        except FileNotFoundError:
            allocations = {}
        if not isinstance(allocations, dict) or any(
            not isinstance(path, str) or type(port) is not int or not 1 <= port <= 65535
            for path, port in allocations.items()
        ):
            raise ValueError("invalid worktree port registry")
        allocations = {
            path: port for path, port in allocations.items() if path in paths
        }
        if root in allocations:
            atomic_write(registry, json.dumps(allocations, indent=2) + "\n")
            return allocations[root]

        env_file = Path(root) / ".env.local"
        if env_file.is_symlink():
            raise ValueError(".env.local is a symlink; refusing to change its target")
        used = set(allocations.values())
        for path in paths | {str(source)}:
            if path != root:
                port = configured_port(Path(path) / ".env.local")
                if port is not None:
                    used.add(port)
        # A checkout with no configured port uses the launcher's default.
        used.add(8000)
        for port in range(8001, 65536):
            if port in used:
                continue
            if port_available(port):
                break
        else:
            raise RuntimeError("no available port found")

        try:
            content = env_file.read_text()
            mode = env_file.stat().st_mode & 0o777
        except FileNotFoundError:
            content, mode = "", 0o600
        lines = [
            line
            for line in content.splitlines(keepends=True)
            if not PORT_LINE.match(line)
        ]
        content = "".join(lines)
        if content and not content.endswith(("\n", "\r")):
            content += "\n"
        atomic_write(env_file, content + f"CHARFORGE_DEFAULT_PORT={port}\n", mode)
        allocations[root] = port
        atomic_write(registry, json.dumps(allocations, indent=2) + "\n")
        return port


if __name__ == "__main__":
    try:
        selected = assign(Path(sys.argv[1]), Path(sys.argv[2]))
        print(f"Reserved worktree port: {selected}", file=sys.stderr)
    except (
        IndexError,
        OSError,
        ValueError,
        RuntimeError,
        subprocess.SubprocessError,
    ) as error:
        print(f"Worktree port assignment failed: {error}", file=sys.stderr)
        sys.exit(1)
