# rex-settled-watch

Push one Grok Bot webhook POST per rex settle, so a bot wakes when its coding agent finishes, asks a question, or errors. This replaces polling `rex capture`.

As of 2026-12-02 the watcher script on the shared Grok Bot box (`/home/box/bin/rex-settled-watch`) and on Omarchy (`~/.local/bin/rex-settled-watch`) is the same file. Secrets stay in per-bot profile files outside this directory. Never print, copy, or commit those values.

## What it is

A small long-running Python process. It attaches to the machine's rex server, watches terminal blocks, maps the session label to a bot slug, and POSTs to that bot's Grok Bot webhook routine.

## How it works

```mermaid
flowchart LR
  A["rex events --all --json"] --> B[rex-settled-watch]
  B --> C["session label → slug"]
  C --> D["profile ~/.config/grok-bot/pi-webhooks/SLUG.env"]
  D --> E[HTTP POST]
  E --> F[Grok Bot webhook routine]
  F --> G[bot wakes]
```

1. The watcher runs `rex events --all --json` against `REX_SERVER` (with `REX_AUTOSTART=0`, so it will not start a second rex server).
2. It handles `program_status_changed` when a block becomes `idle` or `done` (status `settled`), `blocked` (status `question`), or `error` (status `error`), and `child_exited` (`settled` if the exit code is 0, otherwise `error`).
3. The **session** label is the bot slug. A legacy `slug/task` label still works: the watcher takes the part before the first `/`, trims it, and lowercases it. The slug must match `^[a-z0-9][a-z0-9-]*$`.
4. It loads `~/.config/grok-bot/pi-webhooks/<slug>.env`. If that file is missing, the URL is not `https:` (unless a localhost test override is on), or the slug is invalid, the event is skipped with no POST.
5. After a 0.6s debounce (a later `working` state cancels the pending POST), it POSTs JSON to the profile URL with `Authorization: Bearer <key>` unless `PI_SETTLED_WEBHOOK_AUTH` sets the full header. It never logs the URL, key, or header: only `slug`, `status`, optional `state`, and the HTTP code.
6. The Grok Bot routine with the webhook trigger runs and can wake the bot.

It only posts on a state **transition** for each `(block, record id)`. The first `idle` seen for a block after the watcher starts is treated as a startup report and is not a settle. Deduping inside the watcher is in memory, so a watcher restart forgets it. Each POST gets a fresh `eventId`; the routine should ignore a repeated `eventId` so a retried POST is not handled twice.

The pi settled-webhook extension and an agy Stop hook may also POST for the same settle. Those events have a different `source` and a different `eventId`, so `eventId` dedupe will not collapse them. For agents that already run inside rex, let this watcher be the only settle sender.

### Payload fields

The body is JSON. It never includes the URL or key.

Always present:

- `source`: `rex-settled-watch`
- `eventId`
- `timestamp` (UTC)
- `status`: `settled`, `question`, or `error`
- `aborted` (always `false` from this watcher)
- `host`
- `rexServer`
- `rexSessionId`
- `rexBlockId`
- `label` (the full session label)
- `grokbotProfile` (the slug used to pick the profile)

Usually present:

- `rexWindowId`, `rexWindowLabel`
- `task` (the window label, or the legacy `slug/task` suffix)
- `rexState` (`idle`, `done`, `blocked`, `error`, or `exited`)
- `excerpt` (up to 800 characters; prefer `rex capture` for the real screen)
- `cwd` (when the watcher can read it)

Present only for `program_status_changed`:

- `rexKind`, `rexRecordId`, `agentApp`

Present only for `child_exited`:

- `exitCode`

## Prerequisites

- `rex` on `PATH` (or set `REX_BIN`). This was verified with `rex 0.1.0-preview.26` and `preview.27`.
- A running rex server, and `REX_SERVER` pointing at its socket.
- Python 3 (stdlib only).
- One Grok Bot routine **per bot** with a webhook trigger, plus that routine's URL and key in a profile file.
- Do not reuse another bot's URL or key. Notices would wake the wrong bot.

## Per-bot naming

- One rex **session** per bot, labeled exactly with the slug (`grok-bot`, `bonus-manager`). Not a session per task, and not a second session with the same label (`-s <slug>` becomes ambiguous).
- One **window** per task, labeled in lowercase kebab-case (`pro-14164-plan`).
- Launch the agent as the window's process, interactively, with `--keep-open` so a finished or crashed screen stays readable.
- Close the window when the task is done. Closed windows cannot be reopened.
- Do not touch another bot's session or windows.

Example, after `REX_SERVER` and `REX_AUTOSTART=0` are set:

```bash
rex ls --autostart=false
rex new <slug> --window <task> --keep-open -c <cwd> --autostart=false -- <agent>
# if the slug session already exists:
rex window new -s <slug> <task> --keep-open -c <cwd> --autostart=false -- <agent>
rex window close -s <slug> <task>
```

## Step-by-step setup on a fresh Grok Bot account

Do this once per bot on each machine that should push settles (the shared box, a Linux workstation, and so on).

1. **Create the bot's webhook routine.** In that Grok Bot's chat, create a routine whose trigger is a webhook (for example, "Rex settled"). The bot can create the routine; it cannot read the URL or key from the routine panel. You copy both from the panel and give them to the bot, or write the profile file yourself. Suggested prompt intent:

   > A rex session I launched settled, asked a question, or errored. The POST body is JSON. If `grokbotProfile` is not `<slug>`, ignore the event. Ignore a repeated `eventId` (retries). If `source` is `rex-settled-watch`, use `rexSessionId`, `rexWindowLabel` or `task`, and `host` to find the pane; read it, and keep the work moving when the task already decides the next step. Message me only when something needs a review or a decision. Do not touch another bot's rex session or windows. Stay quiet when there is nothing to do.

2. **Write the profile file.** Pick a slug that matches `^[a-z0-9][a-z0-9-]*$`. It must be the rex session label.

   ```bash
   mkdir -p ~/.config/grok-bot/pi-webhooks
   chmod 700 ~/.config/grok-bot/pi-webhooks
   install -m 600 /dev/null ~/.config/grok-bot/pi-webhooks/<slug>.env
   # then edit that file so it contains (real values, never committed):
   # PI_SETTLED_WEBHOOK_URL=https://...
   # PI_SETTLED_WEBHOOK_KEY=...
   ```

   See `pi-webhooks.env.example` for the variable names and placeholders only. After the file has real values, never print it. The watcher reads the file on each event, so a herdr or rex pane does not need the variables in its own environment.

3. **Install the watcher** from this directory:

   ```bash
   cd ~/dotfiles/rex-settled-watch
   ./install.sh
   ```

   That copies the script to `~/.local/bin/rex-settled-watch`, creates the profile directory (mode 700) if needed, and either enables a systemd --user unit or prints how to run `rex-settled-watch-start`. It does not write profile files and does not start the rex server. It is safe to run again.

4. **Create the slug session** when you are ready to run work, and label it with the slug.

5. **Verify**, below.

## Env and config names

Profile file (`~/.config/grok-bot/pi-webhooks/<slug>.env`):

- `PI_SETTLED_WEBHOOK_URL` (required, must be `https://` in normal use)
- `PI_SETTLED_WEBHOOK_KEY` (required unless `PI_SETTLED_WEBHOOK_AUTH` is set)
- `PI_SETTLED_WEBHOOK_AUTH` (optional full `Authorization` header)

Watcher process environment:

- `REX_SERVER` — socket, for example `unix:///home/box/.local/state/rex/server.sock` or `unix:///run/user/1000/rex/server.sock`
- `REX_AUTOSTART` — always `0` for the watcher
- `REX_BIN` — optional path to the `rex` binary
- `REX_WATCH_PROFILE_DIR` — optional override of the profile directory
- `REX_WATCH_DEBOUNCE` — seconds, default `0.6`
- `REX_WATCH_ALLOW_INSECURE=1` — allow `http://127.0.0.1` or `http://localhost` URLs, tests only

Log and pid (when not using systemd, or in addition to the journal):

- `~/.local/state/rex/watcher.log`
- `~/.local/state/rex/watcher.pid`

## Box vs Linux systemd vs Mac

**Shared Grok Bot box.** There is no systemd user bus. `~/.bashrc` runs `/home/box/bin/start-rex.sh`, which starts a persisted rex server at `unix:///home/box/.local/state/rex/server.sock` (if it is down) and starts the watcher if its pidfile is stale. The rex binary lives at `/home/box/.local/bin/rex` because the root filesystem resets on a box restart; only `/home/box` persists. After a restart, a new login shell (or an explicit `start-rex.sh`) brings the server and watcher back. `install.sh` also copies the script to `/home/box/bin/rex-settled-watch` when it sees that box launcher.

**Linux with systemd --user (Omarchy today).** The watcher is `rex-settled-watch.service`. The rex server itself is **not** a systemd unit on Omarchy; it was started separately and listens on `unix:///run/user/1000/rex/server.sock`. Linger is off, so if every user session logs out, both the server (if it was started in that session) and the watcher stop, and settle pushes pause until they are back. `install.sh` warns when linger is off. Do not start a second rex server.

