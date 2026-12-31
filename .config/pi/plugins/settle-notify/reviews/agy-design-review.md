# Design Review: `box.settle-notify` Place-Level "Lead watch"

Reviewed against:
- Design note: `/home/box/dotfiles/.config/pi/plugins/settle-notify/DESIGN.md`
- Existing draft: `README.md`, `plugin.json`, `plugin.ts`, `package.json`, `tsconfig.json`, `worker.ts`, `config.ts`, `controller.ts`, `payload.ts`, `redaction.ts`, `webhook.ts`, `test/`
- Parity reference: `/home/box/dotfiles/.pi-config/agent/extensions/settled-webhook.ts` and `lead-subscribe.ts`
- Installed Pi Roam `1.12.0` under `/home/box/.local/share/pi/install/current/node_modules/@earendil-works/pi-roam/` (abbreviated `<roam>/` below) and `@earendil-works/chord` (`<chord>/`)

---

## 1. Is `override: true` the right semantics for "Lead watch"?

**Verdict: Yes**, `override: true` (with `appliesOnlyBelow` omitted/`false`) is the right semantics for "turn notifications off below a place with no fallback, and allow per-session watches." It matches Roam's documented and implemented model, with **six concrete catches** to account for.

### Verified behavior

- **Disable here suppresses all watches from above with no fallback:** In `<roam>/dist/src/things/rules.js:25-53`, `accessHere` calls `quietKinds(above, own, kinds)`. Whenever any switch at `own` sets `shown: false` on a thing from above whose kind has `override: true` (`kinds.overrides(given.kind)`), `quietKinds` adds that kind to `quiet`, which makes `shownByDefault` `false` for every thing of that kind in `above.things` (`rules.js:32-33`). Thus hiding the nearest inherited watch at place `B` hides both it and any higher ancestor watch (e.g. at Pi), with no fallback.
- **Can live on a session leaf:** In `<roam>/dist/src/things/tree.js:456-470` (`makeRefusal`, `belowRefusal`) and `<roam>/dist/src/things/makes.js:105-115` (`makeRefusalOf`), leaf workspaces only reject workspace kinds and thing kinds with `appliesOnlyBelow: true`. Leaving `appliesOnlyBelow` omitted (`false`) allows a Lead watch to be created directly on a session leaf, and `oneHere` (`tree.js:447-450`) enforces at most one watch living at that place.
- **Can re-enable at or below a disabled place:**
  - At the disabled place `B` itself: `accessHere` adds `own.things` unconditionally after processing `above.things` (`rules.js:35-36`), so creating a watch at `B` re-enables watching at `B` and below.
  - Below `B` (e.g. at subproject `C` or a session leaf under `B`): `B`'s `accessHere` omits all watches from above, so `C` receives none from `above.things`, and creating a watch at `C` places it in `C`'s `own.things`, re-enabling watching at `C` and below.
- **Private sessions under a watched place stay watched:** `private: true` stops role rows from above (except Admin), not things from coming down (`rules.js:25-37`). In `<roam>/dist/src/things/thing-rung.js:31-44` (`thingRole`), a session's own agent (`Editor` on the session, `none` on the parent) gets `lowerRole(Editor, Participant) = Participant` on things coming down from above, which satisfies `read: { atLeast: viewer }`.

### Catches

1. **Deleting a hidden intermediate watch silently re-exposes an ancestor watch.**
   Suppose Pi has watch `W1`, Project `P` has watch `W2`, and Subproject `S` clicks "Disable here" on `W2` (storing switch `(S, W2) = false`). If `W2` is later deleted at `P`, `removeThing` deletes all switches referencing `W2` (`<roam>/dist/src/things/tree.js:319`: `tx.deleteWhere(t.switches, (w) => eq(w.itemKey, item))`). `quietKinds` at `S` then sees no `false` switch, so `W1` from Pi suddenly comes down to `S` again.
2. **You cannot pre-emptively disable watching at a place with no watch above it.**
   `switchRefusal` (`<roam>/dist/src/things/tree.js:565-579`) refuses `hideThing` unless `comesDownTo(asks, workspace, item.thing)` is true. If a watch is later added at Pi, every place below inherits it until explicitly disabled there.
