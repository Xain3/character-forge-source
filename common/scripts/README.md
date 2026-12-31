# Development and runtime scripts

`studio.py` supervises migrations, the API, and optionally the worker; `stop_studio.py` stops this checkout's processes. `run_test.py` dispatches backend and frontend tests. The remaining scripts support worktree setup, port assignment, and startup checks.

Prefer the root `make` targets when they cover a task; see the [project README](../../README.md) and [repository guidance](../../AGENTS.md) for usage.

## Security checks

The [security workflow](../../.github/workflows/security.yml) runs on pull
requests (including documentation changes), pushes to main, Monday mornings
and manual dispatch. Run these checks from the repository root with
Python 3.12+, uv and Node.js installed.

```bash
uv lock --check
python3 common/scripts/audit_python.py
(cd frontend && npm audit --include=dev --audit-level=low)
```

The Python check audits every locked PyPI version. The sole warning exception
is [CVE-2026-137940](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9)
on Pillow 13.0.0 while pip-audit lists no fix. Remove the exception before
using ImageMath or when updating Pillow. Other findings and incomplete
reports fail the check.

Gitleaks scans fetched Git history with redaction. To reproduce it, use a
fresh full clone and the command in the workflow. When upgrading Gitleaks,
verify the Linux x64 archive against the upstream release checksum and
update both the version and digest. Review the pip-audit version separately.

[Dependabot](../../.github/dependabot.yml) checks weekly for GitHub Actions,
uv and npm updates. It groups action updates and batches minor and patch
updates separately by package manager. Major Python and npm updates stay
individual. Security update PRs are independent of this weekly schedule.
