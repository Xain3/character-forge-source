"""Run backend (pytest) and/or frontend (vitest) tests.

Examples:
    run_test.py -a
    run_test.py --backend --pytest-args "-k lifecycle -x"
    run_test.py --frontend --vitest-args "-t size"
    run_test.py --backend
    run_test.py --frontend
    run_test.py backend/tests/test_studio.py frontend/src/shared/SizeControl.test.tsx
    run_test.py frontend/src/shared/SizeControl.tsx backend/app/service.py
"""

import argparse
import platform
import shlex
import shutil
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
VENV_PYTHON = ROOT / ".venv" / "bin" / "python"
PYTHON = str(VENV_PYTHON) if VENV_PYTHON.exists() else sys.executable

PYTHON_EXTENSIONS = {".py"}
FRONTEND_EXTENSIONS = {".ts", ".tsx", ".js", ".jsx", ".json", ".css"}
FRONTEND_TEST_MARKERS = (".test.", ".spec.")


def is_backend_test(path: Path) -> bool:
    return path.name.startswith("test_") or path.name.endswith("_test.py")


def is_frontend_test(path: Path) -> bool:
    return any(marker in path.name for marker in FRONTEND_TEST_MARKERS)


def resolve(raw: str) -> Path:
    path = Path(raw)
    if not path.is_absolute():
        cwd_path = (Path.cwd() / path).resolve()
        path = cwd_path if cwd_path.exists() else (ROOT / path).resolve()
    return path


def group_by_extension(files: list[Path]) -> dict[str, list[Path]]:
    groups: dict[str, list[Path]] = defaultdict(list)
    for file in files:
        groups[file.suffix.lower()].append(file)
    return groups


def backend_command(files: list[Path]) -> list[str] | None:
    """Pytest for test files; source files map to matching test_<stem>.py files."""
    targets: list[str] = []
    for file in files:
        if is_backend_test(file):
            targets.append(str(file))
            continue
        matches = sorted((BACKEND / "tests").glob(f"test_{file.stem}*.py"))
        if matches:
            targets.extend(str(m) for m in matches)
        else:
            print(
                f"No dedicated backend tests for {file}; running the full backend suite."
            )
            return [PYTHON, "-m", "pytest", "-q"]
    return [PYTHON, "-m", "pytest", "-q", *dict.fromkeys(targets)] if targets else None


def frontend_commands(files: list[Path]) -> list[list[str]]:
    tests = [str(f) for f in files if is_frontend_test(f)]
    sources = [str(f) for f in files if not is_frontend_test(f)]
    commands = []
    if tests:
        commands.append(["npm", "test", "--", *tests])
    if sources:
        commands.append(["npx", "vitest", "related", "--run", *sources])
    return commands


def plan(files: list[Path]) -> list[tuple[str, list[str], Path]]:
    """Group files by extension, then route each group to a test runner."""
    steps: list[tuple[str, list[str], Path]] = []
    backend_files: list[Path] = []
    frontend_files: list[Path] = []
    for ext, group in group_by_extension(files).items():
        if ext in PYTHON_EXTENSIONS:
            backend_files += group
        elif ext in FRONTEND_EXTENSIONS:
            frontend_files += group
        else:
            print(
                f"Skipping unsupported file type {ext or '(none)'}: {', '.join(map(str, group))}"
            )
    if backend_files:
        command = backend_command(backend_files)
        if command:
            steps.append(("backend", command, BACKEND))
    for command in frontend_commands(frontend_files):
        steps.append(("frontend", command, FRONTEND))
    return steps


def with_extra_args(
    steps: list[tuple[str, list[str], Path]],
    pytest_args: list[str],
    vitest_args: list[str],
) -> list[tuple[str, list[str], Path]]:
    result = []
    for name, command, cwd in steps:
        extra = pytest_args if name == "backend" else vitest_args
        if extra and command[:2] == ["npm", "test"] and "--" not in command:
            command = [*command, "--"]
        result.append((name, [*command, *extra], cwd))
    return result