3. **Quiet places (`showsThings: false`) hide the watch automatically.**
   In `rules.js:32`, `shownByDefault = (own.showsThings || kinds.placeAtLeast(given.kind) !== undefined) && !quiet?.has(given.kind)`. Because `placeAtLeast` is omitted, any workspace with "Inherit things from above" turned off hides inherited Lead watches (probably fine/expected, worth documenting).
4. **Explicit `shown: true` switch edge case.**
   In `rules.js:33`, `own.switches.get(thingItemKey(thing)) ?? shownByDefault` lets an explicit `shown: true` switch on an older ancestor watch survive a `false` switch on a nearer watch at the same place. Unlikely in normal UI flows, but technically possible.
5. **Session's own agent can delete a watch placed directly on its session leaf.**
   A session's own agents get `Editor` on their session (`<roam>/dist/src/things/tree.js:80`). On `Workspace` (`<roam>/dist/src/things/workspace.js:272-274`), `hide` is `{ people: editor, agents: admin }` (so the session's agent cannot hide an inherited watch), **but `move` is `editor` for `"all"`**, and `move` gives `removeThing` (`workspace.js:230-232`). With `placeAtLeast` omitted, a session's own agent can call `pi__things__workspace__remove` on a watch living on its session leaf (and if `make`/`edit` omit `for` / agent rung overrides, agents with Editor are granted `edit` too). Since Corey explicitly asked not to over-engineer security beyond Roam defaults, accept this consciously or set `make: { atLeast: { people: editor, agents: admin } }` / `edit: { atLeast: { people: editor, agents: admin } }` as Roam's other config kinds do (`docs/plugins.md` §2 `atLeast` row).
6. **Multiple watches can be held simultaneously when not disabled.**
   `override: true` does **not** filter ancestor watches out of `accessHere` (`rules.js:30-36`). If Pi has `W1` and Project `P` has `W2`, a session under `P` sees **both** `W1` and `W2` in `HeldThings`, ordered farthest-first / nearest-last. Worker code must always pick `list.at(-1)` (the nearest), never `list[0]`.

---

## 2. Can the worker read active watches via `HeldThings` with `thingHarness(..., () => ({}))`?

**Verdict: Yes**, with important caveats about reading `ref` state, startup timing, and nearest-last selection.

### Verified chain

1. **Empty part `() => ({})` is sufficient to make the kind held:**
   - `thingHarness(self, LeadWatchKind, () => ({}))` (`<roam>/plugins/harness/thing-harness.ts:107-121`) registers `{ kind: LeadWatchKind.name, info: LeadWatchKind.info, part }` in `ThingHarnessParts`.
   - `serveHolding` (`<roam>/plugins/sessions/holding.ts:53-98`) feeds `ThingHarnessParts` into `wantsOf` (`holding.ts:112-146`). Line 127 checks:
     ```ts
     if (own?.part !== undefined) want(own.info.contract, kind);
     ```
     Omitting the part (`thingHarness(self, LeadWatchKind)`) would **not** hold the kind; passing `() => ({})` makes `own?.part !== undefined` true, so the holding opens a `Reference` for every given thing of `LeadWatchKind` and publishes it in `HeldThings` under key `LeadWatchKind.name` (`holding.ts:422-450`).
   - In `<roam>/plugins/harness/agent-parts.ts:487-567`, returning `{}` from a part is valid (`ExactPart<{}>`), registers no tools/hooks/sections, and triggers no namespace warning (`codeMode` is `false` when `tools` is empty, `agent-parts.ts:547-554`).
