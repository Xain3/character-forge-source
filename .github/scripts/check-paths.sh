#!/usr/bin/env bash
set -euo pipefail

# Pushes to main, scheduled checks and manual runs cover both stacks.
frontend=true
backend=true
dependency=none

if [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
  base=$(git merge-base "$BASE" "$HEAD_SHA")
  git diff --no-renames --name-only -z "$base" "$HEAD_SHA" > "$RUNNER_TEMP/paths"
  frontend=false
  backend=false
  npm_only=true
  python_only=true
  while IFS= read -r -d '' path; do
    case "$path" in
      frontend/package.json|frontend/package-lock.json) python_only=false ;;
      pyproject.toml|uv.lock) npm_only=false ;;
      *) npm_only=false; python_only=false ;;
    esac
    case "$path" in
      docs/*|*.md) continue ;;
      frontend/*|common/scripts/test_frontend_startup.sh) frontend=true ;;
      backend/app/main.py) frontend=true; backend=true ;;
      backend/*|common/scripts/test_startup.sh) backend=true ;;
      *) frontend=true; backend=true ;;
    esac
  done < "$RUNNER_TEMP/paths"

  if [[ "$PR_AUTHOR" == 'dependabot[bot]' && -s "$RUNNER_TEMP/paths" ]]; then
    if [[ "$npm_only" == true ]]; then
      dependency=npm
    elif [[ "$python_only" == true ]]; then
      dependency=python
      frontend=false
    fi
  fi
fi

{
  echo "frontend=$frontend"
  echo "backend=$backend"
  echo "dependency=$dependency"
} >> "$GITHUB_OUTPUT"