**macOS (Corey's swarm MacBook, verified 2026-12-16).** The watcher is a launchd LaunchAgent, label `com.coreycole.rex-settled-watch`, template `com.coreycole.rex-settled-watch.plist` in this directory. rex runs as the macOS app, and its server (`com.superlogical.rex.server.<hash>`) listens on `unix:///Users/coreycole/Library/Application%20Support/rex/server.sock` (note the `%20`; this is also the `rex` CLI default there, so `rex ls` needs no env). The same script runs unchanged under Homebrew python3. It lives at `~/bin/rex-settled-watch` on the Mac, with `REX_BIN=~/.local/bin/rex` set in the plist.

```bash
mkdir -p ~/bin ~/.local/state/rex ~/.config/grok-bot/pi-webhooks && chmod 700 ~/.config/grok-bot/pi-webhooks
cp rex-settled-watch ~/bin/ && chmod 755 ~/bin/rex-settled-watch
# profile: copy ~/.config/grok-bot/pi-webhooks/<slug>.env from the box (CopyFromBox), chmod 600, never print it
cp com.coreycole.rex-settled-watch.plist ~/Library/LaunchAgents/   # edit paths if the user is not coreycole
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.coreycole.rex-settled-watch.plist
launchctl print gui/$(id -u)/com.coreycole.rex-settled-watch | grep state     # state = running
tail ~/.local/state/rex/watcher.log                                            # "watching unix:///Users/..."
# restart: launchctl kickstart -k gui/$(id -u)/com.coreycole.rex-settled-watch
# stop:    launchctl bootout gui/$(id -u)/com.coreycole.rex-settled-watch
```

On the Mac, `install.sh` is not used. Do not start a second rex server there.

## Verification

1. Confirm the watcher is running (`systemctl --user status rex-settled-watch` or `rex-settled-watch-start status`).
2. In the bot's slug session, open a short-lived window that exits, for example:

   ```bash
   rex window new -s <slug> watcher-test --keep-open --autostart=false -- true
   ```

3. In `~/.local/state/rex/watcher.log` (or the journal) look for a line like:

   ```text
   POST slug=<slug> status=settled state=exited http=200
   ```

   A success line is `POST slug=... status=settled http=200`. The watcher also includes `state=...` when it knows the rex state. The bot should wake on that POST. Close the test window when you are done.

A slug with no profile file produces no POST and no error line for that event. That is expected.

## Troubleshooting

- **No POST for a session.** Check the session label (it must be the slug, or legacy `slug/task`), that `<slug>.env` exists and is mode 600, and that the URL is `https://`. Invalid slugs and missing profiles are skipped silently.
- **Duplicates.** The watcher already drops unchanged states and debounces 0.6s. If you still get two wakes, another sender (the pi settled-webhook extension, or an agy Stop hook) is probably also POSTing. Prefer one source. A retried POST reuses `eventId`; a second source will not.
- **`event stream ended; retry in Ns`.** The rex server dropped or restarted. The watcher retries with backoff. If this keeps happening, check that `REX_SERVER` points at the live socket and that only one rex server is running.
- **`label refresh failed: TimeoutExpired`.** The watcher could not list sessions in time. It will try again. If the server is wedged, settle pushes will stall.
- **`POST ... failed=URLError` or `http=4xx/5xx`.** The routine URL is unreachable, or the key is wrong. Do not print the profile. Confirm the URL and key from the **this bot's** routine panel, then rewrite the profile file.
- **Wrong bot woke.** The profile for that slug holds another bot's URL and key. Write a new file from that bot's own routine panel. Never copy another bot's profile.
- **Watcher died after logout (Linux systemd).** Linger is probably off. `sudo loginctl enable-linger <user>` keeps the user systemd session (and this unit) after logout. The rex server still needs its own long-lived start if it is not a unit.
- **No pushes after a box restart.** Only `/home/box` persists. Open a login shell so `~/.bashrc` can run `start-rex.sh`, or run `/home/box/bin/start-rex.sh` yourself. Check `~/.local/state/rex/watcher.log` and that `REX_SERVER` is `unix:///home/box/.local/state/rex/server.sock`.
- **Do not run `tailscale up`** to debug connectivity, and do not start a second rex server (`REX_AUTOSTART` must stay `0`).

## Files

- `rex-settled-watch` — the watcher (Python 3)
- `install.sh` — idempotent installer
- `rex-settled-watch.service` — systemd --user unit template (`install.sh` fills in machine-specific paths)
- `start-watcher.sh` — pidfile launcher for machines without a systemd user bus, installed as `rex-settled-watch-start`
- `pi-webhooks.env.example` — variable names and placeholders only
- `com.coreycole.rex-settled-watch.plist` — macOS launchd LaunchAgent template (MacBook)
