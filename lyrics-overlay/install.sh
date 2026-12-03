#!/usr/bin/env bash
# Idempotent installer for the YouTube Music lyrics overlay on Hyprland.
# Installs playerctl and kotonoha-git, builds the mpris-hyprland native host,
# copies the signed Zen/Firefox extension, writes the native-messaging
# manifest, and symlinks the Kotonoha config. Safe to run again.
# Does not start kotonoha, does not install the extension into Zen, and
# never writes a DeepL key or a webhook profile.
set -euo pipefail

if [[ ${EUID:-$(id -u)} -eq 0 ]]; then
    echo "install.sh must not be run as root (or under sudo)." >&2
    echo "yay will prompt for your password when it needs it." >&2
    exit 1
fi

ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$ROOT/.." && pwd)"
PREFIX="${PREFIX:-$HOME/.local}"
BIN_DIR="${BIN_DIR:-$PREFIX/bin}"
SRC_DIR="${MPRIS_SRC:-$HOME/.local/src/mpris-hyprland}"
XPI_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/mpris-hyprland"
XPI_PATH="$XPI_DIR/mpris-hyprland.xpi"
HOST_BIN="$BIN_DIR/mpris-hyprland-host"
MANIFEST_NAME="io.github.mainstreamos.firefox_mpris_hyprland.json"
MANIFEST_TEMPLATE="$ROOT/$MANIFEST_NAME.in"
MANIFEST_DIR="$HOME/.mozilla/native-messaging-hosts"
MANIFEST_PATH="$MANIFEST_DIR/$MANIFEST_NAME"
CONFIG_SRC="$REPO_ROOT/.config/kotonoha/config.json"
CONFIG_DST="${XDG_CONFIG_HOME:-$HOME/.config}/kotonoha/config.json"
MPRIS_REPO="https://github.com/MainstreamOS/mpris-hyprland"

log() { printf '%s\n' "$*"; }

need_cmd() {
    if ! command -v "$1" >/dev/null 2>&1; then
        echo "missing required command: $1" >&2
        return 1
    fi
}

if [[ ! -f "$CONFIG_SRC" ]]; then
    echo "missing $CONFIG_SRC" >&2
    exit 1
fi
if [[ ! -f "$MANIFEST_TEMPLATE" ]]; then
    echo "missing $MANIFEST_TEMPLATE" >&2
    exit 1
fi

need_cmd git
need_cmd yay

log "installing playerctl and kotonoha-git (yay may ask for sudo)"
yay -S --needed playerctl kotonoha-git

if ! command -v cargo >/dev/null 2>&1 || ! command -v rustc >/dev/null 2>&1; then
    log "cargo/rustc not found; installing rust (needed to build the MPRIS host)"
    yay -S --needed rust
fi
need_cmd cargo
need_cmd rustc

mkdir -p "$(dirname "$SRC_DIR")" "$BIN_DIR" "$XPI_DIR" "$MANIFEST_DIR" "$(dirname "$CONFIG_DST")"

if [[ -d "$SRC_DIR/.git" ]]; then
    log "updating $SRC_DIR"
    git -C "$SRC_DIR" fetch --tags origin
    # Prefer origin/main when it exists; otherwise stay on the current commit.
    if git -C "$SRC_DIR" rev-parse --verify -q origin/main >/dev/null; then
        git -C "$SRC_DIR" checkout --detach origin/main
    fi
else
    log "cloning $MPRIS_REPO into $SRC_DIR"
    git clone "$MPRIS_REPO" "$SRC_DIR"
fi

log "building mpris-hyprland native host"
(
    cd "$SRC_DIR/host"
    cargo build --release --locked
)
install -m 755 "$SRC_DIR/host/target/release/mpris-hyprland-host" "$HOST_BIN"
log "installed $HOST_BIN"

# Signed XPI from the upstream tree (Mozilla-signed, safe for stable Zen).
if [[ -f "$SRC_DIR/dist/mpris-hyprland.xpi" ]]; then
    install -m 644 "$SRC_DIR/dist/mpris-hyprland.xpi" "$XPI_PATH"
    log "copied signed extension to $XPI_PATH"
else
    raw_url="https://raw.githubusercontent.com/MainstreamOS/mpris-hyprland/main/dist/mpris-hyprland.xpi"
    log "dist/mpris-hyprland.xpi missing in the clone; downloading $raw_url"
    tmp_xpi="$(mktemp "$XPI_DIR/.mpris-hyprland.XXXXXX.xpi")"
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL "$raw_url" -o "$tmp_xpi"
    else
        wget -qO "$tmp_xpi" "$raw_url"
    fi
    install -m 644 "$tmp_xpi" "$XPI_PATH"
    rm -f "$tmp_xpi"
    log "downloaded signed extension to $XPI_PATH"
fi

sed "s|__HOME__|$HOME|g" "$MANIFEST_TEMPLATE" >"$MANIFEST_PATH.tmp"
chmod 600 "$MANIFEST_PATH.tmp"
mv "$MANIFEST_PATH.tmp" "$MANIFEST_PATH"
log "wrote native-messaging manifest $MANIFEST_PATH"

if [[ -L "$CONFIG_DST" ]]; then
    ln -sfn "$CONFIG_SRC" "$CONFIG_DST"
    log "updated symlink $CONFIG_DST -> $CONFIG_SRC"
elif [[ -e "$CONFIG_DST" ]]; then
    backup="${CONFIG_DST}.backup.$(date +%Y%m%d%H%M%S)"
    mv "$CONFIG_DST" "$backup"
    ln -sfn "$CONFIG_SRC" "$CONFIG_DST"
    log "backed up existing config to $backup"
    log "symlinked $CONFIG_DST -> $CONFIG_SRC"
else
    ln -sfn "$CONFIG_SRC" "$CONFIG_DST"
    log "symlinked $CONFIG_DST -> $CONFIG_SRC"
fi

cat <<EOF

Done. This installer does not start kotonoha and does not load the extension
into Zen. It never writes a DeepL API key or a webhook profile.

Install the signed add-on in Zen:

  1. Restart Zen and open about:addons.
  2. Click the gear, then Install Add-on From File…
  3. Pick:
        $XPI_PATH

  The extension is signed by Mozilla. It asks for access to all sites, but
  it only talks to the helper on this machine.

Then:

  - Play something on music.youtube.com in Zen.
  - Run: playerctl -l
    You should see a player named like firefox.instance<pid>_t<windowId>.
  - Run: kotonoha
  - Paste a DeepL API key in the tray: Settings → Translation.
    The key is stored in the system keyring (service kotonoha, account
    translation_api_key.deepl). You can also export KOTONOHA_DEEPL_API_KEY.
    Never put the key in the config file.

Optional: copy lyrics-overlay/learn-spanish.env.example to
  ~/.config/grok-bot/pi-webhooks/learn-spanish.env
and fill in the routine key (mode 600). See rex-settled-watch/README.md.
EOF
