# Control Routes Design Review (`DESIGN.md` §4, v0.3.0)

Audited against installed Pi Roam `1.12.0` (`<roam>` = `~/.local/share/pi/install/current/node_modules/@earendil-works/pi-roam`) and `@earendil-works/chord` (`<chord>`).

## Point-by-Point Audit

1. **Route contribution & `public: true` — Confirmed (with JSON error correction)**
   - `Http`, `HttpRequest`, `HttpResponse`, `HttpRouteOptions` are re-exported from `@earendil-works/pi-roam/v1/server` (`<roam>/dist/src/api/v1/server.d.ts:22`). Contribute via `contribute(host, settleNotifyPlugin.id("ctl-routes"), (self) => self.contribute(Http, { routes }))` (`<roam>/plugins/files/upload.ts:38-49`).
   - `settleNotifyPlugin.route("ctl/<name>")` yields `/x/box.settle-notify/ctl/<name>` (`<roam>/dist/src/api/v1/shared/plugin.js:94`).
   - `public: true` bypasses Chord's deny-by-default 401 gate (`<chord>/dist/node/http/router.d.ts:11-16`, `http.js:161-162`).
   - **Correction:** Do not return `{ kind: "error", status, message }` (Chord renders plain text, `response.d.ts:59-60`). Always return `{ kind: "json", status, value: { error } }`, and catch `HttpFailure` from `request.json()` (`http.js:222-226`) so malformed/oversized JSON bodies also return compact JSON `400`/`413`.

2. **Provenance & loopback-only gate — Confirmed**
   - `HttpRouteOptions` has no loopback flag (`<chord>/dist/node/http/router.d.ts:11-16`).
   - Chord's `admit()` (`<chord>/dist/node/http/admission.js:12-38`) sets `provenance: { kind: "local" }` only when `Host` is a loopback name (`127.0.0.1`, `localhost`, `[::1]`) with the listening port, `connection.localAddress` is loopback, and `!request.forwarded()`. Requests via `tailscale serve` get `provenance.kind === "remote"` (public `Host`) or 403 before the handler (`X-Forwarded-*` on loopback `Host`).
   - Because `originAccepted` still permits cross-site `GET` (`admission.js:61-65, 134`) and same-origin loopback browser tabs, the handler gate enforces all four checks: `provenance.kind === "local"`, loopback `remoteAddress` (`127.0.0.0/8`, `::1`, `::ffff:127.*`), no `forwarded` / `x-forwarded-*` / `tailscale-*` headers, and no `origin` / `sec-fetch-*` headers (else 403 JSON).

3. **`ServerRuntime.host.root` & principals — Confirmed (with owner-scoped read addition)**
   - Inside a `public: true` route, `ctx.principal` is `undefined`, so `ctx.get(...)` on things/remote objects fails with 403 (`<chord>/dist/node/http/http.js:161-174, 228`).
   - Server facet reads `self.registry(ServerRuntime)` (`<roam>/dist/src/api/v1/server.d.ts:323`, `<roam>/plugins/backup/catch-up.ts:242`) and calls `runtime.value.host.root(fn, ctx)` (`<chord>/dist/host/host.d.ts:437`) for server-only contracts (`Things`, `People`, `Gives`, `SessionControl`, `SessionModels`, `SelectionList`, `makeWorkspace`, `makeThing`).
   - **Addition:** `RolePlaces`, `ThingsList`, and `Workspace` refuse `{ kind: "server" }` (`<roam>/dist/src/things/list-objects.js:295, 544-573`; `workspace-object.js:154-165`). Call `host.root(fn, ctx, { principal: { kind: "person", person: owner.person, name: owner.name } })` (`host.d.ts:437`) for those reads.