def parse_args(parser: argparse.ArgumentParser, argv: list[str]) -> argparse.Namespace:
    """Keep runner options beginning with '-' as values to their wrapper options."""
    wrapper_options = {
        "-h",
        "--help",
        "-a",
        "--all",
        "--backend",
        "--frontend",
        "--pytest-args",
        "--vitest-args",
    }
    normalized = []
    index = 0
    while index < len(argv):
        argument = argv[index]
        if argument in {"--pytest-args", "--vitest-args"} and index + 1 < len(argv):
            following = argv[index + 1]
            if following not in wrapper_options:
                normalized.append(f"{argument}={following}")
                index += 2
                continue
        normalized.append(argument)
        index += 1
    return parser.parse_args(normalized)


def check_frontend_tools(command: list[str]) -> bool:
    runner = shutil.which(command[0])
    node = shutil.which("node")
    is_wsl = (
        sys.platform.startswith("linux") and "microsoft" in platform.release().lower()
    )
    windows_runner = (
        is_wsl
        and runner
        and (
            Path(runner).suffix.lower() in {".exe", ".cmd", ".bat"}
            or (Path(runner).parent / "node.exe").is_file()
        )
    )
    if runner and node and not windows_runner:
        return True

    if windows_runner:
        print(
            f"Frontend tests cannot use Windows {command[0]} in WSL: {runner}",
            file=sys.stderr,
        )
    elif not runner:
        print(f"Frontend tests require {command[0]} on PATH.", file=sys.stderr)
    else:
        print("Frontend tests require Node.js on PATH.", file=sys.stderr)
    print(
        "Install or activate Node.js 20.19+ in this shell, then retry. "
        'For nvm: export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"; '
        '. "$NVM_DIR/nvm.sh"; nvm use 20.19.6 '
        "(or another installed compatible version).",
        file=sys.stderr,
    )
    return False


def run(steps: list[tuple[str, list[str], Path]]) -> int:
    failed = []
    for name, command, cwd in steps:
        print(f"\n==> {name}: {' '.join(command)}", flush=True)
        if name == "frontend" and not check_frontend_tools(command):
            failed.append(name)
            continue
        if subprocess.run(command, check=False, cwd=cwd).returncode != 0:
            failed.append(name)
    if failed:
        print(f"\nFailed: {', '.join(failed)}")
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run frontend and backend tests.")
    parser.add_argument(
        "-a", "--all", action="store_true", help="run backend and frontend suites"
    )
    parser.add_argument(
        "--backend", action="store_true", help="run the full backend suite"
    )
    parser.add_argument(
        "--frontend", action="store_true", help="run the full frontend suite"
    )
    parser.add_argument(
        "files", nargs="*", metavar="FILE", help="run tests for specific files"
    )
    parser.add_argument(
        "--pytest-args",
        default="",
        metavar="ARGS",
        help='extra pytest arguments, e.g. "-k name -x"',
    )
    parser.add_argument(
        "--vitest-args",
        default="",
        metavar="ARGS",
        help='extra vitest arguments, e.g. "-t name"',
    )
    args = parse_args(parser, sys.argv[1:] if argv is None else argv)
    if not (args.all or args.backend or args.frontend or args.files):
        args.all = True

    steps: list[tuple[str, list[str], Path]] = []
    if args.all or args.backend:
        steps.append(("backend", [PYTHON, "-m", "pytest", "-q"], BACKEND))
    if args.all or args.frontend:
        steps.append(("frontend", ["npm", "test"], FRONTEND))
    if args.files:
        files = [resolve(f) for f in args.files if f.strip()]
        missing = [str(f) for f in files if not f.exists()]
        if missing:
            parser.error(f"files not found: {', '.join(missing)}")
        steps += plan(files)
    return run(
        with_extra_args(
            steps, shlex.split(args.pytest_args), shlex.split(args.vitest_args)
        )
    )


if __name__ == "__main__":
    sys.exit(main())
