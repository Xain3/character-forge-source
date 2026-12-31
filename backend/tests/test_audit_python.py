from pathlib import Path
from runpy import run_path

import pytest


SCRIPT = Path(__file__).resolve().parents[2] / "common/scripts/audit_python.py"
audit_failed = run_path(str(SCRIPT))["audit_failed"]
PINS = {("pillow", "13.0.0")}
ADVISORY = {"id": "CVE-2026-137940", "fix_versions": []}


def report(*vulns, version="13.0.0"):
    return {"dependencies": [{"name": "pillow", "version": version, "vulns": vulns}]}


def test_clean_audit_and_unpatched_imagemath_warning(capsys):
    assert not audit_failed(PINS, report(), 0)
    assert not audit_failed(PINS, report(ADVISORY), 1)
    assert "::warning::pillow 13.0.0 CVE-2026-137940" in capsys.readouterr().out


def test_warning_does_not_hide_new_findings_or_fixes():
    assert audit_failed(PINS, report(ADVISORY, {"id": "other", "fix_versions": []}), 1)
    assert audit_failed(PINS, report({**ADVISORY, "fix_versions": ["13.1.0"]}), 1)
    assert audit_failed({("pillow", "13.0.1")}, report(ADVISORY, version="13.0.1"), 1)


def test_incomplete_or_failed_audit_cannot_pass():
    with pytest.raises(ValueError):
        audit_failed(PINS | {("other", "1")}, report(), 0)
    with pytest.raises(RuntimeError):
        audit_failed(PINS, report(), 1)