4. **`makeWorkspace` for `Project` (`POST place`) — Corrected (folder must exist & be absolute; use `ServerRuntime.home`)**
   - Roam has no generic folder workspace kind (`<roam>/docs/recipes.md:1661-1663`). `Project` (`@earendil-works/pi-roam/v1/coding`, `plugins/coding/contract.ts:15-35`) takes `{ folder: TypedPath, machine?, model?, private? }`.
   - `Project`'s `making` (`<roam>/plugins/coding/project.ts:20-53`) calls `placedLocation` -> `placedFolder` (`<roam>/dist/src/placed-folder.js:10-25`), which requires `isFullPath(path)` (rejects relative paths and `~/...`, `<roam>/dist/src/api/v1/shared/full-paths.js:51-59`), `realpath` success, and `kind === "directory"`.
   - **Correction:** When `folder` is omitted, compute a sanitized directory under `path.join(runtime.home, ".local", "share", "pi-roam-lead-places", slug)` (using `ServerRuntime.home`, `server.d.ts:104`, so tests stay inside their temp home) and `mkdir(..., { recursive: true })` before `makeWorkspace`. If caller passes `~/...`, expand against `runtime.home`; reject non-absolute paths with 400. Pass `by: { kind: "person", person: owner.person }` (`<roam>/docs/recipes.md:1639-1657`).

5. **`makeThing` for Lead watch (`POST place` with `watch`) — Corrected (idempotent against `override: true`)**
   - `makeThing(things, LeadWatchKind, { workspace, name, input, by }, root)` works (`<roam>/dist/src/things/things-object.js:121-125`), **but** `LeadWatchKind` has `override: true`, so a second `makeThing` in the same workspace throws `invalid/args` (`oneHere`, `<roam>/dist/src/things/tree.js:554-558`).
   - **Correction:** Check `ThingsList { workspace, kind: LeadWatchKind.name, from: "here" }` (as owner) first. If a watch already lives directly on the place, reuse it (applying requested `label` / `statuses` via `setLabel` / `setStatus` when `watch` is an object); otherwise create one with `makeThing`.

6. **`makeWorkspace` for `SessionWorkspace` & model choice shape (`POST session`) — Corrected**
   - `makeWorkspace(things, SessionWorkspace, { workspace, name, input, by }, root)` works (`<roam>/plugins/sessions/session.ts:17-44`, `<roam>/docs/recipes.md:2776-2818`); omitting `model` inherits nearest `SessionDefaults`.
   - **Major correction on `model`:** `SessionWorkspace.input.model` is `ModelChoice` = `{ provider: ProviderId, model: ModelId, thinking: ThinkingLevel }` (`<roam>/plugins/harness/contract.ts:95-123`), where `provider` is the **provider thing's ID** (not `"anthropic"`), and `modelOfferedCheck` (`<roam>/plugins/sessions/choice-checks.ts:48-55`) checks `SessionModels { workspace, agents: "new" }`.
   - **Correction:** Accept either a `ModelChoice` object (`{ provider, model, thinking? }`) or a string (`"<provider>/<model>"`, `"<provider>/<model>:<thinking>"`, or `"<model>"`), resolved against `SessionModels { workspace: placeId, agents: "new" }.list({})` (`<roam>/plugins/providers/session-models.ts:91-92`, `contract.ts:575-583`) by provider thing id, `row.name`, or `row.providerName` + exact `info.model` (defaulting `thinking` to `"medium"` if `info.reasoning`, else `"off"`; 404 if unoffered, 409 if ambiguous across providers).

7. **`SessionControl` (`send`, `answer`, `stop`) & author shape — Confirmed (with idle-stop guard)**
   - `SessionControl { session }` (`<roam>/plugins/sessions/contract.ts:800-811`, `session-control.ts:42-104`) is server-only (`serverOnly`, lines 122-123) and runs on the worker (`hostAddress: Session({ session })`).
   - **Author shape confirmed:** `InputAuthor` (`<roam>/plugins/harness/contract.ts:138-151`) accepts `{ kind: "plugin", plugin: "box.settle-notify", name: "Lead" }`, which `<roam>/docs/sessions.md:214-216` explicitly recommends when acting without a signed-in person. (Note: `inputDraft` sets `onAbort: "keep"` for plugin authors, `harness/contract.ts:294-296`, so queued plugin sends survive Stop.)
   - `answer`: `SessionControl.answer({ entries })` caps `entries` at `ANSWER_ENTRIES_MAX = 100` (`sessions/contract.ts:788`) and returns `{ state: "working" | "idle", answers: [{ text, at, author }] }` oldest-first. Default `entries = 25` (validate `1..100`), default `limit = 1` (validate `1..100`), slice `.slice(-limit)` and return compact `answers: string[]`.
   - **Correction for `stop`:** Check `Things.factsOf({ rows: [sessionId] }, root)` (`things-object.js:64`) first so an already-idle session (`summary.busy === 0 && summary.run !== "busy" && attention !== "working"`) returns `{ stopped: false }` without opening `SessionControl` and waking its worker.

