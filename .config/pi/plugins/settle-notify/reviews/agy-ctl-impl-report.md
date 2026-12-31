# Control Routes Implementation Report (`box.settle-notify` v0.3.0)

## Files Changed

### Added
- `reviews/agy-ctl-design-review.md` — point-by-point audit of `DESIGN.md` §4 against installed Pi Roam `1.12.0` and `@earendil-works/chord`, with `file:line` citations and corrected decisions.
- `ctl-gate.ts` — loopback-only request gate (`isLoopbackAddress`, `checkLoopbackRequest`) and compact JSON response/error helpers (`jsonResponse`, `jsonError`).
- `ctl-validation.ts` — pure request validators for all 7 endpoints, place/session id-or-path resolution (with 404/409 ambiguity handling), `ModelChoice` string/object resolution against `SessionModels`, and safe per-place default folder derivation.
- `ctl.ts` — server facet registration (`registerCtlRoutes`) contributing the `box.settle-notify.sessions-here` `Selection` and the 7 loopback-only `Http` routes under `/x/box.settle-notify/ctl/`.
- `bin/roamctl` — executable, dependency-free Node CLI talking to `http://127.0.0.1:<PI_ROAM_PORT|8799>` via `node:http`.
- `test/ctl.test.ts` — unit tests for the loopback gate, input validation, name/path/model/folder resolution, plus end-to-end integration tests over a real `testServer` (with an in-process mock `WorkerRunner`/`SessionControl` and `TEST_MODEL_PROVIDER`; no real webhook) exercising all 7 routes and `bin/roamctl`.
- `reviews/agy-ctl-impl-report.md` — this report.

### Modified
- `server.ts` — invokes `registerCtlRoutes(host)` alongside `thingServer(host, LeadWatchKind, ...)`.
- `DESIGN.md` — appended "Decisions after ctl review" at the end of section 4.
- `README.md` — documented the `/x/box.settle-notify/ctl/` routes, loopback gate, and `bin/roamctl` usage; updated API mapping.
- `CHANGELOG.md` — added `## [0.3.0]` entry.
- `plugin.json` and `package.json` — bumped version from `0.2.0` to `0.3.0`.
- `config.ts` — untouched.

## Key Decisions Implemented

- **Compact JSON errors everywhere:** All 400/403/404/409/413/500 responses return `{ kind: "json", status, value: { error, ... } }` (including `HttpFailure` from `request.json()`), avoiding Chord's plain-text `{ kind: "error" }` output.
- **Strict loopback gate (`public: true`):** Allows requests only when `request.provenance.kind === "local"`, `request.remoteAddress` is IPv4 `127.0.0.0/8` / `::1` / `::ffff:127.0.0.0/8`, and no `Forwarded`, `X-Forwarded-*`, `Tailscale-*`, `Origin`, or `Sec-Fetch-*` header is present. `bin/roamctl` uses `node:http` instead of Node's `fetch` (undici) because `fetch` automatically injects `Sec-Fetch-Mode: cors`.
- **Dual-principal `ServerRuntime.host.root`:** Uses server principal for `Things`, `People`, `Gives`, `SelectionList`, `SessionModels` (`withTicks(..., "worker")`), `SessionControl`, `makeWorkspace`, and `makeThing`; uses owner principal (`{ kind: "person", person: owner.person, name: owner.name }`) for `RolePlaces` (passing concrete `piId`, not `""`), `ThingsList`, and editing an existing `LeadWatchKind`.
- **Idempotent `POST place` + safe default folders:** Reuses an existing direct non-leaf child matching `name` under `parent` (409 on multiple). When creating a `Project` with `folder` omitted, creates `<ServerRuntime.home>/.local/share/pi-roam-lead-places/<slug>` before `makeWorkspace` so `Project`'s `placedFolder` succeeds and tests remain confined to their temporary home. Checks `ThingsList` (`from: "here"`) before `makeThing` so `override: true` never throws `oneHere`, updating `label`/`statuses` in place when an object is passed.
- **Flexible `model` resolution:** `POST session` accepts either a `ModelChoice`-shaped object or `"<provider>/<model>[:<thinking>]"` / `"<model>[:<thinking>]"` resolved against `SessionModels { workspace, agents: "new" }`.
- **Plugin authorship:** `POST session` (when `prompt` is given) and `POST send` author inputs as `{ kind: "plugin", plugin: "box.settle-notify", name: "Lead" }`.
- **Zero worker wake-ups for read/idle paths:** `GET places` computes `watched` via `Gives { workspace, callerKey: NEW_AGENTS }`; `GET sessions` reads the server-held `box.settle-notify.sessions-here` `SelectionList`; `POST stop` short-circuits via `Things.factsOf` for both brand-new (`summary: null, attention: "none"`) and reported idle sessions before touching `SessionControl`.

## Validation Output Summary

All four validation commands ran inside `/home/box/dotfiles/.config/pi/plugins/settle-notify/` and exited `0`:

- `npx tsc -p .` — passed with 0 errors.
- `npx biome check --error-on-warnings .` — passed (`Checked 22 files in 32ms. No fixes applied.`).
- `pi-roam plugin check .` — exited `0` (only the pre-existing informational hyphenated-name warning on `plugin.json`).
- `npm test` — **36/36 tests passed** across 8 suites (including all existing `core.test.ts` and `worker.test.ts` tests plus the new `ctl.test.ts` gate, validation, resolution, `testServer` HTTP route, and `bin/roamctl` tests).

## Known Gaps

- **In-process mock `SessionControl` in integration test:** Plain `npm test` runs on system Node `v24.24.0`, which rejects Roam's worker V8 flag `--managed-zone-memory` (supported by Roam's bundled Node `v26.15.1`). The integration test therefore uses an in-process mock `WorkerRunner` serving `SessionControl` over a real `memoryLinkPair()` instead of forking a child worker process; real worker `SessionControl` behavior was verified directly against `<roam>/plugins/sessions/session-control.ts` and real `testServer` HTTP/Things/Selection/Project/SessionWorkspace/LeadWatch wiring is exercised end-to-end.
- **Staged plugin directory in `test/ctl.test.ts`:** When `testServer` runs from the plugin's own `node_modules/@earendil-works/pi-roam`, Chord's bundler treats files inside `<plugin>/node_modules` as outside the plugin root; copying the plugin's source files to a temporary directory outside `node_modules` resolves this in tests (real Pi Roam installs live outside the plugin folder and do not hit this).
- **Local OS-user trust boundary:** Because routes use `public: true`, any non-browser local process on the machine can reach `/x/box.settle-notify/ctl/*` on loopback (as documented in `DESIGN.md` §4).
- **Not applied or enabled:** Per instructions, `pi-roam apply` / restart / `git commit` were not run.
