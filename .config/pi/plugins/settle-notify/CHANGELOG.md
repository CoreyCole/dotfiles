## [0.3.0]

### Added

- Loopback-only local session-control HTTP routes under `/x/box.settle-notify/ctl/` (`GET places`, `POST place`, `POST session`, `POST send`, `GET answer`, `POST stop`, `POST archive`, `GET sessions`) with `public: true` and strict loopback/header gating (`provenance.kind === "local"`, loopback `remoteAddress`, rejecting `Forwarded`, `X-Forwarded-*`, `Tailscale-*`, `Origin`, and `Sec-Fetch-*`).
- `POST /ctl/archive` and `roamctl archive --session S [--restore]` archive a session workspace (or restore it), including a session directly under Pi. Reversible; the route never removes.

### Fixed

- Archive no longer loads a second `ThingsStore`. A plugin `require()` of that contract is refused (`not a declared contract`). The route asks `Workspace.archiveWorkspace` on the parent instead.
- Dependency-free CLI [`bin/roamctl`](bin/roamctl) talking exclusively to `http://127.0.0.1:<PI_ROAM_PORT|8799>`.
- Server-held `box.settle-notify.sessions-here` Selection for worker-free session listing and `Things.factsOf` idle short-circuit on `POST stop`.

## [0.2.0]

### Added

- Place-level `box.settle-notify.watch` (**Lead watch**) configuration thing (`override: true`, placeable on workspaces and sessions) with optional `label` and `statuses` fields, `setLabel` / `setStatus` methods, `server.ts` (`thingValue`), `messages.ts`, and `web.tsx` (`thingPage` with `useOverriddenStart` make form and Settings part).
- Worker holding of `LeadWatchKind` via `thingHarness` with dispatch-time `HeldThings` evaluation (including bounded cold-start wait) and `Locate` (`self.open`) for `sessionPath`.
- Payload fields `sessionPath`, `watchLabel`, and `watchThing`, with redaction applied across `sessionPath` elements and `watchLabel`.

### Changed

- Renamed notification status `"idle"` to `"settled"` (including aborts as `status: "settled"`, `aborted: true`) and updated internal pending/epoch checks accordingly.
- Exported `./contract` from `package.json` and included `*.tsx` in `tsconfig.json`.

### Removed

- Removed `/lead-subscribe`, `/lead-unsubscribe`, persisted subscription files, and the `PI_ROAM_SETTLE_NOTIFY_CONFIG` file opt-in.

## [0.1.0]

### Added

- Initial draft of `box.settle-notify` worker plugin for Pi Roam.