2. **Things hidden by "Disable here" are guaranteed absent from the holding:**
   - `holding.ts:64` holds `AgentThings { session }`.
   - `serveAgentThings` (`<roam>/plugins/sessions/agent-things.ts:34-94`) subscribes to `Gives { workspace: session, callerKey: caller }` (the session's worker/agent principal).
   - `Gives` (`<roam>/dist/src/things/admission.js:110-118`) attaches to `World.attach`, which computes answers in `World.#answers` (`<roam>/dist/src/things/world.js:2366-2394`) by iterating **only** `this.#accessOf(view.workspace).things`.
   - Hidden things (whether hidden by `hideThing`, by `override` quieting, or by `showsThings: false`) are excluded from `accessHere` (`rules.js:25-37`), so they never appear in `Gives`, never appear in `AgentThings`, and never appear in `HeldThings`.
   - Note: `read` tick MUST remain accessible to agents (default `for: "all"`, `atLeast: viewer`). If `read` were `for: "people"`, `thingAnswer` would return `undefined` (`rules.js:81-84`) and nothing would ever be held (`docs/harness.md`, "No tick, not held").
3. **Ordering and reading fields:**
   - `AgentThings` sorts rows by `GivenOrder` (`level = -depth`, then `thing`: `<roam>/plugins/sessions/agent-things.ts:25, 81-94`), preserved by `Holdings` (`holding.ts:195, 439-447`). So `const list = held.value?.things.get(LeadWatchKind.name)` has the **nearest** watch at `list.at(-1)`.
   - To read `label` and `statuses`, check `nearest.ref.state.value.kind === "live"`, narrow with `withTicks(nearest.ref, "read")`, and read `.label.value` / `.statuses.value` (same pattern as `<roam>/plugins/tools/worker.ts:57-61, 88-96`).

### Catches

- **Cold-start race on `handleTaskGraph` (parked approvals after restart):** `HeldThings.value` is `undefined` until the session's `Workspace`, `AgentKind`, and first sync of held things settle (up to `FIRST_SET_MS = 4000` ms, `holding.ts:154, 429`). During normal turns, `SessionHarness.submit` waits for `ready()`, so `HeldThings` is already populated. However, on worker restart while an approval task is already sleeping, `attachHarness` calls `worker.handleTaskGraph(watch.value, ctx)` immediately (`worker.ts:914`). If `handleTaskGraph` checks `HeldThings` before scheduling (as current `worker.ts:785` does with `checkOptedIn()`), it will see `HeldThings.value === undefined`, drop the event, and record the key in `activeApprovals` so it never re-fires. **Fix:** Either wait for `open.ready(ctx)` before evaluating the initial task graph, or schedule and evaluate `HeldThings` at dispatch time (or re-run `handleTaskGraph` when `HeldThings` transitions from `undefined` to defined).
- **Watch disabled mid-debounce:** Keep the send-time check inside `controller`'s `post` callback (and re-read the nearest watch's `statuses`/`label`/`thing` there), so disabling or editing a watch during the 500 ms debounce window takes effect immediately.

---

## 3. Can the worker learn the place path (names from Pi down to the session)?

**Verdict: Yes — directly, in one live object, via `Locate` from `@earendil-works/pi-roam/v1`.**

### Supported API

- **Contract & export:** `Locate`, `NOT_ASKED`, `LocateAnswer`, `PathRow` are exported from `@earendil-works/pi-roam/v1` (`<roam>/dist/src/api/v1/index.d.ts:41`, `<roam>/dist/src/things/locate.js:12-76`).
- **How a worker holds it:** Exact built-in precedent in `<roam>/plugins/harness/agent-tools.ts:241-265`:
  ```ts
  const where = self.open(
      async (context) => runtime.value.host.hold(Locate, { ...NOT_ASKED, workspace: session }, context),
      (located) => located.release(),
  );
  ```
  (Alternatively, one-shot read inside a `chord(...)` call: `const { located } = await ctx.get(Locate, { ...NOT_ASKED, workspace: session })`, as in `<roam>/plugins/tools/agent-tools.ts:98` and `<roam>/plugins/sessions/session-expansion.ts:63`.) Holding it via `self.open` in the worker facet's `contribute` object is cheaper (zero RPCs on notification send, automatically kept live across renames and moves, and cleaned up on reload/shutdown).
- **What it returns for a session's worker:**
  - `serveLocate` (`<roam>/dist/src/things/list-objects.js:272-292`) admits any caller whose `locatedOf` answer is not `"denied"`.
  - In `locatedOf` (`<roam>/dist/src/things/located.js:24-62`), the session's agent is present (`Editor`) in `session`, so `hereAs` succeeds and `pathOf` (`located.js:148-159`) walks `r.c.workspaces.get({ workspace: at })` all the way to `NO_PARENT` and reverses it.
  - Because workspace names on a caller's own path are visible even on inert ancestors (`present: false`, `located.js:145-156`), `where.value.located.value` is:
    ```ts
    {
      kind: "ready",
      placement: "workspace",
      path: PathRow[], // [{ workspace, kind, name, present, opensWith }, ...] from Pi down to session
      row: PathRow,    // the session itself (same as path.at(-1))
    }
    ```
