# Default browser

Omarchy does not pick the browser from a session `BROWSER` variable. It keeps two lists:

| File | Handler | Role |
|------|---------|------|
| `~/.config/hyprland-mimeapps.list` | `omarchy-browser.desktop` | Hyprland router. `omarchy-launch-browser` opens the real browser and focuses it. |
| `~/.config/mimeapps.list` | `zen.desktop`, `google-chrome.desktop`, ... | The browser itself. |

Check and set the real browser:

```bash
omarchy-default-browser
omarchy-default-browser zen
```

Menu path: Setup > Defaults > Browser. Accepted names: `chromium`, `chrome`, `brave`, `brave-origin`, `edge`, `firefox`, `zen`.

`omarchy-default-browser zen` requires a `zen-browser` command. The official install is the AUR package `zen-browser-bin` (`omarchy-install-browser zen`), which lands in `/opt/zen-browser`. This machine's Zen is the existing tree at `~/.local/opt/zen`, launched by `~/.local/bin/zen`. A symlink `~/.local/bin/zen-browser -> zen` satisfies the command check without installing a second copy. Do not run the setter before that name exists: `omarchy-cmd-missing zen-browser` is true, and the setter then opens the installer.

## Do not export BROWSER in the session

`/usr/share/omarchy/default/uwsm/default` does not export `BROWSER`. The comment there is the reason: a session-wide `BROWSER` makes `xdg-settings` refuse to change the default, so a browser's own "Set as default" button fails.

`/usr/share/uwsm/env.d/10-omarchy` sources the packaged file, then `~/.config/uwsm/default`. A leftover `export BROWSER=zen-browser` in the user file wins, and it survives `omarchy update` because that file is a user override (here, a dotfiles symlink).

If `zen-browser` is not a command, apps that honor `$BROWSER` fail and fall through. The next installed https handler on this machine is Chromium (`/usr/share/applications/mimeinfo.cache` lists `chromium.desktop`). That is the "Chrome opened instead of Zen" symptom. Google Chrome itself is a different package (`google-chrome-stable`) and is not required for that symptom.

Interactive bash gets `BROWSER=omarchy-launch-browser` from `/usr/share/omarchy/default/bash/envs`, and only when `BROWSER` is unset. That value is shell-scoped on purpose.

## What a Hyprland query should show

```bash
XDG_CURRENT_DESKTOP=Hyprland xdg-settings get default-web-browser
# omarchy-browser.desktop

env -u BROWSER XDG_CURRENT_DESKTOP= xdg-settings get default-web-browser
# zen.desktop

omarchy-default-browser
# zen
```

`omarchy-browser.desktop` under Hyprland is not a switch to Chrome.

Chromium is also stopped from claiming the default by `/etc/chromium/policies/managed/omarchy.json` (`DefaultBrowserSettingEnabled: false`).

## This machine, 2026-12-01

- Removed `export BROWSER=zen-browser` from `~/dotfiles/.config/uwsm/default`. Kept `EDITOR=nvim` and `SHELL=/usr/bin/zsh`.
- Linked `~/.local/bin/zen-browser` to `zen`.
- Ran `omarchy-default-browser zen`. Handlers in `mimeapps.list` stayed `zen.desktop`.
- `systemctl --user unset-environment BROWSER` cleared the live user-manager copy. Hyprland itself still has the old value until the next login; the symlink makes that leftover open Zen.

A logout is what drops `BROWSER` from processes Hyprland already started.

## Sources

- Packaged session file: `/usr/share/omarchy/default/uwsm/default`
- Setter: `/usr/bin/omarchy-default-browser`
- Router migration: `/usr/share/omarchy/migrations/1791934674.sh`
- Arch Wiki: [XDG MIME Applications — mimeapps.list](https://wiki.archlinux.org/title/XDG_MIME_Applications#mimeapps.list)
