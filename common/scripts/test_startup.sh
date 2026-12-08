#!/usr/bin/env bash
set -euo pipefail

export DATA_DIR="$(mktemp -d)"
log_file="$DATA_DIR/startup.log"
port="$(.venv/bin/python -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')"
.venv/bin/python common/scripts/studio.py --with-worker --skip-build \
  --env-file /dev/null --host 127.0.0.1 --port "$port" >"$log_file" 2>&1 &
launcher=$!
cleanup() {
  kill "$launcher" 2>/dev/null || true
  wait "$launcher" 2>/dev/null || true
  cat "$log_file"
  rm -rf "$DATA_DIR"
}
trap cleanup EXIT

for attempt in {1..40}; do
  kill -0 "$launcher" || exit 1
  if curl --silent --fail "http://127.0.0.1:$port/api/health" >/dev/null \
    && [ -f "$DATA_DIR/worker.lock" ] \
    && ! flock -n "$DATA_DIR/worker.lock" true; then
    sleep 2
    kill -0 "$launcher"
    exit 0
  fi
  sleep 1
done
echo 'API and worker did not become ready in time.' >&2
exit 1