- **Caveat on the root's name:** Pi's stored name in `PathRow.name` is `"Root"` (`<roam>/dist/src/things/tree.js:21`: `const ROOT_NAME = "Root"`), whereas the web UI displays `"Global"`. Also note `DESIGN.md` does not yet specify whether `sessionPath` is an array (`string[]`), a slash-joined string, or `{ workspace, name }[]`, nor whether `"Root"` is kept or stripped. Decide that explicitly (and ensure redaction handles it if it is an array — see §6).

*(Note: Holding `Locate` also makes `getSessionTitle` trivial via `path.at(-1)?.name`, with fallback to `harnesses.value?.objects?.here.info.value.name` while `Locate` is still loading.)*

---

## 4. Can one plugin declare/serve the kind and have a worker facet? Does it need `web.tsx`? What does `plugin check` require?

### Multi-facet plugin & optional `web.tsx`

- **Yes, one plugin can have `server.ts`, `worker.ts`, and optionally `web.tsx`:** Facets are discovered by filename (`server.ts`, `worker.ts`, `web.tsx`) in the same plugin folder (`<roam>/docs/plugins.md` §1, lines 8-24, 42-46). Built-in plugins like `plugins/tools/`, `plugins/sessions/`, `plugins/markdown-documents/` all declare a kind in `contract.ts`, serve it with `thingServer` in `server.ts`, and consume it in `worker.ts`.
- **Does it *technically* require a `web.tsx` page facet?**
  - **No** for loading or for `configuration` classification: `isConfiguration(undefined)` returns `true` (`<roam>/dist/src/things/thing-page.js:28-35`), so a kind with no `thingPage` counts as configuration and folds under Configuration in a session's "+ New" (`<roam>/plugins/things/add-thing.tsx:594`).
  - **Yes in practice** if you keep the `label` and `statuses` fields from `DESIGN.md`: without `thingPage` in `web.tsx`:
    1. Its title in "+ New" and Settings falls back to the raw kind name `box.settle-notify.watch` (`<roam>/plugins/things/offers-hold.tsx:53-57`) with a default icon.
    2. "+ New" has no make form (`form === false`, `<roam>/plugins/things/add-thing.tsx:673-684`), so picking it creates a thing immediately with `{}` input—no way to set `label`/`statuses` or prefill via `useOverriddenStart` on "Override here".
    3. Settings has no Settings part (`settings` undefined), so users **cannot view or edit `label` or `statuses` in the UI at all**.
    4. `hiddenLine` falls back to Roam's generic `hiddenOverride` string (`<roam>/plugins/things/thing-row-sheet.tsx:88`) instead of custom `"not watched here"` wording.
    5. `messages.ts` is still needed even without `web.tsx` because `defineThing`'s ticks require `label: MessageData` (`<roam>/dist/src/things/kind.d.ts:13`), and `web.tsx` must `self.contribute(Translations, messages.translations)` (`<roam>/plugins/tools/web.tsx:22`) so tick labels and kind titles translate on the page.

### What `pi-roam plugin check` requires

Inspected directly in `<roam>/dist/main.js:319-321` (`checkPluginRepository`, `checkPlugin`, `checkMaker`, `checkReadme`, `checkPackage`, `checkMetadata`, `checkExports`, `checkTsconfig`):

