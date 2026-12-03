#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd -- "$DESKTOP_ROOT/.." && pwd)"
PYTHON="${DESKTOP_PYTHON:-$REPO_ROOT/.venv/bin/python}"

if [[ ! -x "$PYTHON" ]]; then
  printf 'Python executable not found or not executable: %s\n' "$PYTHON" >&2
  printf 'Set DESKTOP_PYTHON to a Python environment with the desktop runtime dependencies.\n' >&2
  exit 1
fi
if [[ ! -f "$REPO_ROOT/skills/ppt-master/scripts/desktop_backend.py" ]]; then
  printf 'PPT Master backend was not found under the repository root.\n' >&2
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  printf 'npm is required to run the desktop Vite preview.\n' >&2
  exit 1
fi
preview_port="${DESKTOP_PREVIEW_PORT:-1420}"
if [[ ! "$preview_port" =~ ^[0-9]{1,5}$ ]] || (( preview_port < 1 || preview_port > 65535 )); then
  printf 'DESKTOP_PREVIEW_PORT must be a TCP port from 1 to 65535.\n' >&2
  exit 1
fi

backend_pid=''
frontend_pid=''

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  for pid in "$frontend_pid" "$backend_pid"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  for pid in "$frontend_pid" "$backend_pid"; do
    if [[ -n "$pid" ]]; then
      wait "$pid" 2>/dev/null || true
    fi
  done
  exit "$status"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

PPT_MASTER_SKILL_DIR="$REPO_ROOT/skills/ppt-master" \
  "$PYTHON" "$REPO_ROOT/skills/ppt-master/scripts/desktop_backend.py" --serve &
backend_pid=$!

npm --prefix "$DESKTOP_ROOT" run dev -- --port "$preview_port" &
frontend_pid=$!

if (( BASH_VERSINFO[0] >= 4 )); then
  wait -n "$frontend_pid" "$backend_pid"
else
  while kill -0 "$frontend_pid" 2>/dev/null && kill -0 "$backend_pid" 2>/dev/null; do
    sleep 0.5
  done
  if ! kill -0 "$frontend_pid" 2>/dev/null; then
    wait "$frontend_pid"
  else
    wait "$backend_pid"
  fi
fi