8. **Listing places and sessions without waking workers — Corrected (use `RolePlaces` + `Gives(NEW_AGENTS)` and `SelectionList`)**
   - **Places (`GET places`):** Hold `RolePlaces { under: pi, kind: "", containers: true, makes: "", activity: false }` as owner (`<roam>/dist/src/things/lists.d.ts:1230-1260`). **Catch:** pass the real `pi = await things.pi({}, root)`, NOT `PI_WORKSPACE` (`""`), because `admitStanding` (`list-objects.js:560-564`) and `RolePlacesView.#rootsNow` (`role-places.js:126`) do not resolve `""`. Each row includes `workspace`, `kind`, `name`, and `path` from Pi.
   - **Effective watch (`watched`):** Hold `Gives { workspace, callerKey: NEW_AGENTS }` as server (`<roam>/dist/src/things/contract.server.js:912-916`, `access-rules.js:268-276`). A place is `watched` iff `answers` contains an entry with `kind === LeadWatchKind.name` and `ticks.includes("read")` (honors `override: true`, Disable here, and `showsThings: false`, with zero worker wake-ups).
   - **Sessions (`GET sessions`):** Register a server-held `Selection` (`depth: "here"`, `kinds: [SessionWorkspace]`, `sort: []`) via `serveSelections` (`<roam>/dist/src/things/selection-list.js:15-19`, `world-view.js:709-710`, `<roam>/docs/sessions.md:240-242`) and page via `SelectionList` until `!moreAfter`. Derive `state: "running" | "idle"` from `summary.busy > 0 || summary.run === "busy" || attention === "working"` — zero worker wake-ups.

9. **Resolving names to ids — Confirmed (with Root-prefix normalization)**
   - Pi's stored name is `"Root"` (`<roam>/dist/src/things/tree.js:24`). Match inputs in order: (1) exact workspace/session id (O(1) fast path for sessions via `WorkspaceKindOf` + `archivedOf`), (2) exact full path (matching with or without the leading Pi root segment, plus `"Pi"`/`"Root"`/`"/"` for Pi), (3) leaf name when input has no `/`. Return 404 when unmatched and 409 `{ error, candidates }` when ambiguous.

## Corrected Decisions to Implement

- Serve all 7 routes under `/x/box.settle-notify/ctl/` with `{ public: true }`, strict loopback/header gate (403 JSON), compact JSON errors (`{ error }` + `candidates` on 409), and `request.json()` with `HttpFailure` handling.
- Use `ServerRuntime.host.root` as server for `Things`/`People`/`Gives`/`SelectionList`/`SessionModels`/`SessionControl`/`makeWorkspace`/`makeThing`, and owner-principal `host.root` for `RolePlaces`/`ThingsList`/existing watch edits.
- `POST place`: resolve `parent` (default Pi), reuse existing direct non-leaf child of `name` (409 if multiple); otherwise `mkdir` default folder under `path.join(runtime.home, ".local/share/pi-roam-lead-places", slug)` and create `Project`; ensure `LeadWatchKind` idempotently when `watch` is truthy.
- `POST session`: accept `ModelChoice` object or string (`provider/model[:thinking]` / `model`) resolved via `SessionModels`; optionally send first prompt with plugin author `{ kind: "plugin", plugin: "box.settle-notify", name: "Lead" }`.
- `POST send`: accept `{ session, text, whenBusy?, requestId? }`, send via `SessionControl.send` with plugin author.
- `GET answer`: accept `session`, `entries` (default 25, 1..100), `limit` (default 1, 1..100); return `{ session, state, answers }`.
- `POST stop`: short-circuit idle sessions via `Things.factsOf` before calling `SessionControl.stop`.
- `GET sessions`: list direct child sessions of `place` via server `SelectionList` (`state: "running" | "idle"`), no worker wake-ups.
