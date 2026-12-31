# Settle Notify redesign: place-level "Lead watch"

Status: design note for review, before implementation. Draft plugin `box.settle-notify` (untracked, default off, not applied).

## Goal

Replace the `/lead-subscribe` / `/lead-unsubscribe` text opt-in (and the side config file) with a place-level thing.
Starting a watched session means starting it under a place that has a watch in effect. No command to type.

## 1. Thing kind: `box.settle-notify.watch` ("Lead watch")

- Declared in `contract.ts` with `settleNotifyPlugin.thing("watch", ...)`.
- **Semantics: `override: true`.** Justification: a watch is one on/off setting for a place and everything below it.
  With `override`, one watch per place, and the nearest shown one applies. "Disable here" on a watch from above hides
  every watch of the kind from above at that place and below, with **no fallback** to one further up
  (`docs/plugins.md` §2, `override` row). That is exactly "turn it off below this point".
  Additive would be wrong: Disable here on an additive kind hides only that one thing, so a second watch elsewhere on
  the path would keep the session watched, and turning a subtree off would mean disabling each watch one by one.
  To turn watching back on below a disabled place, make a watch there (Override here / + New): a nearer one applies.
- Not `appliesOnlyBelow`: a watch must be placeable on a session itself (a leaf), so one session can be watched
  without watching its siblings.
- Fields (optional), stored as one value per thing (`<plugin>.thingValue`, no store; `docs/plugins.md` §3):
  - `label`: short text, included in the payload as `watchLabel`.
  - `statuses`: subset of `["settled", "question", "error"]`; left out means all three.
  - Make input may set them; methods `setLabel`, `setStatuses` change one field each.
- Roles: Roam's normal ones only. `make: { atLeast: editor }`; read at Viewer; edit at Editor. No `placeAtLeast`,
  no extra checks. Corey: do not over-engineer security past what Roam does.
- Page: `web.tsx` registers `thingPage` with `configuration: true`, a small settings part for label and statuses,
  and `hiddenLine` wording for "not watched here". If a page facet is awkward, a kind with no `thingPage` still
  counts as configuration (`docs/plugins.md` §2).
- Worker reads it: the worker facet registers `thingHarness(self, LeadWatchKind, () => ({}))` so the holding holds
  the kind (`plugins/sessions/holding.ts` `wantsOf` holds a kind only when its part is defined). The held list is
  "what session's agent party is given there" (`plugins/sessions/own.ts` `AgentThings`), so things hidden by
  Disable here are not in it. For an override kind the nearest held one is the one in effect. Review must confirm
  hidden things are absent from the holding.
- Watched = at least one held `box.settle-notify.watch` thing. Checked at send time (as opt-in is today), so a
  watch placed or disabled mid-run takes effect on the next notification.
- Remove: `/lead-subscribe` scanning, persisted subscription file, the config file
  (`PI_ROAM_SETTLE_NOTIFY_CONFIG`, `allSessions`, `sessionIds`, `titlePrefixes`).

## 2. Payload

- `status`: `"settled"` (was `"idle"`), `"question"`, `"error"`. Matches
  `~/.pi/agent/extensions/settled-webhook.ts`.
- An abort: `status: "settled"`, `aborted: true`.
- Add `sessionTitle` (already present) and `sessionPath`: the place path from Pi down to the session.
  Workspace info has `name` and `parent` but no path (`dist/src/things/workspace.d.ts` `WorkspaceInfo`), so the
  path is built by walking parents if the worker can read ancestor names; otherwise send what is readable
  (session name, parent id) and say so in the README. Review should find the supported way.
- Add `watchLabel` when the watch in effect has one, and `watchThing` (its id).
- Keep `kind: "agent_settled"`, token flags (`tokensOver200k`, `handoffSuggested` at > 200000), redaction,
  500 ms debounce, dedupe, question approximation (ask / request / elevation tools, parked approvals, final "?").
- Internal names that say "idle" (e.g. `cancelPendingIdle`) may be renamed to "settled".

## 3. Starting a session from code (investigate, cite paths)

Known so far:
- Server code can make a session: `docs/recipes.md` "I want to make a session and send it an input" and
  "I want to make a workspace and things in it from server code": `makeWorkspace(things, SessionWorkspace,
  { workspace, name, input: { model }, by }, ctx)` from `/v1/server`. Input takes `model`, `location`,
  `shared`, `opensWith` (`plugins/sessions/contract.ts` `SessionWorkspace`).
