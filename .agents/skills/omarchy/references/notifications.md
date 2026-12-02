# Notification popups

Quattro notifications are drawn by `omarchy-shell`, not mako, swaync, or dunst. Those older daemons are retired. Do not debug a missing `~/.config/mako/` config.

## Which monitor

The popup UI is one full-screen layer surface per output (`Variants` on `Quickshell.screens`, namespace `omarchy-notifications`). Every connected monitor gets the same toast stack. There is no `shell.toml` or `shell.json` key to skip a monitor.

Hyprland layer rules cannot hide a surface. Effects are animation, blur, ignore-alpha, order, and no-screen-share only. A game window cannot cover the toast: the layer is Overlay, above windows.

To keep toasts off the monitor that has a game, clone the plugin and hide that screen's `PanelWindow`. Do not edit `/usr/share/omarchy/shell/plugins/notifications/`.

```bash
omarchy plugin clone omarchy.notifications
```

The clone replaces the built-in daemon and drifts from later Omarchy notification fixes. Match the game monitor by connector name (`DP-1`), which is `screen.name` in Quickshell and `hyprctl monitors` `.name`. Hyprland window `.monitor` is the numeric id, not the name.

Super+Ctrl+comma is global silence. It hides toasts on every monitor. It is not a per-monitor switch.

Daemon code (read-only, do not edit):

- `/usr/share/omarchy/shell/plugins/notifications/Service.qml`
- `/usr/share/omarchy/shell/plugins/notifications/NotificationLogic.js`

Live toasts are one JSON file each under `~/.local/state/omarchy/notifications/`. When a toast expires or is dismissed, that file moves to `notifications/history/`. A file still in the parent directory is a popup that is on screen, or that will come back after a shell restart.

## Why a popup stays

`durationFor()` in `Service.qml`:

| Urgency | Value | On-screen lifetime |
| --- | --- | --- |
| low | 0 | 5 seconds, or the sender timeout if longer, capped at 30 seconds |
| normal | 1 | 8 seconds, or the sender timeout if longer, capped at 30 seconds |
| critical | 2 | never. `durationFor` returns 0 |

Critical also survives shell restarts. `popupExpired()` treats duration 0 as "not expired".

`[notifications]` in `shell.toml` is colors only. There is no user timeout setting.

Hover pauses a normal or low toast (`ticking` requires `lifetime > 0` and the card not hovered). That can look stuck until the pointer leaves. It does not apply to critical, which has no timer.

Freedesktop `expire_timeout` of 0 means "never expire" ([Desktop Notifications Spec](https://specifications.freedesktop.org/notification-spec/latest/protocol.html)). Omarchy ignores that for low and normal and substitutes 5s / 8s. It honors never-expire only for critical.

## Dismiss

Default bindings in `/usr/share/omarchy/default/hypr/bindings/utilities.lua`:

| Keys | Action |
| --- | --- |
| Super+comma | Dismiss the last popup |
| Super+Shift+comma | Dismiss all popups |
| Super+Alt+comma | Invoke the last popup |
| Super+Shift+Alt+comma | Notification history |
| Super+Ctrl+comma | Toggle notification silencing |

On the card: right-click closes it. Left-click runs its action or focuses the sending app, then closes it.

`omarchy-notification-dismiss` matches a summary substring and is for Omarchy's own first-run toasts. It is not the general "clear the stack" command.

## Do not

- Edit `/usr/share/omarchy/shell/plugins/notifications/`. Clone with `omarchy plugin clone omarchy.notifications` only if a lasting timeout change is explicitly wanted. The clone replaces the built-in plugin and will drift from updates.
- Delete the JSON files while the shell is running and expect the cards to vanish. Dismiss through the shell so it archives the file and drops the live card.
