#!/bin/sh

set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)

for command in uv npm; do
    if ! command -v "$command" >/dev/null 2>&1; then
        printf 'Cannot set up this worktree: %s is not installed or not on PATH.\n' "$command" >&2
        exit 1
    fi
done

# Remove old links themselves, never their targets, before installing locally.
if [ -L "$root/.venv" ]; then
    rm "$root/.venv"
fi
UV_PROJECT_ENVIRONMENT="$root/.venv" uv sync --locked --project "$root"

if [ -L "$root/frontend/node_modules" ]; then
    rm "$root/frontend/node_modules"
fi
npm --prefix "$root/frontend" ci
