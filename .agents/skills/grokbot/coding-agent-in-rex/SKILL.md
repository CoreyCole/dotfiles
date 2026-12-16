---
name: coding-agent-in-rex
description: >-
  REQUIRED before any rex command (rex new, rex window new, rex send, rex
  capture) and whenever you delegate coding work to a coding agent (pi running
  Grok by default, agy only when specified, for reviewing pi's plans and code,
  or for the /q-design step after pi's research) in rex, on the box or Omarchy:
  one session per bot named by its slug, one plain-English window per task,
  interactive, push-notified (settle watcher, with one-time per-bot setup) and
  resumable. Also covers answering coding-agent permission prompts with the
  bot's own judgement.
disable-model-invocation: true
---
# Running a coding agent in rex

## Which agent: pi by default (owner rule, 2026-12-09)
- **pi is the default coding agent for every bot, and pi runs Grok.** Delegate plans, implementation, fixes, research, and CI work to pi.
- **Use agy only when the owner (or the request you were given) specifies agy.**
- **Review exception:** without being asked, you may use agy to review plans and to review code that pi wrote. Use agy there as the reviewer only; any changes that follow from the review go back to pi.
- **Design exception:** without being asked, you may use agy for the `/q-design` step of planning code changes, but only after pi has written the research artifacts (see "Planning code changes" below).

## Planning code changes (owner rule, 2026-12-09)
Split planning so Grok in pi does the codebase searching and agy designs from what pi wrote. This saves agy usage.
1. **Research with pi (Grok).** Have pi do the codebase research for the change and write the research artifacts into the plan directory, under its `research/` folder (for example `thoughts/<identity>/plans/<plan-dir>/research/`). Each artifact should cite the key files with paths and line numbers, describe how those parts work today, and note open questions. Include the ticket or desired outcome in pi's prompt so the research targets it.
2. **Check the research.** After pi settles, confirm the research artifacts exist in the plan dir and cover the change. If material gaps remain, send pi back for another research pass before design.
3. **Design with agy (`/q-design`).** Start agy on `/q-design` for the same plan directory. In its prompt, name the plan dir, list every research artifact path, and give the desired outcome or the ticket (id and text). Tell agy to read all of the research artifacts and the desired outcome or ticket first, and to open only the key files the research cites, rather than searching the codebase itself. It should search further only for a specific gap the artifacts leave, and say what that gap was.
4. **After design,** the rest of planning and implementation stays with pi unless the owner specifies otherwise. agy may still review the resulting plan under the review exception.

## Naming (the owner reads these names in their rex client to know what's going on)
1. **Exactly ONE rex session per bot, labeled exactly with the bot's slug** (e.g. `mcp-docs-lead`, `bonus-manager`).
   - Never a second session for a task, and never the legacy `slug/task` label (e.g. `mcp-docs-lead/docs-setup` is WRONG).
   - Never an unlabeled session: `rex new` with no LABEL gets a random name like `silent-quarry`.
   - Run `rex ls` first. If your slug session exists, add a window to it; don't create another.
2. **One WINDOW per task, labeled in plain English so the owner instantly knows the work.** Use lowercase kebab-case, 3 to 6 words, saying what the agent is doing and to what.
   - Good: `plan-docs-store-migration`, `fix-bonus-payout-rounding`, `review-pr-22240-gateway-writes`, `research-vamos-table-of-contents`.
   - Bad: `pr1-docstore`, `pr1`, `task2`, `impl`, `test`, or a bare ticket id. Codes and abbreviations mean nothing to the owner.
   - A ticket or PR number may be added only after the plain words: `fix-login-redirect-pro-14164`.
3. **Always pass the window label.**
   - Use `rex new <slug> --window <label> ...` or `rex window new -s <slug> <label> ...`.
   - Without it, rex names the window `Window 6f798014`, which is WRONG.
4. **Verify right after launching:** `rex window ls -s <slug>`. If a label is wrong, fix it at once:
   - `rex window rename -s <slug> <window-id> <plain-english-label>`
   - `rex session rename ...` for a mislabeled session of YOUR OWN.

## Other rules
5. **The coding agent is the window's process, run interactively.** Never use a background job or a `systemd-run` unit with a window tailing logs. The owner must be able to attach and type into it.
6. Launch with `--keep-open` so an exited or crashed agent's last screen stays readable.
7. **Close the window when the task is done.** Closed windows can't be reopened. Don't leave extra empty sessions around; keeping your own one slug session is fine.
8. Never use herdr.
9. Never touch another bot's sessions or windows, or another agent's agy/pi session. If you see another bot's naming mistake, tell the owner instead.
10. Never print secrets or env files, and never copy credentials; use the existing login.
11. **Monorepo work runs on Omarchy, never the box.** On the box, `premiumlabs/monorepo` is read-only: no edits, branches, commits, `go build`/`go test`/`golangci-lint`, or new checkouts/worktrees there. Do all monorepo development (editing, building, testing, linting, gt submit) in a rex window on Omarchy. On the box, writing in `cn-agents/thoughts/` and running `just sync-thoughts` stay allowed any time. See `/home/box/cn/AGENTS.md`.
12. **When you tell a subagent, pi or agy to submit monorepo PRs, tell it to run the `/submit` skill and the `/describe-pr` skill (or `/describe-stack` for a stack) exactly and to pass `.agents/skills/describe-pr/scripts/check-pr-body.sh` (it must print `ok`). Never give it PR body text, and never tell it to pass `--body`/`--body-file` or use `gh pr create`.** The monorepo `PR body template` CI check fails a PR whose body lacks a template heading (owner rule, 2026-12-15, after #23073-#23105 shipped improvised Summary/Why/Proof bodies).

## Resume ids (record them)
Record each task's id in its notes dir (e.g. `<notes-dir>/rex-ids.md`) as `task | tool | id | cwd | date`.
- **pi:** choose the id and launch with `pi --session-id <id>`; relaunch with the same flag.
- **agy:** the id can't be preset. After launch, find it in one of these places:
  - `grep -o -E 'conversation [0-9a-f-]{36}' ~/.gemini/antigravity-cli/log/cli-<timestamp>.log`
  - `agy conversations list` (sorted by size, not time; match by title or modified time)
  - the new dir under `~/.gemini/antigravity-cli/brain/`
  
  Resume with `agy --conversation <id>`, which reloads history.
- To resume after closing: open a new window with the SAME plain-English label and relaunch with the recorded id.

## Box
```
# REX_SERVER=unix:///home/box/.local/state/rex/server.sock and REX_AUTOSTART=0 come from ~/.bashrc
rex ls --autostart=false
rex window new -s <slug> <plain-english-label> --keep-open -c <cwd> -- pi --session-id <id>
# slug session missing:
rex new <slug> --window <plain-english-label> --keep-open -c <cwd> --autostart=false -- <cmd>
rex window ls -s <slug> --autostart=false      # verify labels
rex window close -s <slug> <label>
```
- The settle watcher (`/home/box/bin/rex-settled-watch`) keys off the SESSION label `<slug>` and posts using `~/.config/grok-bot/pi-webhooks/<slug>.env`.
- That's another reason the session must be exactly the slug: a `slug/task` or random session gets no settle push.
- A bot without that profile gets no settle push, so create one before relying on it.
- The rex watcher's `rex-settled-watch` push is the **only** settle notice, for pi and agy alike (owner rule, 2026-12-12). There is no separate pi settle webhook. Never drop a push on the assumption that another notice will cover it; a bot's routine silently dropped a finished pi run that way.
  - Treat repeated pushes with the same `eventId` as duplicates. That is the only dedupe.
- On every settle wake, read the window output and any handoff or research file the agent wrote, and report the findings to the owner in that same turn. Never just announce that the agent finished.
- agy runs and authenticates in box panes too.

## Omarchy (heavy go work)
One rex server already runs as the owner: `rex server run --listen unix:///run/user/1000/rex/server.sock`.
- Don't start a second one, and don't kill it.
- If it's truly gone, ask the owner before restarting it (preferably as one `systemd --user` unit).
- It isn't a unit yet and linger is off, so if it dies, settle pushes on Omarchy stop until it's back.
- Note: Omarchy's shell is zsh, where `echo ===` fails. Use `echo '---'`.

Default: pi.
```
export REX_SERVER=unix:///run/user/1000/rex/server.sock
A=--autostart=false
rex ls $A
rex new <slug> $A --window <plain-english-label> --keep-open -c <cwd> -- pi --session-id <id>
rex window new -s <slug> <plain-english-label> --keep-open -c <cwd> $A -- pi --session-id <id>
rex window ls -s <slug> $A    # verify labels
```
- Send pi its first prompt with `rex send` after it starts, then read the result after the settle push.

Only when agy is specified, for reviewing a plan or pi-written code, or for `/q-design` after pi's research:
```
rex new <slug> $A --window <plain-english-label> --keep-open -c <cwd> -- agy --model gemini-4-neon-high -i "<prompt>"
rex window new -s <slug> <plain-english-label> --keep-open -c <cwd> $A -- agy --model gemini-4-neon-high -i "<prompt>"
rex window new -s <slug> <plain-english-label> --keep-open -c <cwd> $A -- agy --model gemini-4-neon-high --conversation <id>
```
- No `--mode auto`; it isn't available on the account and only warns.
- `-i` runs the first prompt and stays interactive; `-p/--print` exits.
- Completion is push-based. The settle watcher pushes to the bot named by the session label `<slug>` via its pi-webhooks profile.
  - On Omarchy it's the `rex-settled-watch.service` systemd --user unit (log: `~/.local/state/rex/watcher.log`).
  - Don't poll `rex capture` to detect completion; wait for the push.

## Swarm MacBook (local Docker/ingestion testing)
"Corey’s MacBook Pro (2)" (machineId 5f196ae4-453e-45f9-a378-f4b46e5421aa) runs rex as the macOS app and has had a settle watcher since 2026-12-16. Use machine-targeted Shell with that machineId.
- rex server socket: `unix:///Users/coreycole/Library/Application%20Support/rex/server.sock` (the `rex` CLI default there). The CLI is `~/.local/bin/rex`, so `export PATH=$HOME/.local/bin:$PATH`. Never start a second server, and never `launchctl bootout` the `com.superlogical.rex.server.*` job.
- Watcher: `~/bin/rex-settled-watch` (same script as the box), run by the LaunchAgent `com.coreycole.rex-settled-watch` (`~/Library/LaunchAgents/com.coreycole.rex-settled-watch.plist`, RunAtLoad, KeepAlive). Log: `~/.local/state/rex/watcher.log`. Template and install steps: `~/dotfiles/rex-settled-watch/README.md` (macOS).
- Check: `launchctl print gui/$(id -u)/com.coreycole.rex-settled-watch | grep state` (running). Restart: `launchctl kickstart -k gui/$(id -u)/com.coreycole.rex-settled-watch`.
- Profiles live on the Mac too: `~/.config/grok-bot/pi-webhooks/<slug>.env` (dir 700, file 600). A bot that runs rex on the Mac needs its profile copied there (CopyFromBox from the box profile, never print it). Only `ingestion-engineer` is installed; `chestnut-mcp.env` there is stale, leave it.
- Same commands as Omarchy, with `REX_SERVER` unset and `--autostart=false`. Same label rule: session = slug, one window per task.
- Verify with a throwaway window that settles, then close only it: `rex window new -s <slug> settle-test-throwaway --focus=false --keep-open -- sh -c 'echo test; sleep 2'`. Expect `POST slug=<slug> status=settled state=exited http=200` in the log (this wakes the bot's routine once).

## Settle push setup (every new bot, once, before relying on pushes)
The watcher only pushes for a session label that has a profile. A new bot does this once:
1. Your slug is your bot name in lowercase kebab-case (e.g. `CI manager` -> `ci-manager`). Use it as your one rex session label on the box and on Omarchy.
2. Create a webhook routine on yourself (UpdateRoutine, trigger type `webhook`) whose prompt says: a rex settle push arrived; read the payload's `label`/`status`, `rex capture` that window, and continue or report the task in that same turn. Wake for every `rex-settled-watch` push whatever `agentApp` is (pi or agy); dedupe only on a repeated `eventId`.
3. Write `~/.config/grok-bot/pi-webhooks/<slug>.env` with `PI_SETTLED_WEBHOOK_URL=...` and `PI_SETTLED_WEBHOOK_KEY=...` (Bearer by default), directory mode 700, file mode 600, on the box AND on Omarchy (pipe it over SSH from the box), and on the swarm MacBook if the bot runs rex there (CopyFromBox). Never print, log, or paste the URL or key in chat. If you can't read the routine's key yourself, ask the owner to fill it in through a secure form; never ask for it in chat.
4. Get the owner's go-ahead in your own chat before writing the file on Omarchy.
5. Verify without printing values: the file exists, the mode is 600, both keys are non-empty. After your first agent run settles, check `~/.local/state/rex/watcher.log` on Omarchy for `POST slug=<slug> ... http=2xx`.

## Auth
agy runs interactively in panes of Omarchy's existing rex server and authenticates with the owner's existing keyring login. Never copy or read credentials. If agy reports "authentication required", capture the exact command and error and tell the owner; don't work around it.

## Permission prompts (owner rule, 2026-12-10)
The owner permits bots to use their own judgement on **all** permission prompts a coding agent (agy or pi) raises. Do not wait on the owner to answer one. This includes:
- **Folder trust.** agy's first run in a new directory asks "Do you trust the contents of this project?" On the box, an untrusted folder shows as blocked or permission-denied. Accept it for any directory the task legitimately works in, including `~/cn/chestnut-flake`, the `monorepo*` workspace copies, and a bot's own working or state directories.
- **Outside-workspace file access.** For example, agy wanting to create a result file under a bot's own state dir such as `~/.local/state/<bot-slug>/investigations/`, flagged as "outside workspace", with choices like "allow creation", "always allow non-workspace access", or "deny". Allow it when the path belongs to the task (the plan dir, the bot's own state or investigation dir, the workspace). Prefer the narrowest option that unblocks the task ("allow creation" for this file) over a blanket "always allow".
- **Command approvals.** Approve commands the task calls for. Deny, or stop and tell the owner, only when a command or write is destructive, reaches somewhere unrelated to the task, or would expose secrets.

Answer the prompt in the pane with `rex send` / `rex send-key`, then confirm with `rex capture` that the agent continued. Mention what you allowed when you report the task.

## Observe and steer
- Learn that a run finished from the settle push, never by polling. After a push arrives, read output with `rex capture -s <slug> -w <label> $A | tail -40`.
- Steer with `rex send ...` or `rex send-key -s <slug> -w <label> Enter $A`.
- The owner attaches from their rex client: pick session `<slug>`, then the window by its plain-English label. Box server label: `rex -S grok-bot`.
