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
chrome_path="$(command -v "$chrome" || true)"
if [ -z "$chrome_path" ]; then
  echo "Chrome executable not found: $chrome" >&2
  exit 1
fi
echo "Chrome executable: $chrome_path"
if ! chrome_version="$(timeout --verbose 10 "$chrome" --version 2>&1)"; then
  echo "Unable to determine Chrome version: $chrome_version" >&2
else
  echo "Chrome version: $chrome_version"
fi

chrome_started=$SECONDS
if timeout --verbose 30 "$chrome" --headless --no-sandbox --disable-gpu \
  --user-data-dir="$DATA_DIR/chrome" --virtual-time-budget=10000 --dump-dom \
  "http://127.0.0.1:$port/" >"$DATA_DIR/page.html" 2>"$DATA_DIR/chrome.log"; then
  chrome_status=0
else
  chrome_status=$?
  chrome_elapsed=$((SECONDS - chrome_started))
  echo "Chrome smoke test failed with status $chrome_status after ${chrome_elapsed}s." >&2
  if [ "$chrome_status" -eq 124 ]; then
    echo 'Chrome returned 124, the timeout status; check stderr for whether timeout sent a signal.' >&2
  fi
  echo 'Chrome stderr:' >&2
  cat "$DATA_DIR/chrome.log" >&2
  if [ -s "$DATA_DIR/page.html" ]; then
    echo 'Partial page output (first 4096 bytes):' >&2
    head -c 4096 "$DATA_DIR/page.html" >&2
    echo >&2
  fi
  exit "$chrome_status"
fi
if ! grep -q 'class="side-head-title"' "$DATA_DIR/page.html"; then
  echo 'The frontend workspace did not render.' >&2
  echo 'Chrome stdout:' >&2
  cat "$DATA_DIR/page.html" >&2
  echo 'Chrome stderr:' >&2
  cat "$DATA_DIR/chrome.log" >&2
  exit 1
fi
echo "Production frontend workspace rendered successfully in $((SECONDS - chrome_started))s."