| Check | Level | Impact on `box.settle-notify` |
| --- | --- | --- |
| At least one facet file (`server.ts`, `worker.ts`, `web.tsx`) + `plugin.json` | Error | Pass (`web.tsx` is **not** required by `plugin check`). |
| `plugin.json`: valid JSON, `name`, `version`, `title`, `description` within `MANIFEST_BOUNDS`, not under `pi.`/`earendil.` | Error | Pass. |
| Dashed plugin name (`dashedNameWarning`) | **Warning** | `box.settle-notify` will emit a warning because `settle-notify` has a hyphen (`_` in agent tool names). Does not fail exit code (`code` is 1 only on errors). |
| `plugin.ts`: single `export const <id> = plugin("<name>")` matching `plugin.json` | Error / Warning | Pass (`settleNotifyPlugin = plugin("box.settle-notify")`). |
| `README.md`: starts with `# <title>` followed by a paragraph (not a heading) | Error (format) / Warning (title mismatch) | Must keep `# Settle Notify` + opening paragraph. |
| `CHANGELOG.md`: contains `## [<version>]` matching `plugin.json` | Warning | Must bump together with `plugin.json` & `package.json`. |
| `package.json`: `"type": "module"`, `peerDependencies["@earendil-works/pi-roam"]` admitting running version, `version` matching `plugin.json`, no host packages in `dependencies` | Error | **Never** add `react`, `react-dom`, `@earendil-works/elanor*`, or `@earendil-works/pi-roam` to `dependencies`. |
| `package.json`: `keywords` has `"pi-roam-plugin"`, `license` present, `description` matches `plugin.json`, `devDependencies` has `@earendil-works/pi-roam` | Warning | When updating `description` for the redesign, update **both** `plugin.json` and `package.json`. |
| **`package.json` `exports` vs `contract.ts` (`checkExports`)** | **Warning** (missing export) / **Error** (broken target or exporting `own*.ts`) | **Action needed:** `checkExports` scans for `contract(.<facet>)?.ts` and warns if not listed in `package.json`'s `exports`. Current `package.json` has no `exports` field — add `"exports": { "./contract": "./contract.ts" }` when creating `contract.ts` (and never export `own*.ts`). |
| `tsconfig.json` extends `"@earendil-works/pi-roam/tsconfig.plugin.json"` | Warning | **Action needed if adding `web.tsx`:** current `tsconfig.json:3` has `"include": ["*.ts", "test/**/*"]`, which **omits `*.tsx`**! Update to `["*.ts", "*.tsx", "test/**/*"]` (matching `<roam>/dist/src/plugin-kit/templates.js:146-150`) so `tsc -p .` actually type-checks `web.tsx`. |

---

## 5. Session creation from server code, plugins, CLI, and outside local processes

### What can create a session and send a first prompt?

1. **Server code (plugin `server.ts`) — YES (full support):**
   - **Create session:** `makeWorkspace(things, SessionWorkspace, { workspace, name, input, by }, ctx)` from `@earendil-works/pi-roam/v1/server` (`<roam>/docs/recipes.md:1627-1663, 2776-2818`; `<roam>/plugins/sessions/session.ts:18-45`).
     - `SessionWorkspace` (`<roam>/plugins/sessions/contract.ts:398-409`) accepts `input`:
       ```ts
       { shared?: boolean; model?: ModelChoice | null; location?: LocationChoiceInput | null; opensWith?: ViewId | null; nameFromFirstMessage?: boolean }
       ```
     - Note on `by`: passing `{ kind: "person", person: owner }` (owner id via `(await ctx.get(People, {})).owner({}, ctx)`) makes the owner Admin of the new session and checks `startLocation` with their machine permissions (`<roam>/plugins/sessions/start-location.ts:51-77`). Passing `{ kind: "plugin", plugin: settleNotifyPlugin.name }` runs `startLocation` as `caller.kind === "server"` (`start-location.ts:62`), bypassing machine checks, and gives no person a maker Admin row (the owner still has Admin at Pi).
     - Note on `model`: `session.ts:30` checks `modelOfferedCheck(parent, model)` just before commit—the model must be offered to new session agents at `parent`.
   - **Send first prompt:** Call `SessionControl { session }` (`@earendil-works/pi-roam/v1/sessions`) as the server through `ServerRuntime.host.root(...)`: `send({ text, author, requestId, whenBusy?, entry?, conversation? })` (`<roam>/plugins/sessions/session-control.ts:36-119`, `<roam>/docs/sessions.md` "Server code and a session", `<roam>/docs/recipes.md:4014-4062`). This starts the worker if not yet running and submits the prompt to the main conversation.
   - **`SessionStart` (`<roam>/plugins/sessions/start.ts:1-14`):** Confirmed — only starts an existing session's worker (server-only); it does **not** create sessions.
