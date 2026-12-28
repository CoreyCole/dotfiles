#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/dotfiles-backups/$(date +%Y%m%d-%H%M%S)"
backed_up=0

. /etc/os-release
if [[ "$ID" != "arch" && " ${ID_LIKE:-} " != *" arch "* ]]; then
    echo "This setup is for Arch Linux or an Arch-based distribution; found $ID."
    exit 1
fi

link() {
    local source="$1"
    local destination="$2"
    local source_path destination_path backup

    source_path="$(realpath -e "$source")"
    destination_path="$(realpath -m "$destination")"

    if [[ "$source_path" == "$destination_path" ]]; then
        echo "ok: $destination -> $source_path"
        return
    fi

    if [[ -e "$destination" || -L "$destination" ]]; then
        backup="$BACKUP_DIR/${destination#"$HOME/"}"
        mkdir -p "$(dirname "$backup")"
        mv "$destination" "$backup"
        backed_up=1
        echo "backup: $destination -> $backup"
    fi

    mkdir -p "$(dirname "$destination")"
    ln -s "$source_path" "$destination"
    echo "link: $destination -> $source_path"
}

copy_file() {
    local source="$1"
    local destination="$2"
    local backup

    if [[ -f "$destination" && ! -L "$destination" ]] && cmp -s "$source" "$destination"; then
        echo "ok: $destination"
        return
    fi

    if [[ -e "$destination" || -L "$destination" ]]; then
        backup="$BACKUP_DIR/${destination#"$HOME/"}"
        mkdir -p "$(dirname "$backup")"
        mv "$destination" "$backup"
        backed_up=1
        echo "backup: $destination -> $backup"
    fi

    mkdir -p "$(dirname "$destination")"
    cp "$source" "$destination"
    echo "copy: $source -> $destination"
}

# Shell and CLI configuration.
link "$REPO_DIR/.gitconfig" "$HOME/.gitconfig"
link "$REPO_DIR/.zshenv" "$HOME/.zshenv"
link "$REPO_DIR/.zshrc" "$HOME/.zshrc"
link "$REPO_DIR/.zsh_aliases" "$HOME/.zsh_aliases"
link "$REPO_DIR/.tmux.conf" "$HOME/.tmux.conf"
# tmux 3.x prefers the XDG path when it exists, and Omarchy sources it on restart.
link "$REPO_DIR/.tmux.conf" "$HOME/.config/tmux/tmux.conf"
link "$REPO_DIR/.wezterm.lua" "$HOME/.wezterm.lua"
link "$REPO_DIR/direnv.toml" "$HOME/.config/direnv/direnv.toml"
link "$REPO_DIR/neovim-config" "$HOME/.config/nvim"
link "$REPO_DIR/.pi-config" "$HOME/.pi"

# Whole-directory XDG configurations that contain no generated state.
# Fastfetch, Waybar, and Walker are no longer managed here after the Quattro migration.
for config in alacritty bat ghostty hypr kitty lazygit pi rex usql uwsm; do
    link "$REPO_DIR/.config/$config" "$HOME/.config/$config"
done

# File-level links preserve application-generated state in their parent directories.
link "$REPO_DIR/.config/btop/btop.conf" "$HOME/.config/btop/btop.conf"
link "$REPO_DIR/.config/herdr/config.toml" "$HOME/.config/herdr/config.toml"
link "$REPO_DIR/.config/mimeapps.list" "$HOME/.config/mimeapps.list"
link "$REPO_DIR/.config/mise/config.toml" "$HOME/.config/mise/config.toml"
link "$REPO_DIR/.config/starship.toml" "$HOME/.config/starship.toml"
link "$REPO_DIR/.config/xdg-terminals.list" "$HOME/.config/xdg-terminals.list"

for config in profile conf/clipboard.conf conf/keyboard.conf conf/notifications.conf conf/xcb.conf; do
    link "$REPO_DIR/.config/fcitx5/$config" "$HOME/.config/fcitx5/$config"
done

# fcitx5 ignores symlinked Quick Phrase config, so install it as a regular file.
copy_file "$REPO_DIR/.config/fcitx5/conf/quickphrase.conf" "$HOME/.config/fcitx5/conf/quickphrase.conf"

# Omarchy owns generated state; link only stable user configuration and sources.
link "$REPO_DIR/.config/omarchy/shell.json" "$HOME/.config/omarchy/shell.json"
link "$REPO_DIR/.config/omarchy/shell.toml" "$HOME/.config/omarchy/shell.toml"
link "$REPO_DIR/.config/omarchy/defaults/agent" "$HOME/.config/omarchy/defaults/agent"
link "$REPO_DIR/.config/omarchy/themes/tokyo-night-black" \
    "$HOME/.config/omarchy/themes/tokyo-night-black"
link "$REPO_DIR/.config/omarchy/backgrounds/tokyo-night-black" \
    "$HOME/.config/omarchy/backgrounds/tokyo-night-black"

# Rex Rune keeps hosts, sessions, and window state in workspace.json.
# Track only the theme files.
link "$REPO_DIR/.config/rex-rune/themes" "$HOME/.config/rex-rune/themes"

if [[ "$backed_up" -eq 1 ]]; then
    echo "Existing paths were backed up under: $BACKUP_DIR"
fi
