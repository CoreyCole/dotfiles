# lyrics-overlay

Synced Spanish lyrics with an English translation, drawn as a click-through Hyprland overlay above whatever is focused — including fullscreen apps. Playback comes from [music.youtube.com](https://music.youtube.com) in Zen.

The overlay is [Kotonoha](https://github.com/locez/kotonoha). Accurate song and position data come from [mpris-hyprland](https://github.com/MainstreamOS/mpris-hyprland), because Firefox's built-in MPRIS often reports a zero or drifting position on YouTube Music. Lyrics are fetched from [LRCLIB](https://lrclib.net/docs) first; translations go through DeepL.

This directory is the setup guide and installer. The tracked Kotonoha config lives at `.config/kotonoha/config.json`. API keys and webhook keys are never committed.

Coding for this project uses the agy harness with Neon.

## How it works

```mermaid
flowchart LR
  A["Zen + YouTube Music"] --> B["mpris-hyprland extension"]
  B --> C["native host"]
  C --> D[MPRIS]
  D --> E[Kotonoha]
  E --> F[LRCLIB]
  E --> G[DeepL]
  E --> H["layer-shell overlay"]
```

1. Zen plays a track on music.youtube.com. The mpris-hyprland extension reads the page's Media Session and the exact playback position.
2. The extension talks to a per-user native messaging host (`~/.local/bin/mpris-hyprland-host`) over stdio. The host exposes an MPRIS player on D-Bus, one per browser window, named like `firefox.instance<pid>_t<windowId>`.
3. Kotonoha follows that MPRIS player, pulls time-synced lyrics (LRCLIB first, then AMLL, NetEase, Kugou), and translates each missing line into English with DeepL.
4. It draws the original Spanish line with the English translation underneath, near the bottom of the screen, on a wlr-layer-shell surface that sits above fullscreen. Clicks pass through when the overlay is locked.

## Prerequisites

- Omarchy / Hyprland (this was set up on Omarchy 4.6 with Hyprland 0.57). `layer-shell-qt` is already part of that stack.
- Zen (a Firefox fork). The official Firefox path works the same way.
- `yay`, `git`, and `rust`/`cargo` (the installer installs `rust` if cargo is missing).
- A free [DeepL API key](https://www.deepl.com/pro-api) (keys end in `:fx`). Without a key you get Spanish lyrics and no English underneath.

## Setup

From this directory:

```bash
cd ~/dotfiles/lyrics-overlay
./install.sh
```

The installer is safe to run again. It:

1. Runs `yay -S --needed playerctl kotonoha-git`.
2. Clones or updates [mpris-hyprland](https://github.com/MainstreamOS/mpris-hyprland) in `~/.local/src/mpris-hyprland`, builds the Rust host, and installs it to `~/.local/bin/mpris-hyprland-host`.
3. Writes the native-messaging manifest to `~/.mozilla/native-messaging-hosts/io.github.mainstreamos.firefox_mpris_hyprland.json`. Zen looks up native hosts in the Mozilla directory, not under `~/.config/zen`. The template in this folder uses `__HOME__`, which the installer replaces with your home path.
4. Copies the Mozilla-signed extension to `~/.local/share/mpris-hyprland/mpris-hyprland.xpi`.
5. Symlinks `.config/kotonoha/config.json` from this repo to `~/.config/kotonoha/config.json`. If a non-symlink file is already there, it is moved aside to a timestamped backup first.

It does not start Kotonoha, does not load the add-on into Zen, and never writes a DeepL key or a webhook profile.

Then finish these two manual steps:

1. **Install the add-on in Zen.** Restart Zen, open `about:addons`, click the gear, choose **Install Add-on From File…**, and pick `~/.local/share/mpris-hyprland/mpris-hyprland.xpi`. It is signed by Mozilla and asks for access to all sites, but it only talks to the helper on this machine.
2. **Add a DeepL key.** Get a free key from [DeepL's API page](https://www.deepl.com/pro-api). In Kotonoha's tray icon, open Settings, then Translation, and paste the key. Kotonoha stores it in the system keyring (service `kotonoha`, account `translation_api_key.deepl`), not in the config file. You can also export `KOTONOHA_DEEPL_API_KEY` (or `KOTONOHA_TRANSLATION_API_KEY`) instead. Never commit the key.

The tracked config already sets Spanish as the original line (`lyrics_display_mode: both`), English as the translation language, click-through on, and the overlay near the bottom of the screen (`anchor_top: false`, `margin_edge: 80`) so it can sit over fullscreen apps.

### Optional: start at login

Kotonoha ships a desktop entry (`kotonoha.desktop`). Add it to your usual autostart, or start it by hand with `kotonoha`.

### Optional: rex webhook profile for this bot

If you use [rex-settled-watch](../rex-settled-watch/README.md) to wake this bot when a rex pane settles, copy the example profile and fill in the key from the "Rex settled (learn-spanish)" routine panel:

```bash
mkdir -p ~/.config/grok-bot/pi-webhooks
chmod 700 ~/.config/grok-bot/pi-webhooks
install -m 600 ./learn-spanish.env.example ~/.config/grok-bot/pi-webhooks/learn-spanish.env
# then replace <from routine panel> with the real key
```

The rex session label must be exactly `learn-spanish`. Never commit the filled-in file. See `rex-settled-watch/README.md` for the watcher itself.

## Verification

1. Play a Spanish song on music.youtube.com in Zen (the add-on must already be installed, and Zen must have been restarted after the install).
2. Run `playerctl -l`. You should see a player named like `firefox.instance<pid>_t<windowId>`. `playerctl metadata` should show the title and artist, and the position should advance.
3. Run `kotonoha`. Spanish lyrics should appear near the bottom of the screen, with English underneath once a DeepL key is set.
4. Use the tray **Lock / click-through** toggle (or the lock button on the overlay). Locked: clicks pass through to the app below. Unlocked: you can drag the overlay.

## Troubleshooting

- **`playerctl -l` shows nothing, or only a Firefox player with a stuck position.** The Zen add-on is missing, Zen was not restarted after installing it, or the native host is not on the path in the manifest. Recheck `about:addons`, `~/.local/bin/mpris-hyprland-host`, and `~/.mozilla/native-messaging-hosts/io.github.mainstreamos.firefox_mpris_hyprland.json`. The `path` in that file must be this machine's host binary.
- **Lyrics appear but do not stay in sync.** That is the usual failure of Firefox's built-in MPRIS. Confirm the player name looks like `firefox.instance…_t…` (the mpris-hyprland host) rather than a plain `firefox` / `zen` player.
- **Spanish only, no English.** No DeepL key is in the keyring or in `KOTONOHA_DEEPL_API_KEY`. Paste the key in Settings → Translation. The config file must stay free of secrets.
- **No lyrics at all.** LRCLIB (and the fallback sources) may not have that track. See the future plan below for feeding YouTube Music's own synced lyrics into Kotonoha.
- **Overlay is missing, or it sits under a fullscreen window.** Kotonoha is not running, or layer-shell is unavailable. `layer-shell-qt` is required. On Hyprland it should float above fullscreen.
- **Clicks hit the overlay instead of the app.** The overlay is unlocked. Toggle **Lock / click-through** in the tray.
- **`yay` or the Rust build fails.** The installer needs network, a sudo prompt for yay, and `cargo`. Re-run `./install.sh` after fixing the error; it is idempotent.

## Future plan

If LRCLIB misses songs, or the timing is still off, write a small Firefox/Zen extension based on [Verso](https://github.com/gabrielsenadev/verso). It would pull YouTube Music's official time-synced lyrics and the exact playback position, then feed them to Kotonoha's external adapter at `ws://127.0.0.1:28745/kotonoha/adapter` (port overridable with `kotonoha --port`). That extension is not in this repo yet. Any coding for it goes through the agy harness with Neon.

## Files

- `install.sh` — idempotent installer
- `io.github.mainstreamos.firefox_mpris_hyprland.json.in` — native-messaging manifest template (`__HOME__` is replaced at install time)
- `learn-spanish.env.example` — webhook URL for this bot, with a placeholder key
- `../.config/kotonoha/config.json` — tracked Kotonoha settings, no secrets