2. **Agents inside Roam — Partial (create yes; first prompt only with `pi.agent-to-agent`):**
   - `pi__sessions__session__make` (`<roam>/plugins/sessions/session-tools.ts:103-134`) creates a session at a workspace where the calling agent has Editor (`model`, `location`, `shared` optional; defaults from nearest `SessionDefaultsKind`, managed by `<roam>/plugins/sessions/tools.ts:1-163`).
   - As `session-tools.ts:3, 114` states, *"A made session's agents wait for a person's message: Send is a people's tick."* However, if `pi.agent-to-agent` is enabled and the calling main agent shares an agent network (or has Admin at the new session) with an open inbox, it can send the first prompt via `pi__agent_to_agent__messages__send` (`<roam>/plugins/agent-to-agent/README.md:19-68`), whose server broker calls `SessionControl.send`.
3. **CLI (`pi-roam`) — NO:**
   - Inspected `<roam>/dist/main.js:1060-1154`: the CLI has **no** session-creation command and **no** generic command to invoke a plugin-registered `ServerCommand`. It only sends hardcoded command names (`stop`, `apply`, `plugin-switch`, `plugin-list`, `plugin-remove`, `plugin-retry`, `plugin-update`, `config`, `config-check`, `owner-link`, `backup-list`, `backup-restore`, `backup-machines`, plus login/logout/radius commands).

### Is there a supported way for an outside local process (not the browser) to trigger server code?

Let's evaluate every mechanism in Pi Roam 1.12.0 without stretching undocumented protocols:

1. **`ServerCommands` over `<dataDir>/server.sock` — NOT supported for external callers:**
   - Although `ServerCommands` is exported from `@earendil-works/pi-roam/v1/server` (`<roam>/dist/src/api/v1/server.d.ts:524-530`) and dispatched by name in `<roam>/dist/src/server.js:763-791` (`answer`), `local-socket.js` / `askServer` is **internal** (not exported in `/v1*`) and the `pi-roam` CLI exposes no way to invoke custom `ServerCommands`.
   - Having Lead connect directly to `server.sock` and speak `{ kind: "command", name, args }\n` (`<roam>/dist/src/local-socket.js:353-370`) would be **speaking an undocumented private protocol**. Per the design's decision rule, **do not do this**.
2. **Plugin HTTP route under `/x/box.settle-notify/...` — Technically possible via supported `/v1/server` APIs, but with a real caveat:**
   - `Http` is publicly exported from `@earendil-works/pi-roam/v1/server` (`<roam>/dist/src/api/v1/server.d.ts:21`, re-exporting `@earendil-works/chord/http`), and `<plugin>Plugin.route(path)` builds `/x/<name>/<path>` routes (`docs/plugins.md` §5).
   - **Authenticated (non-public) route:** `plugins/sign-in/sign-ins.ts:498-508` authenticates `Authorization: Bearer <signInToken>`, and Chord's HTTP admission (`<chord>/dist/node/http/admission.js:19-69`) admits local loopback non-browser HTTP requests with no `Origin`/`Sec-Fetch-Site` headers. **However**, Pi Roam has **no** supported API-token / service-account issuer for non-browser processes (`sign-in` only issues interactive browser/owner-link tokens with idle expiry), so an outside process has no supported way to obtain a person Bearer token.
   - **`public: true` route with plugin-managed auth:** Chord's `HttpRouteOptions` (`<chord>/dist/node/http/router.d.ts:7-16`, `http.js:157-169`) explicitly supports `{ public: true, handler }` (the same mechanism `plugins/sign-in/providers.ts:38-46` uses). A plugin *could* register `POST /x/box.settle-notify/start` with `public: true`, check loopback provenance (`request.remoteAddress` / `request.origin`) + verify a shared Bearer secret (e.g. `matchesHash` / `timingSafeEqual`), and call `makeWorkspace` + `SessionControl.send` inside `ServerRuntime.host.root(...)`.
   - **Why you should still be cautious (and probably skip it for now):**
     - `docs/plugins.md` §5 ("Routes", line 483) explicitly scopes routes to *"bytes a browser reads or sends directly (downloads, uploads, streams); everything else is a member"* and expects routes to act *"as the person (`ctx.get(...)`: admission applies)"*.
     - A `public: true` route is reachable over **any** host/relay configured on the Pi (`--public-host`, Radius relay, `0.0.0.0`) unless the plugin itself strictly checks loopback and a strong secret, creating a custom auth boundary outside Pi Roam's permission model—directly against Corey's guidance *"do not over-engineer security past what Roam does."*
     - The outside caller would also need to discover the Pi's listening port (e.g., via `pi-roam list --json` or `pi-roam status`).

