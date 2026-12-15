---
name: omarchy-over-tailnet
description: >-
  Use whenever you need to reach Corey's Omarchy machine (SSH, rex, agy, git on
  ~/cn) from the box, or when SSH to omarchy hangs or the box shows offline on
  the tailnet. Uses the box's own Tailscale CLI, never the Tailscale
  plugin/connector.
disable-model-invocation: true
---
# Reach Omarchy from the box over the Chestnut tailnet

The Tailscale plugin/connector (`tailscale` MCP namespace) does NOT work for this, even when it shows as connected. Always use the box's own Tailscale CLI and plain `ssh`.

## Facts
- CLI: `/home/box/.local/tailscale/bin/tailscale`. Daemon: `/home/box/.local/tailscale/bin/tailscaled`.
- Socket: `/run/tailscale/tailscaled.sock`. State dir (persists across box restarts): `/home/box/.local/tailscale/state`. Log: `/home/box/.local/tailscale/tailscaled.log`.
- Tailnet: chestnutfi.com (tail5bae7.ts.net). Box node: grok-bot-vm-*. Target: `omarchy.tail5bae7.ts.net`.
- SSH: `ssh -o BatchMode=yes -o ConnectTimeout=15 coreycole@omarchy.tail5bae7.ts.net '<cmd>'`. Remote shell is zsh: quote globs, use `echo '---'` separators. Wrap in `timeout` so a hang can't stall you.

## Steps
1. Health check:
   ```
   TS=/home/box/.local/tailscale/bin/tailscale; S=/run/tailscale/tailscaled.sock
   pgrep -af tailscaled
   $TS --socket $S status | grep -E 'grok-bot-vm|omarchy'
   $TS --socket $S ping -c 2 omarchy
   ```
   Healthy = the box's own row is not `offline`, omarchy shows `-` (online), and ping pongs (DERP is fine).
2. Run the SSH command. If it works, you're done.
3. If SSH hangs, the box row says `offline`, or status shows "Unable to connect to the Tailscale coordination server": the daemon lost its control-plane long-poll and won't recover on its own. Confirm the internet is fine (`curl -sS -m 8 -o /dev/null -w '%{http_code}' https://controlplane.tailscale.com/key?v=71` gives 200), then restart the daemon (state is kept, so no re-login is needed):
   ```
   sudo -n pkill -x tailscaled; sleep 2
   sudo -n nohup /home/box/.local/tailscale/bin/tailscaled --statedir=/home/box/.local/tailscale/state --socket=/run/tailscale/tailscaled.sock >>/home/box/.local/tailscale/tailscaled.log 2>&1 &
   sleep 12
   ```
   Then repeat step 1 and retry SSH.
4. If tailscaled isn't running at all (for example after the box was replaced), start it with the same `nohup` command. If `status` then says logged out, needs login, or "Machine is not yet approved by tailnet admin" (NeedsMachineAuth), stop: never run `tailscale up` or log in, and don't do it for another bot. Use the swarm-laptop fallback below, and tell Corey that a chestnutfi.com tailnet admin has to approve the box's node (he isn't an admin). Never print auth keys or state files.
5. If SSH prints a login.tailscale.com check link (Tailscale SSH check mode), send that link to the user to approve, then retry.
6. Intermittent single SSH aborts happen. Retry once before diagnosing.

## Fallback when the box's own Tailscale is down: go through the swarm laptop
When the box's tailscaled is stuck (NeedsMachineAuth, logged out, no peers) and step 3's restart doesn't fix it, Omarchy is still reachable through Corey's swarm laptop. Bonus manager uses this path.
- Run a machine-targeted Shell with machineId `55e691a2-9e6d-4503-8908-be2c06994b1e` (the swarm laptop), and from there: `ssh -o BatchMode=yes -o ConnectTimeout=15 coreycole@omarchy.tail5bae7.ts.net '<cmd>'`. The direnv wrapping below works the same way.
- Every laptop command raises Corey's approval card, so batch work into as few commands as you can.
- SSH sometimes prints a login.tailscale.com check link. Send it to Corey to approve, then retry.
- Still never run `tailscale up` or log in, on the box or the laptop.

## Don'ts
- Don't use the Tailscale plugin, AuthenticateMcpServer for tailscale, or the browser for this.
- Don't run `tailscale up`, log in, or run `tailscale logout`, and don't delete the state dir. That forces a new device approval, and the user isn't a tailnet admin.
- Don't touch other devices on the tailnet.

## Load the chestnut-flake dev shell (direnv) in non-interactive SSH
Non-interactive `ssh host 'cmd'` does not source `~/.zshrc`, which holds the direnv hook, so flake tools such as just, mdformat, go and gt are missing (for example `just sync-thoughts` fails with "mdformat is not installed"). Wrap any command that needs those tools:
```
ssh -o BatchMode=yes -o ConnectTimeout=15 coreycole@omarchy.tail5bae7.ts.net 'cd ~/cn/chestnut-flake/<dir> && DIRENV_LOG_FORMAT= direnv exec . <cmd>'
```
- direnv walks up to `~/cn/chestnut-flake/.envrc`, so subdirectories and worktrees under it work too.
- For a directory outside that tree, name the flake root: `DIRENV_LOG_FORMAT= direnv exec ~/cn/chestnut-flake <cmd>`.
- `DIRENV_LOG_FORMAT=` silences direnv's loading messages so output can be parsed.
- Don't use `zsh -ic` or `zsh -lc`: interactive rc files can prompt or hang, and login shells don't reliably load the hook.
- If direnv reports ".envrc is blocked", stop and tell Corey. Don't run `direnv allow` yourself.