- First prompt: `SessionControl { session }` `send(...)`, server only (`docs/sessions.md` "Server code and a
  session", `plugins/sessions/session-control.ts`).
- `plugins/sessions/start.ts` `SessionStart` only starts an existing session's worker; it does not create.
- Agents: `plugins/sessions/session-tools.ts` `make` makes a session, but "A made session's agents wait for a
  person's message: Send is a people's tick."
- Outside trigger: `ServerCommands` (`dist/src/api/v1/server.d.ts`) are reached over the data directory's local
  socket, "only the owner's processes reach it" (`dist/src/server.js` `answer`), but the `pi-roam` CLI only sends
  its built-in command names; there is no generic "run a plugin command". Plugin HTTP routes live under
  `/x/<name>/` (`docs/plugins.md` §5) and are held as the signed-in person.

Decision rule: add a small server-side "start watched session" only if there is a supported way for Lead (outside
Roam, on the box) to call it. If the only way is speaking the private socket protocol, do not do that; report it as
the closest option. Otherwise the closest option is: a person or an agent inside Roam makes the session under a
watched place (UI + New, or the agents' `pi__sessions__session__make`), and the watch thing makes it notify.

## Out of scope

No `pi-roam apply`, no restart, no enabling, no commit. Tests use a local mock HTTP server only.


## Decisions after agy's review (reviews/agy-design-review.md)

- Keep `override: true`, no `appliesOnlyBelow`. Document the catches: deleting a hidden intermediate watch re-exposes an ancestor watch; Disable here is only offered where a watch already comes down; a quiet place (`showsThings: false`) hides watches.
- Worker holds the kind via `thingHarness(self, LeadWatchKind, () => ({}))`; nearest watch is `list.at(-1)`. `read` stays available to agents.
- Check the watch at dispatch time (inside the controller's post), not only at schedule time, so a watch placed, disabled, or edited during the debounce counts, and so a cold worker whose `HeldThings` is still `undefined` does not drop a parked-approval notice. If `HeldThings` is still `undefined` at dispatch, wait for it briefly (bounded, a few seconds) before deciding; if still unknown, do not notify.
- `sessionPath`: `string[]` of place names from Pi down to the session, from `Locate` (`@earendil-works/pi-roam/v1`), held with `self.open` and released on cleanup. Keep Pi's stored root name as `Locate` gives it. Redact each element. If `Locate` is unavailable, send `[]`.
- Add `web.tsx`: `thingPage` titled "Lead watch", `configuration: true`, make form (label, statuses) using `useOverriddenStart`, settings part with `read: ["label", "statuses"]`, `hiddenLine` "Lead is not notified for sessions here". `messages.ts` for tick labels; contribute translations.
- Stored value `{ label: string, statuses: Status[] }`, `empty: { label: "", statuses: ["settled","question","error"] }`. Make input fields optional; left out means defaults. Stored `statuses: []` means notify on nothing. Change one status with `setStatus({ status, on })`, not a whole-list setter. `setLabel` is fine.
- `watchLabel`: the watch's label if non-empty, else the watch thing's name.
- Status rename must cover every behavioral `"idle"` comparison (controller.ts pending replacement and cancel checks, worker.ts epoch check), not just the payload.
- Keep `scanConversationEntries`'s question-clearing and recent-entry jobs; remove only subscription scanning and persistence.
- Session creation: do NOT add a ServerCommands entry or an HTTP route. Server code can create and prompt, but no supported outside trigger exists (see report). Document the closest option.
- Version 0.2.0 in plugin.json, package.json, CHANGELOG. Add `exports` for contract. Include `*.tsx` in tsconfig.


## 4. Local session-control routes for the Lead (v0.3.0)

Goal: the Vamos Lead drives Roam sessions from the shell with curl / bin/roamctl: no browser, compact JSON, no extra model turns.
Approach review: reviews/agy-approach-review.md recommends (a), loopback HTTP routes in this plugin plus roamctl, as a clear pick.

### Routes

All under /x/box.settle-notify/ctl/, contributed to Http from the server facet (contribute(host, settleNotifyPlugin.id("ctl-routes"), ...)).
Responses are compact JSON; errors are { "error": "<short message>" } with 400/403/404/409.

| Route | Input | Output |
| --- | --- | --- |
| GET places | none | { places: [{ id, name, path, kind, watched }] }: every place (non-session workspace) with its name path from Pi and whether a Lead watch is in effect there |
| POST place | { name, parent?, folder?, watch? } | ensure a place named name under parent (id or name path; default Pi); if watch is true or {label?, statuses?}, ensure a Lead watch on it. { id, name, path, created, watch } |
| POST session | { place, name, model?, prompt? } | create a session at place (id or name path), optional model (omit: place defaults), optional first prompt. { id, name, place, started } |
| POST send | { session, text, whenBusy? } | { sent: true } |
| GET answer | session, entries? (default 25 raw entries scanned), limit? (default 1) | { session, state, answers: [text...] } newest last, compact text |
| POST stop | { session } | { stopped } |
| GET sessions | place | { sessions: [{ id, title, state }] } with state running/idle, without starting workers |

place/parent/session accept an id or a /-separated name path (e.g. "vamos v2 migration"). Ambiguous names: 409 with the candidates.

### Loopback-only

- No declarative loopback option exists in HttpRouteOptions; Roam's admission already classifies each request as request.provenance.kind local / remote / relayed.
  local only when the connection is loopback, Host is a loopback name with the port, and no Forwarded/X-Forwarded-* header is present.
  tailscale serve keeps the public Host, so its requests are remote; if it rewrote Host, its X-Forwarded-* makes admission refuse them (403) before the handler.
- Handler gate: accept only if provenance.kind === "local", remoteAddress is loopback (127.0.0.0/8, ::1, ::ffff:127.*), and no header starts with tailscale- or is forwarded / x-forwarded-*. Else 403.
- Sign-in: routes are deny-by-default (401 without a principal). A shell curl has no Roam sign-in, so the routes are { public: true }.
  Tradeoff: any process on this box (any local OS user) can call them, as can a same-origin browser tab on 127.0.0.1:8799. The alternative is Roam's owner Bearer token (pi-roam login --link + owner sign-in), which stores a long-lived owner credential for the Lead; that is extra auth past what Roam does for local owner processes (its server.sock trusts the OS user with no token). Pick: public: true + the local gate, and also reject requests carrying Origin or Sec-Fetch-* headers (browser requests), which curl does not send.

### Principal and authorship

- Handlers act through ServerRuntime.host.root(...) as the server (server-only contracts: Things, makeWorkspace, makeThing, SessionControl).
- makeWorkspace / makeThing by: the Pi owner person ({ kind: "person", person: owner }), as the rc-ops recipe does, so the owner is the maker.
- SessionControl.send author: { kind: "plugin", plugin: "box.settle-notify", name: "Lead" } for sends and the first prompt, unless Roam requires a person author; then the owner.

### Places

Roam has no generic folder kind; a place is a Project (pi.coding.project), which needs a folder. POST place takes folder; when omitted, use a per-place directory under ~/.local/share/pi-roam-lead-places/<name> created if missing (review to confirm Project accepts that).

### roamctl

bin/roamctl (node, no deps): roamctl places, roamctl place --name N [--parent P] [--folder F] [--watch], roamctl session --place P --name N [--model M] [--prompt T | --prompt-file F], roamctl send --session S (--text T | --prompt-file F), roamctl answer --session S [--entries N] [--limit N], roamctl stop --session S, roamctl sessions --place P. Port from PI_ROAM_PORT, default 8799; always http://127.0.0.1:<port>. Prints the JSON response as-is; exit 1 on error.

### Decisions after ctl review (reviews/agy-ctl-design-review.md)

- Always return JSON errors (`{ kind: "json", status, value: { error, ... } }`), never `{ kind: "error" }` (which Chord renders as plain text), and catch `HttpFailure` from `request.json()` so malformed/oversized bodies also return compact JSON `400`/`413`.
- Use `ServerRuntime.host.root` as server for `Things`, `People`, `Gives`, `SelectionList`, `SessionModels`, `SessionControl`, `makeWorkspace`, and `makeThing`; use owner-principal `host.root(..., { principal: ownerPrincipal })` for `RolePlaces`, `ThingsList`, and updating an existing `LeadWatchKind` (those contracts refuse `{ kind: "server" }`). Pass the concrete Pi id from `Things.pi()` to `RolePlaces`, not `PI_WORKSPACE` (`""`).
- `POST place`: `Project`'s `placedFolder` requires an existing absolute directory. When `folder` is omitted, create a sanitized directory under `path.join(ServerRuntime.home, ".local/share/pi-roam-lead-places", slug)` before `makeWorkspace` (so tests stay inside their temp home); expand leading `~/` against `ServerRuntime.home`. Reuse an existing direct non-leaf child of `name` under `parent` (409 if ambiguous). Ensure `LeadWatchKind` idempotently (check `ThingsList` `from: "here"` first so `override: true` does not throw `oneHere`; update label/statuses when an object is supplied).
- `POST session`: `SessionWorkspace.input.model` requires `ModelChoice` (`{ provider: ProviderId, model: ModelId, thinking: ThinkingLevel }`), not a bare string. Accept either a `ModelChoice`-like object or a compact string (`provider/model[:thinking]` or `model[:thinking]`) resolved against `SessionModels { workspace, agents: "new" }` (404 if unoffered, 409 if ambiguous).
- `POST send` and `POST session` first prompt use plugin author `{ kind: "plugin", plugin: "box.settle-notify", name: "Lead" }` (per `docs/sessions.md` for non-signed-in server sends; note plugin inputs keep `onAbort: "keep"`).
- `GET places` computes `watched` via `Gives { workspace, callerKey: NEW_AGENTS }` without waking workers. `GET sessions` lists direct child sessions via a server-held `SelectionList` (`depth: "here"`, `kinds: [SessionWorkspace]`) without waking workers. `POST stop` checks `Things.factsOf` first and returns `{ stopped: false }` for idle sessions without opening `SessionControl`.