**Bottom line for Decision Rule (§3 of `DESIGN.md`):**
- There is **no built-in / first-class supported non-browser RPC or CLI hook** for external processes to invoke plugin server commands (`server.sock` is private/undocumented; `pi-roam` CLI has no generic plugin command; `sign-in` has no API keys).
- A `public: true` plugin HTTP route under `/x/box.settle-notify/...` using `Http` from `/v1/server` + plugin-managed secret/loopback check is the **only** path built solely on exported public APIs, but it cuts against `docs/plugins.md` §5's route guidance and adds a custom auth surface.
- Applying `DESIGN.md`'s decision rule conservatively: **do not add the server-side start route in this pass** (or only add a loopback-only, secret-gated `public: true` `/x/box.settle-notify/...` route if Corey explicitly approves owning a custom HTTP auth boundary). Otherwise, creating the session via UI `+ New` or an inside-Roam agent (`pi__sessions__session__make` + `pi.agent-to-agent`) under a watched place is the cleanest supported option.

---

## 6. Other issues, gaps, and catches in `DESIGN.md`

### A. Contract & `thingValue` design issues

1. **`setStatuses` is a whole-list setter (violates `docs/plugins.md` §2):**
   - `DESIGN.md` §1 proposes `methods: setLabel, setStatuses`. Replacing the entire `statuses` array invites lost-update races when two tabs/callers flip different checkboxes (`docs/plugins.md` §2, "A method changes what it names, nothing else"; compare `switchTool({ tool, on })` in `<roam>/plugins/harness/tool-switches-server.ts:32-44`).
   - **Recommendation:** Use `setStatus({ status, on })` (changing one status inside `value.update(...)`) instead of whole-array `setStatuses`, especially if the Settings UI renders three switches.
2. **Clarify `statuses` empty-set and default semantics + `thingValue` JSON shape:**
   - `thingValue`'s schema must extend `JsonValue` (`<roam>/dist/src/things/thing-value.d.ts:7`), so `undefined` cannot be stored inside the document value. Store `{ label: string, statuses: Status[] }` with `empty: { label: "", statuses: ["settled", "question", "error"] }` and normalize `input` in `making` via `WatchValue.start(thing, ..., ctx)`.
   - Define what happens if a user unchecks all three statuses (`statuses: []`): does `[]` mean "notify on nothing" or is it refused (`min: 1`)? Note that `DESIGN.md` says *"left out means all three"* (which applies to Make input), whereas an explicit empty `[]` in stored state should mean "none" (or be disallowed) so it doesn't surprisingly turn all three back on.
3. **Name vs `label` field redundancy:**
   - Every Roam thing already has a built-in `name` state member (`<roam>/dist/src/things/thing-server.js:88-90`, renamed in place on the Settings face). Decide whether `watchLabel` should fall back to `nearest.ref.name.value` or remain an independent optional field (`label`) distinct from the thing's display name (default `"Lead watch"`). If `label` is kept, bound its length (e.g., `str({ max: 200 })`) so unbounded text can't bloat payloads.
4. **Page `thingPage` registration details missing from `DESIGN.md`:**
   - `settings: { read: ["label", "statuses"], component: ... }` must declare `read` explicitly (`<roam>/dist/src/things/thing-page.js:133-147`).
   - Add a `make: { component: ... }` form using `useOverriddenStart` (`docs/plugins.md` §4) so "Override here" prefills `label` and `statuses` from the watch in effect above.
   - Contribute `messages.translations` to `Translations` in `web.tsx` (`<roam>/plugins/tools/web.tsx:22`), and test with `checkCatalog(messages)`.

### B. Payload & parity gaps (vs `settled-webhook.ts` and existing draft)

