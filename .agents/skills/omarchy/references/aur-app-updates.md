# Updating an AUR app (Grok Bot)

Omarchy installs some desktop apps from the AUR. Those are foreign packages. `pacman -Syu` does not update them.

Grok Bot is `grok-bot-bin`. It is not the `grok` CLI from mise.

Check what is installed and what the AUR has:

```bash
pacman -Qi grok-bot-bin
yay -Qua grok-bot-bin
```

On 2026-11-13 this machine had `0.55.0-1` installed and `1.0.1-1` in the AUR. The running app was `/opt/Grok Bot/grok-bot`. User data stays in `~/.config/Grok Bot`.

## Preferred package (since 2026-12-01)

Install the Omarchy repo package, not an AUR name:

```text
omarchy/grok-bot 1.4.0-1
```

It is signed by `Omarchy <pkgs@omarchy.org>` and comes from `https://pkgs.omarchy.org/rc/$arch`. `pacman -Si grok-bot` shows it. Future `omarchy-update` runs will upgrade this package. The AUR uploads at `1.4.0` (`grok-bot-cursor`, `grok-bot-desktop-bin`, `spacex-grok-bot`) are hours old and unneeded.

`yay -S grok-bot` can pick the orphaned AUR package `aur/grok-bot` `0.20.0-1`. Pin the repo:

```bash
sudo pacman -S omarchy/grok-bot
```

## Why update does not swap them

Installed `grok-bot-bin` `replaces` `grok-bot` and conflicts with `grok-bot` and `sand`. The repo package provides and conflicts with `sand`, and does not replace `grok-bot-bin`. Pacman therefore leaves the AUR package in place on `pacman -Syu` / `yay -Sua`.

Quit Grok Bot first. Do not use **Remove > Grok Bot**. That runs `omarchy-remove-ai-grok-bot`, which deletes `~/.config/Grok Bot` and `~/.grokbot`, and `omarchy-pkg-drop grok-bot` does not remove `grok-bot-bin` because the installed name is different.

```bash
sudo pacman -R grok-bot-bin
sudo pacman -S omarchy/grok-bot
```

`-R` removes only that package. It does not remove shared libraries (`-Rs`) and does not delete home config. Relaunch after it finishes. A process that started before the install keeps the old files until it exits. Clicking the icon does not start a new process while Chromium's `SingletonLock` is held.

If Grok Bot was left running across the swap, `/proc/<pid>/exe` shows `/opt/Grok Bot/grok-bot (deleted)`. `Ctrl+R` then reloads a bare `index.html` (Hyprland title `index.html`) and the window stays black. Quit that pid, then launch again.

The old AUR `PKGBUILD` injected a StatusNotifierItem tray wrapper for Hyprland. The repo package does not. Tray support is the optional dependency `libappindicator-gtk3`.

## `grok-bot` vs `grok-bot-bin`

Same app. `-bin` means the AUR package installs an upstream binary. It is not a second product.

| Name in `yay -Ss` | What it is |
|---|---|
| `omarchy/grok-bot` `1.4.0-1` | Install this. |
| `aur/grok-bot-bin` `1.3.0-1` | Old foreign package. Remove it. It provides the name `grok-bot`, so `pacman -Q grok-bot` does not match it. |
| `aur/grok-bot` `0.20.0-1` | Orphaned downgrade. Ignore. |
| other `aur/grok-bot-*` `1.4.0` | Unofficial repacks. Ignore. |

## Sources

- [Omarchy manual: Updates](https://learn.omacom.io/2/the-omarchy-manual/68/updates)
- [Omarchy manual: Other Packages](https://learn.omacom.io/2/the-omarchy-manual/66/other-packages)
- [Arch Wiki: AUR — Updating packages](https://wiki.archlinux.org/title/Arch_User_Repository#Updating_packages)
- [AUR: grok-bot-bin](https://aur.archlinux.org/packages/grok-bot-bin)
