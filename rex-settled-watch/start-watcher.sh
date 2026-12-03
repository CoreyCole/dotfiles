#!/usr/bin/env bash
# Idempotent: start or stop rex-settled-watch without touching the rex server.
# Usage:
#   start-watcher.sh              # start if not already running
#   start-watcher.sh stop         # stop the watcher only
#   start-watcher.sh status       # print running or stopped
set -euo pipefail

STATE_DIR="${REX_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/rex}"
PID_FILE="$STATE_DIR/watcher.pid"
LOG_FILE="$STATE_DIR/watcher.log"
WATCHER="${REX_WATCH_BIN:-$HOME/.local/bin/rex-settled-watch}"

# Prefer the box path when that launcher convention is present.
if [[ ! -x "$WATCHER" && -x /home/box/bin/rex-settled-watch ]]; then
    WATCHER=/home/box/bin/rex-settled-watch
fi

is_running() {
    [[ -f "$PID_FILE" ]] || return 1
    local pid
    pid="$(cat "$PID_FILE")"
    [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null
}

cmd="${1:-start}"
case "$cmd" in
    stop)
        if is_running; then
            kill "$(cat "$PID_FILE")" 2>/dev/null || true
        fi
        rm -f "$PID_FILE"
        exit 0
        ;;
    status)
        if is_running; then
            echo "running pid=$(cat "$PID_FILE")"
            exit 0
        fi
        echo "stopped"
        exit 1
        ;;
    start|"")
        ;;
    *)
        echo "usage: $0 [start|stop|status]" >&2
        exit 2
        ;;
esac

if [[ ! -x "$WATCHER" ]]; then
    echo "rex-settled-watch not found or not executable: $WATCHER" >&2
    exit 1
fi

mkdir -p "$STATE_DIR"
if is_running; then
    exit 0
fi

nohup setsid "$WATCHER" >>"$LOG_FILE" 2>&1 </dev/null &
echo $! >"$PID_FILE"