5. **Hidden `"idle"` checks in existing `controller.ts` and `worker.ts`:**
   - Renaming `"idle"` -> `"settled"` is NOT just renaming `cancelPendingIdle`. Watch out for every behavioral check on `"idle"`:
     - `payload.ts:9, 163, 166, 171, 181, 191` (`SettleStatus`, `classifyRunEnd`, `defaultSummaryFor` `"Session idle"` -> `"Session settled"`).
     - `controller.ts:144`: `if (existing.payload.status !== "idle") dispatch(existing);` — must become `!== "settled"`!
     - `controller.ts:175`: `existing.payload.status !== "idle"` — must become `!== "settled"`!
     - `worker.ts:689`: `if (classified.status === "idle" && ...)` — must become `=== "settled"`!
     - `plugin.json:6` and `package.json:4` descriptions still say `"settles idle"`.
6. **Aborted + error precedence & `reset` / `nothing_to_answer` classification:**
   - In `settled-webhook.ts:159-162`, `stopReason === "error" || errorMessage` takes precedence over `aborted`, whereas existing `payload.ts:170-175` checks `end.cut === "aborted"` before `stopReason === "error"`. Confirm intended order.
   - Existing `payload.ts:165-167` classifies `end.reason === "reset" || end.reason === "nothing_to_answer"` as `"idle"` (which will become `"settled"`). Verify whether a context reset or `nothing_to_answer` should actually send a `"settled"` webhook.
7. **`sessionPath` schema and redaction:**
   - Specify the exact type of `sessionPath` (e.g., `readonly string[]` vs `" / "`-joined string, and whether `"Root"` is included).
   - **Redaction bug risk:** Existing `worker.ts:449-454` only runs `redactDiagnostic` on top-level `typeof value === "string"` fields. If `sessionPath` is an array (`string[]`) or array of objects, top-level string redaction will **skip it** unless updated to redact array elements too.
8. **Event-status filtering interaction with coalescing & dedupe:**
   - When a watch's `statuses` excludes `"settled"` (e.g. `["question", "error"]`), check `watch.statuses.includes(payload.status)` both before scheduling and inside `post`.
   - Ensure a filtered-out `"settled"` does not suppress/break coalescing metadata on a pending `"question"` (actually, coalescing token usage onto an already-pending `"question"` is still good even if `"settled"` itself wouldn't notify!).
   - Refresh `watchLabel` and `watchThing` at dispatch time (or re-validate against the current nearest watch in `post`) so a mid-debounce edit/override isn't lost.

### C. Lifecycle & UX edge cases

9. **Silent no-op when webhook env vars are absent:**
   - Currently `worker.ts:844-851` returns early (no-op) if `PI_SETTLED_WEBHOOK_URL` or `PI_SETTLED_WEBHOOK_KEY` is blank. With `server.ts` and `web.tsx` always active when the plugin is enabled, users will be able to create "Lead watch" things even if those env vars aren't set on the server, and nothing will notify. Consider documenting this prominently in `README.md` (and optionally exposing a boolean `configured` status or note on the Settings part without ever exposing env values).
10. **Keep `scanConversationEntries` non-subscription behavior when deleting `/lead-subscribe`:**
    - In `worker.ts:518-564`, `scanConversationEntries` does three jobs: (1) `/lead-subscribe` / `/lead-unsubscribe` scanning, (2) clearing `pendingQuestionInTurn` when a user/reply entry arrives after a question, and (3) returning recent entries for assistant text and token usage fallback in `onRunEnd` and `afterTool`. When removing `/lead-subscribe`, keep (2) and (3), and remove `readPersistedSubscription`, `writePersistedSubscription`, `readNotifyConfig`, `isSessionOptedIn`, and `PI_ROAM_SETTLE_NOTIFY_CONFIG` from `config.ts`.
11. **Don't forget `WorkerRuntime.session` vs `Locate` lifecycle on reload:**
    - Follow `<roam>/docs/plugins.md` §7 ("An apply leaves nothing of the old code"): hold `Locate` via `self.open(...)` with `(located) => located.release()` in the cleanup, just like `<roam>/plugins/harness/agent-tools.ts:249-252`, so plugin applies leak nothing.
