#!/usr/bin/env bash
# Idempotent installer for rex-settled-watch.
# Installs the watcher script, creates the profile directory, and either
# installs a systemd --user unit or prints how to run the watcher without
# systemd. Never starts or restarts the rex server. Never writes or prints
# webhook profiles.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
PREFIX="${PREFIX:-$HOME/.local}"
BIN_DIR="${BIN_DIR:-$PREFIX/bin}"
STATE_DIR="${REX_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/rex}"
PROFILE_DIR="${REX_WATCH_PROFILE_DIR:-$HOME/.config/grok-bot/pi-webhooks}"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT_NAME="rex-settled-watch.service"
SCRIPT_SRC="$ROOT/rex-settled-watch"
UNIT_SRC="$ROOT/rex-settled-watch.service"
START_SRC="$ROOT/start-watcher.sh"

log() { printf '%s\n' "$*"; }

if [[ ! -f "$SCRIPT_SRC" ]]; then
    echo "missing $SCRIPT_SRC" >&2
    exit 1
fi

detect_rex_bin() {
    if [[ -n "${REX_BIN:-}" && -x "$REX_BIN" ]]; then
        printf '%s' "$REX_BIN"
        return
    fi
    if [[ -x /home/box/.local/bin/rex ]]; then
        printf '%s' /home/box/.local/bin/rex
        return
    fi
    if [[ -x /usr/bin/rex ]]; then
        printf '%s' /usr/bin/rex
        return
    fi
    if command -v rex >/dev/null 2>&1; then
        command -v rex
        return
    fi
    return 1
}

detect_rex_server() {
    if [[ -n "${REX_SERVER:-}" ]]; then
        printf '%s' "$REX_SERVER"
        return
    fi
    local uid runtime
    uid="$(id -u)"
    runtime="${XDG_RUNTIME_DIR:-/run/user/$uid}"
    if [[ -S "$runtime/rex/server.sock" ]]; then
        printf 'unix://%s' "$runtime/rex/server.sock"
        return
    fi
    if [[ -S "$HOME/.local/state/rex/server.sock" ]]; then
        printf 'unix://%s' "$HOME/.local/state/rex/server.sock"
        return
    fi
    # Default to the persisted home socket (box convention). The watcher
    # retries if the server is not up yet.
    printf 'unix://%s' "$HOME/.local/state/rex/server.sock"
}

has_systemd_user() {
    command -v systemctl >/dev/null 2>&1 || return 1
    systemctl --user show-environment >/dev/null 2>&1
}

mkdir -p "$BIN_DIR" "$STATE_DIR" "$PROFILE_DIR"
chmod 700 "$PROFILE_DIR"
install -m 755 "$SCRIPT_SRC" "$BIN_DIR/rex-settled-watch"
install -m 755 "$START_SRC" "$BIN_DIR/rex-settled-watch-start"

# On the shared Grok Bot box, start-rex.sh launches /home/box/bin/rex-settled-watch.
if [[ -x /home/box/bin/start-rex.sh ]]; then
    install -m 755 "$SCRIPT_SRC" /home/box/bin/rex-settled-watch
    log "installed /home/box/bin/rex-settled-watch (start-rex.sh path)"
fi

REX_SERVER_VALUE="$(detect_rex_server)"
REX_BIN_VALUE=""
if REX_BIN_VALUE="$(detect_rex_bin)"; then
    :
else
    REX_BIN_VALUE=""
fi

log "installed $BIN_DIR/rex-settled-watch"
log "profile dir $PROFILE_DIR (mode 700; add <slug>.env files yourself, mode 600)"
log "REX_SERVER=$REX_SERVER_VALUE"

if has_systemd_user; then
    mkdir -p "$UNIT_DIR" "$STATE_DIR"
    unit_out="$UNIT_DIR/$UNIT_NAME"
    # Rewrite machine-specific paths while leaving the rest of the unit intact.
    exec_line="ExecStart=$BIN_DIR/rex-settled-watch"
    {
        sed \
            -e "s|^Environment=REX_SERVER=.*|Environment=REX_SERVER=$REX_SERVER_VALUE|" \
            -e "s|^ExecStart=.*|$exec_line|" \
            "$UNIT_SRC"
    } >"$unit_out.tmp"
    if [[ -n "$REX_BIN_VALUE" ]]; then
        if grep -q '^Environment=REX_BIN=' "$unit_out.tmp"; then
            sed -i "s|^Environment=REX_BIN=.*|Environment=REX_BIN=$REX_BIN_VALUE|" "$unit_out.tmp"
        else
            sed -i "/^Environment=REX_AUTOSTART=0$/a Environment=REX_BIN=$REX_BIN_VALUE" "$unit_out.tmp"
        fi
    fi
    mv "$unit_out.tmp" "$unit_out"
    systemctl --user daemon-reload
    systemctl --user enable "$UNIT_NAME"
    systemctl --user restart "$UNIT_NAME"
    log "enabled and started systemd --user unit $UNIT_NAME"
    log "logs: $STATE_DIR/watcher.log  (also: journalctl --user -u $UNIT_NAME)"
    if command -v loginctl >/dev/null 2>&1; then
        linger="$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null || true)"
        if [[ "$linger" == "no" ]]; then
            log "note: lingering is off for this user, so the watcher stops if every session logs out."
            log "      to keep it running after logout: sudo loginctl enable-linger $(id -un)"
        fi
    fi
else
    log "systemd --user is not available on this machine."
    log "start the watcher with:"
    log "  export REX_SERVER=$REX_SERVER_VALUE"
    log "  export REX_AUTOSTART=0"
    if [[ -n "$REX_BIN_VALUE" ]]; then
        log "  export REX_BIN=$REX_BIN_VALUE"
    fi
    log "  $BIN_DIR/rex-settled-watch-start"
    log "stop it with:  $BIN_DIR/rex-settled-watch-start stop"
    log "logs: $STATE_DIR/watcher.log"
    if [[ -x /home/box/bin/start-rex.sh ]]; then
        log "this looks like the shared Grok Bot box. start-rex.sh already starts"
        log "the watcher and is called from ~/.bashrc, which is enough after a box restart."
    else
        log "to start it from a login shell, add a line to your shell rc, for example:"
        log "  $BIN_DIR/rex-settled-watch-start >/dev/null 2>&1"
    fi
fi

log "done. this installer does not create webhook profiles and never starts the rex server."
