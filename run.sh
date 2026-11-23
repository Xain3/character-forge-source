#!/bin/bash
set -e
set -o pipefail

# If no virtual environment is active, use the project environment when available.
# Otherwise, rely on the system Python.
if [ -z "$VIRTUAL_ENV" ] && [ -f .venv/bin/activate ]; then
  source .venv/bin/activate
fi

# If python is not found either in the virtual environment or the system, exit with an error.
if ! command -v python &> /dev/null; then
  echo "Error: Python is not installed or not found in PATH."
  exit 1
fi

cd backend
exec python -m app.worker
