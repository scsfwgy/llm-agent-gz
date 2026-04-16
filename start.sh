#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
BACKEND_VENV_DIR="$BACKEND_DIR/.venv"
BACKEND_PYTHON="$BACKEND_VENV_DIR/bin/python"
BACKEND_PORT=${WEB3PANEL_BACKEND_PORT:-8730}
FRONTEND_PORT=${WEB3PANEL_FRONTEND_PORT:-3410}
BACKEND_URL="http://127.0.0.1:${BACKEND_PORT}"
FRONTEND_URL="http://127.0.0.1:${FRONTEND_PORT}"
LOG_DIR="$ROOT_DIR/logs"
mkdir -p "$LOG_DIR"
BACKEND_PID_FILE="$LOG_DIR/llm-agent-gz-backend.pid"
FRONTEND_PID_FILE="$LOG_DIR/llm-agent-gz-frontend.pid"
BACKEND_LOG_FILE="$LOG_DIR/llm-agent-gz-backend.log"
FRONTEND_LOG_FILE="$LOG_DIR/llm-agent-gz-frontend.log"

usage() {
  echo "Usage: ./start.sh [start|stop|restart]" >&2
}

remove_pid_file() {
  local pid_file="$1"
  if [ -f "$pid_file" ]; then
    rm -f "$pid_file"
  fi
}

get_listening_pids_by_port() {
  local port="$1"
  lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true
}

stop_port_processes() {
  local port="$1"
  local name="$2"
  local pids
  pids="$(get_listening_pids_by_port "$port")"

  if [ -z "$pids" ]; then
    return 0
  fi

  echo "$name port $port is in use, stopping process(es): $pids"
  for pid in $pids; do
    kill "$pid" 2>/dev/null || true
  done

  for _ in $(seq 1 5); do
    if [ -z "$(get_listening_pids_by_port "$port")" ]; then
      return 0
    fi
    sleep 1
  done

  pids="$(get_listening_pids_by_port "$port")"
  if [ -n "$pids" ]; then
    echo "$name port $port is still in use, force stopping process(es): $pids"
    for pid in $pids; do
      kill -9 "$pid" 2>/dev/null || true
    done
  fi
}

stop_pid_from_file() {
  local pid_file="$1"
  local name="$2"

  if [ ! -f "$pid_file" ]; then
    echo "$name is already stopped"
    return 0
  fi

  local pid
  pid="$(cat "$pid_file")"

  if ! kill -0 "$pid" 2>/dev/null; then
    echo "$name has a stale pid file, removing it"
    remove_pid_file "$pid_file"
    return 0
  fi

  echo "Stopping $name (PID $pid)"
  kill "$pid" 2>/dev/null || true

  for _ in $(seq 1 5); do
    if ! kill -0 "$pid" 2>/dev/null; then
      remove_pid_file "$pid_file"
      return 0
    fi
    sleep 1
  done

  echo "Force stopping $name (PID $pid)"
  kill -9 "$pid" 2>/dev/null || true
  remove_pid_file "$pid_file"
}

wait_for_url() {
  local url="$1"
  local name="$2"
  local attempts=30

  for _ in $(seq 1 "$attempts"); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done

  echo "$name health check failed: $url" >&2
  return 1
}

ensure_backend_python() {
  if [ ! -x "$BACKEND_PYTHON" ]; then
    echo "Creating backend virtualenv"
    python3 -m venv "$BACKEND_VENV_DIR"
  fi

  echo "Installing backend dependencies"
  "$BACKEND_PYTHON" -m pip install -r "$BACKEND_DIR/requirements.txt"
}

start_services() {
  ensure_backend_python

  stop_pid_from_file "$BACKEND_PID_FILE" "Backend" || true
  stop_pid_from_file "$FRONTEND_PID_FILE" "Frontend" || true
  stop_port_processes "$BACKEND_PORT" "Backend"
  stop_port_processes "$FRONTEND_PORT" "Frontend"

  echo "Starting backend on ${BACKEND_URL}"
  (
    cd "$BACKEND_DIR"
    PYTHONPATH="$BACKEND_DIR" WEB3PANEL_PORT="$BACKEND_PORT" "$BACKEND_PYTHON" app.py >> "$BACKEND_LOG_FILE" 2>&1 &
    echo $! > "$BACKEND_PID_FILE"
  )

  wait_for_url "$BACKEND_URL/api/health" "Backend"

  echo "Starting frontend on ${FRONTEND_URL}"
  (
    cd "$ROOT_DIR"
    python3 -m http.server "$FRONTEND_PORT" --directory "$ROOT_DIR" >> "$FRONTEND_LOG_FILE" 2>&1 &
    echo $! > "$FRONTEND_PID_FILE"
  )

  echo "Backend log: $BACKEND_LOG_FILE"
  echo "Frontend log: $FRONTEND_LOG_FILE"
  echo "Open: ${FRONTEND_URL}/frontend/token-usage.html"
}

stop_services() {
  stop_pid_from_file "$BACKEND_PID_FILE" "Backend"
  stop_pid_from_file "$FRONTEND_PID_FILE" "Frontend"
}

COMMAND="${1:-start}"

case "$COMMAND" in
  start)
    start_services
    ;;
  stop)
    stop_services
    ;;
  restart)
    stop_services
    start_services
    ;;
  *)
    usage
    exit 1
    ;;
esac
