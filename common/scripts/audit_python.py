"""Audit every PyPI pin in uv.lock, including development and platform-only packages."""

import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import tomllib


ROOT = Path(__file__).resolve().parents[2]


def audit_failed(pins, report, exit_code):
    packages = report["dependencies"]
    audited = {(p["name"], p.get("version")) for p in packages if "skip_reason" not in p}
    if not pins or pins != audited:
        raise ValueError("pip-audit did not cover the locked package versions")

    findings = [(p, v) for p in packages for v in p["vulns"]]
    if exit_code != int(bool(findings)):
        raise RuntimeError(f"Unexpected pip-audit status {exit_code}")

    failed = False
    for package, advisory in findings:
        name, version = package["name"], package["version"]
        issue = advisory["id"]
        fixes = advisory["fix_versions"]
        # Character Forge does not use ImageMath. Revisit if that changes.
        if (name, version, issue) == ("pillow", "13.0.0", "CVE-2026-137940") and fixes == []:
            print(f"::warning::{name} {version} {issue} (ImageMath, no published fix)")
        else:
            failed = True
            print(f"::error::{name} {version} {issue} (fix versions: {fixes})")
    print(f"Audited {len(pins)} locked versions, {len(findings)} advisories")
    return failed


def main():
    with (ROOT / "uv.lock").open("rb") as stream:
        packages = tomllib.load(stream)["package"]
    pins = set()
    for package in packages:
        if package["source"] == {"virtual": "."}:
            continue
        if package["source"].get("registry") != "https://pypi.org/simple":
            raise ValueError(f"Review non-PyPI source for {package['name']}")
        pins.add((package["name"], package["version"]))

    # pip-audit's --locked mode does not read uv.lock. Supply exact pins
    # without invoking pip or installing the project's dependencies.
    with TemporaryDirectory() as temp:
        requirements = Path(temp) / "requirements.txt"
        requirements.write_text("".join(f"{n}=={v}\n" for n, v in sorted(pins)))
        result = subprocess.run(
            [
                "uvx", "--no-config", "pip-audit==2.10.1",
                "--strict", "--disable-pip", "--no-deps", "--cache-dir", temp,
                "--format", "json", "--desc", "off", "-r", str(requirements),
            ],
            stdout=subprocess.PIPE,
        )
    return audit_failed(pins, json.loads(result.stdout), result.returncode)


if __name__ == "__main__":
    raise SystemExit(main())
