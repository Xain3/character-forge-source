#!/usr/bin/env bash
set -euo pipefail

export DATA_DIR="$(mktemp -d)"
log_file="$DATA_DIR/startup.log"
port="$(.venv/bin/python -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')"
.venv/bin/python common/scripts/studio.py --skip-build --env-file /dev/null \
  --host 127.0.0.1 --port "$port" >"$log_file" 2>&1 &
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
  if curl --silent --fail "http://127.0.0.1:$port/api/health" >/dev/null; then
    break
  fi
  if [ "$attempt" -eq 40 ]; then
    echo 'API did not become ready in time.' >&2
    exit 1
  fi
  sleep 1
done

chrome="${CHROME_BIN:-google-chrome}"
timeout 30 "$chrome" --headless --no-sandbox --disable-gpu \
  --user-data-dir="$DATA_DIR/chrome" --virtual-time-budget=10000 --dump-dom \
  "http://127.0.0.1:$port/" >"$DATA_DIR/page.html" 2>"$DATA_DIR/chrome.log" || {
    cat "$DATA_DIR/chrome.log" >&2
    exit 1
  }
if ! grep -q 'class="side-head-title"' "$DATA_DIR/page.html"; then
  echo 'The frontend workspace did not render.' >&2
  cat "$DATA_DIR/page.html" >&2
  cat "$DATA_DIR/chrome.log" >&2
  exit 1
fi
echo 'Production frontend workspace rendered successfully.'
