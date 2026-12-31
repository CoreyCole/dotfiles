# Settle Notify

Notifies a lead agent webhook when a Pi Roam session under a **Lead watch** settles (`settled`), waits on a question or approval (`question`), or fails (`error`). Plugin name: `box.settle-notify`.

Reuses the payload fields and authentication approach of `~/.pi/agent/extensions/settled-webhook.ts` while replacing command-based opt-in with a place-level Pi Roam configuration thing (`box.settle-notify.watch`).

## Enabling the Plugin

1. Place this folder in `~/.config/pi/plugins/settle-notify/` (or your server's plugin folder).
2. Install dependencies inside the folder if needed (`npm install --ignore-scripts`).
3. Load it without restarting Pi Roam: **Plugins** page -> **Apply**, or `pi-roam apply`. Apply also delivers any other pending plugin edits.
4. Because `plugin.json` ships with `"default": "off"`, enable the plugin explicitly when ready:
   - CLI: `pi-roam plugin on box.settle-notify`
   - UI: toggle **Settle Notify** on in the **Plugins** page.

## Server Environment Variables

Notifications require the webhook environment variables to be set on the Pi Roam server (workers inherit the server environment):

- `PI_SETTLED_WEBHOOK_URL`: Required `https://` webhook URL.
- `PI_SETTLED_WEBHOOK_KEY`: Required key sent as `Authorization: Bearer <key>` unless overridden.
- `PI_SETTLED_WEBHOOK_AUTH`: Optional explicit `Authorization` header value (overrides `Bearer <key>`).
- `PI_SETTLED_WEBHOOK_DEBUG`: Optional `"1"` to write minimal status lines (`settle-notify: POST status=<code>` or `settle-notify: POST failed`) to stderr without URLs, keys, or raw error text.

If either `PI_SETTLED_WEBHOOK_URL` or `PI_SETTLED_WEBHOOK_KEY` is missing or blank on the server, the worker facet is a complete no-op and sends no notifications even when Lead watch things exist in the workspace tree.

Production delivery enforces `https://` only and never follows HTTP redirects (`redirect: "manual"`).

## Placing and Managing a Lead Watch

Notifications are off by default for every session. Only top-level conversations notify (subagents listed with a `name` in `SessionSettings.conversations` are skipped).

Watching is controlled by the **`box.settle-notify.watch`** (**Lead watch**) configuration thing (`override: true`):

- **Place on a workspace (Pi, project, or folder):** Open the place's **Settings** -> **+ New** -> **Lead watch**. Every session at or below that place inherits the watch.
- **Place on a single session:** Open the session's **Settings** -> **+ New** -> **Configuration** -> **Lead watch**. That session is watched without watching its siblings.
- **Fields:**
  - `label` (optional, max 200 chars): included in the webhook payload as `watchLabel`. If left blank, `watchLabel` falls back to the watch thing's name.
  - `statuses` (optional subset of `["settled", "question", "error"]`): which events notify. Omitted on creation defaults to all three; unchecking all three (`[]`) notifies on nothing.
- **Override here:** At a lower place or session that inherits a watch, choose **Override here** to create a nearer Lead watch (prefilled from the inherited watch's label and statuses). Only the nearest shown watch applies.
- **Disable here:** On an inherited Lead watch at a lower place or session, choose **Disable here** to stop notifications at that place and everything below it with **no fallback** to any higher watch ("Lead is not notified for sessions here"). To turn watching back on below a disabled place, create a new Lead watch there.
- **Live effect:** The worker checks the nearest held watch at dispatch time (after the 500 ms debounce), so placing, editing, or disabling a watch mid-run takes effect on the next notification.

### Starting and Driving Sessions Locally (`ctl` routes & `bin/roamctl`)

`box.settle-notify` contributes loopback-only JSON routes under `/x/box.settle-notify/ctl/` so a local Lead process can manage places, Lead watches, and sessions without a browser or extra model turns:

| Route | Input | Output |
| --- | --- | --- |
| `GET /x/box.settle-notify/ctl/places` | none | `{ places: [{ id, name, path, kind, watched }] }` (no worker wake-up) |
| `POST /x/box.settle-notify/ctl/place` | `{ name, parent?, folder?, watch? }` | Ensure a `Project` under `parent` (default Pi; creates `<home>/.local/share/pi-roam-lead-places/<slug>` if `folder` is omitted) and optionally ensure a Lead watch (`true` or `{ label?, statuses? }`). Returns `{ id, name, path, created, watch }` |
| `POST /x/box.settle-notify/ctl/session` | `{ place, name, model?, prompt? }` | Create a session at `place` (`model` may be `"provider/model[:thinking]"`, `"model[:thinking]"`, or `{ provider, model, thinking? }`; omit for place defaults) and optionally send the first prompt. Returns `{ id, name, place, started }` |
| `POST /x/box.settle-notify/ctl/send` | `{ session, text, whenBusy?, requestId? }` | Send an input (`whenBusy`: `"followUp"` or `"steer"`, authored as plugin `"Lead"`). Returns `{ sent: true }` |
| `GET /x/box.settle-notify/ctl/answer` | `?session=S[&entries=25][&limit=1]` | Read up to `limit` newest final answers from the last `entries` (1..100) Durable entries. Returns `{ session, state, answers }` |
| `POST /x/box.settle-notify/ctl/stop` | `{ session }` | Stop a running session (short-circuits via `Things.factsOf` when idle without waking the worker). Returns `{ stopped }` |
| `POST /x/box.settle-notify/ctl/archive` | `{ session, restore? }` | Archive the session (`restore: true` brings it back), including one directly under Pi. Resolves the parent and calls `Workspace.archiveWorkspace` (the public write of `ThingsStore.setArchived`). Never removes. Returns `{ session, parent, archived }` |
| `GET /x/box.settle-notify/ctl/sessions` | `?place=P` | List direct child sessions under `place` without waking workers. Returns `{ sessions: [{ id, title, state }] }` (`state`: `"running"` or `"idle"`) |

- `place`, `parent`, and `session` accept an exact ID or a `/`-separated name path (with or without the leading `"Root"` segment; `"/"` or `"Pi"` names the root workspace). Missing targets return `404`; ambiguous names return `409` with `candidates`. A workspace that exists but is not a session is refused by `POST archive` with `400`.
- Archive is reversible. `restore` omitted or `false` archives; `restore: true` restores. An already-archived session archived again, or a live one restored, changes nothing. The route never removes a session.
- **Loopback gate:** Routes are registered with `public: true` and accept a request **only** when `request.provenance.kind === "local"`, `request.remoteAddress` is loopback (`127.0.0.0/8`, `::1`, `::ffff:127.*`), and no `Forwarded`, `X-Forwarded-*`, `Tailscale-*`, `Origin`, or `Sec-Fetch-*` header is present (otherwise `403` JSON). Any local OS process on the machine can call them; browser and Tailscale-proxied requests are rejected.

#### `bin/roamctl` CLI

Dependency-free Node script targeting `http://127.0.0.1:<PI_ROAM_PORT|8799>`. Prints compact JSON responses verbatim and exits `1` on errors:

```bash
./bin/roamctl places
./bin/roamctl place --name "vamos v2 migration" [--parent P] [--folder F] [--watch] [--watch-label L] [--watch-statuses settled,error]
./bin/roamctl session --place "vamos v2 migration" --name "Task 1" [--model provider/model[:thinking]] [--prompt T | --prompt-file F]
./bin/roamctl send --session S (--text T | --prompt-file F) [--when-busy followUp|steer]
./bin/roamctl answer --session S [--entries 25] [--limit 1]
./bin/roamctl stop --session S
./bin/roamctl archive --session S [--restore]
./bin/roamctl sessions --place "vamos v2 migration"
```

## Payload Shape

The webhook receives a JSON `POST`:

```json
{
	"source": "pi-settled-webhook",
	"platform": "pi-roam",
	"plugin": "box.settle-notify",
	"eventId": "uuid",
	"timestamp": "2026-12-28T20:00:00.000Z",
	"status": "settled",
	"aborted": false,
	"cwd": "/workspace/project",
	"sessionId": "ses_123",
	"excerpt": "Short redacted last message (max 800 chars)",
	"ts": "2026-12-28T20:00:00.000Z",
	"kind": "agent_settled",
	"session": "ses_123",
	"summary": "First line of redacted message (max 160 chars)",
	"snippet": "Short redacted last message (max 800 chars)",
	"tokens": 12450,
	"contextWindow": 200000,
	"percent": 6.2,
	"tokensOver200k": false,
	"handoffSuggested": false,
	"sessionTitle": "Fix webhook plugin",
	"sessionPath": ["Root", "Engineering", "Fix webhook plugin"],
	"watchLabel": "eng-lead",
	"watchThing": "th_watch_123",
	"conversationId": "1",
	"model": "anthropic/claude-sonnet-4-5",
	"provider": "anthropic",
	"modelId": "claude-sonnet-4-5",
	"reason": "answer"
}
```

- `status` is always one of `"settled"`, `"question"`, or `"error"`.
- An aborted run sends `status: "settled"` with `aborted: true`.
- `sessionPath` is an array of place names from Pi down to the session (keeping Pi's stored root name as returned by `Locate`, with each element redacted; `[]` if `Locate` is unavailable).
- `watchLabel` is the active watch's `label` when non-empty, otherwise the watch thing's name (redacted).
- `watchThing` is the id of the active Lead watch thing.
- `tokensOver200k` and `handoffSuggested` are `true` strictly when context tokens `> 200000`.
- Optional fields `reason`, `requestId`, and `promptKind` (`"ask" | "approval" | "question"`) are included when applicable.
- Configured secrets, common credentials (Bearer tokens, API keys, JWTs, PEM private keys), and all HTTP(S) URLs (including sign-in/device links) are redacted from payload text, `sessionTitle`, `sessionPath`, and `watchLabel` before sending.

## Pi Roam API Mapping

- **Contract & server facet:** `contract.ts` declares `LeadWatchKind` (`box.settle-notify.watch`, `override: true`, `read` at Viewer, `edit` and `make` at Editor) with per-field methods `setLabel` and `setStatus`; `server.ts` serves it via `thingServer` backed by `settleNotifyPlugin.thingValue` (no custom store, no `ServerCommands`) and registers loopback-only `Http` routes (`/x/box.settle-notify/ctl/*`) and the `box.settle-notify.sessions-here` `Selection` via `ctl.ts`.
- **Web facet:** `web.tsx` registers `thingPage` with `configuration: true`, a make form using `useOverriddenStart`, a Settings part reading `["label", "statuses"]`, `hiddenLine` wording, and `messages.ts` translations.
- **Worker facet:** `worker.ts` registers `thingHarness(self, LeadWatchKind, () => ({}))` so `HeldThings` holds active watches, reads the nearest held watch (`list.at(-1)`) at dispatch time (waiting briefly if `HeldThings` is still `undefined` on cold start), and holds `Locate` via `self.open` (released on cleanup) for `sessionPath`.
- **Run, tool & approval hooks:** `GenerationTask` (`beforeRequest`, `afterResponse`, `onRunEnd`), `ToolTask` (`afterTool` for `ask`, `ask-elevation`, `request`, always returning `undefined`), `SessionHarness.durable.watchTaskGraph` (for `RequestSettled` sleeps), `WorkerRuntime.atEnd`, and `WorkerBusy`.

## Limitations

- **Server env vars required:** Users can create Lead watch things in the UI even when `PI_SETTLED_WEBHOOK_URL` or `PI_SETTLED_WEBHOOK_KEY` is unset on the server, in which case the worker silently skips delivery.
- **Deleting a hidden intermediate watch re-exposes an ancestor watch:** If Pi has a watch, Project overrides it, and Subproject clicks **Disable here** on Project's watch, later deleting Project's watch removes that hide switch so Pi's watch reaches Subproject again.
- **Disable here requires an inherited watch:** **Disable here** is only offered at places where a watch already comes down from above; you cannot pre-emptively disable watching before an ancestor watch exists.
- **Quiet places hide inherited watches:** Any workspace with "Inherit things from above" turned off (`showsThings: false`) hides inherited Lead watches unless a watch is placed directly there or below.
- **Approval-gate details:** `watchTaskGraph` reports that a tool call is parked waiting on approval (with `requestId`) without exposing full approval prompt contents because `SessionRequests` only exposes request status metadata to workers.
- **Deduplication & delivery:** Deduplication state is in-memory per worker process (a worker restart while an approval task is still sleeping may send one fresh approval notice on reconnect). Delivery is best-effort with a 3-second timeout and no retries; failures never crash or alter the Roam session.
- **Question heuristic:** A final assistant message ending in `?` is also reported as `question`.
