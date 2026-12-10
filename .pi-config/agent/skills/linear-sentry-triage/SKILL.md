---
name: linear-sentry-triage
description: "File and update Linear tickets for Sentry issues in the Chestnut \"Sentry Triage\" project with the `linearis` CLI (JSON output) and the `linear-gql` GraphQL fallback. Use to find an existing ticket for a root cause, create a ticket, attach more Sentry issues, add links, and relate tickets."
disable-model-invocation: true
---

# Linear: Sentry triage

## Secrets
Auth is `$LINEAR_API_KEY` (Corey Cole's personal key) from the environment. NEVER print, echo, log,
or write its value (no `env`, `printenv`, `set -x`, no pasting into files, comments, or git).
Only reference it as `$LINEAR_API_KEY`. If it's missing, stop and report; don't ask for the value.

## Tools
- `linearis` (/home/box/.local/bin/linearis, also /home/box/bin/linearis): wrapper around
  npm `linearis` (installed at /home/box/.local/linear-cli). Maps LINEAR_API_KEY -> LINEAR_API_TOKEN.
  Output is JSON. Add `--compact` for one line; `--fields` takes dot paths. For list/search results
  prefix with `nodes.` (e.g. `--fields nodes.identifier,nodes.title,nodes.url`); for single
  objects use plain paths (`--fields identifier,url`). `linearis <domain> --help` for options.
- `linear-gql` (/home/box/bin/linear-gql, also /home/box/.local/bin): POST a GraphQL query to
  https://api.linear.app/graphql. `linear-gql <query-file | - | 'inline query'> [vars.json | 'inline json']`.
  Prints the JSON response via jq.
- Long text (descriptions, comments): write to a file, pass `"$(cat file.md)"`.

## Workspace facts (Chestnut, urlKey `chestnut`)
- Project **Sentry Triage**: id `5d0a0160-5cc0-40d4-864c-3f5fc4d42841`,
  https://linear.app/chestnut/project/sentry-triage-81a5269bec95 . ALWAYS pass the project by UUID:
  a second project with the same name exists (`c9dc6dd1-...`, team PRO), so `--project "Sentry Triage"` errors.
- Teams: the project currently belongs to team **AI** (`f4d8e56b-6507-43be-a2dd-621c89e92b1c`).
  Product is `PRO` (`c750642c-32a1-4b45-932c-f08378450606`). An issue's team must be one of the
  project's teams, so create with `--team AI` unless Corey adds PRO to the project.
- Labels (workspace-level). Pass label UUIDs to avoid ambiguity with similarly named labels.
  - `Bug` `299631a9-37e9-48f5-b90b-b26d4f9cfa60`
  - Group **Customer** `62fbbf3a-3138-48c6-96fe-154a90996a9b` (multi-select; use one per ticket normally):
    - `customer-cgic` `0955694e-3a63-401f-b564-f5cdae1f9698`
    - `customer-equitrust` `900e61e5-5484-460a-98cb-ad4c42d0ed16`
    - `customer-abc` (ABC Insurance) `b1ce761b-0bdf-42e8-a75e-1966af9ef1a9`
  - Group **Environment** `71a0500c-3e52-42bc-acce-77a57000de00` (multi-select; add every env the issues hit):
    - `env-cgic-alpha` `99479446-e9cb-44ca-94dd-f87388eb4676`
    - `env-cgic-uat` `8453d2f8-825a-4a7b-9d04-b2f5a220b0f4`
    - `env-cgic-prod` `165b68ab-0d01-461c-bb99-1e875a577918`
    - `env-demo-alpha` `7102b170-9af9-4163-8afd-c9f555aa6abf`
    - `env-stage` `b6d64fc2-0ba7-42fa-9342-e7b65b10c439`
    - `env-equitrust-beta` `0b735164-f08f-4abc-9fb4-c5e352f98558`
    - `env-prod` `9dc84621-2605-4a6a-be8c-02f34c63bcf2`
  - Do NOT use the older plain `cgic`, `cgic cdl`, PRO `EquiTrust`, or PRO `env/*` labels for triage.

```bash
P=5d0a0160-5cc0-40d4-864c-3f5fc4d42841
```

## Recipes

### 1. Find an existing ticket for a root cause (always do this before creating)
Search by Sentry short id, then error message, then code location (file/function). Include closed ones.
```bash
linearis issues search "CHESTNUT-API-1A2" --project $P --include-archived --limit 20 \
  --fields nodes.identifier,nodes.title,nodes.url,nodes.state.name --compact
linearis issues search "Cannot read properties of undefined" --project $P --limit 20 --fields nodes.identifier,nodes.title,nodes.url --compact
linearis issues search "billing/invoice.ts" --project $P --limit 20 --fields nodes.identifier,nodes.title,nodes.url --compact
# Browse the whole project (recent first):
linearis issues list --project $P --include-archived --limit 100 --fields nodes.identifier,nodes.title,nodes.state.name --compact
# Read a candidate in full:
linearis issues read AI-123
```
Exact-substring fallback over descriptions via GraphQL:
```bash
linear-gql 'query($p:ID!,$s:String!){issues(filter:{project:{id:{eq:$p}},description:{containsIgnoreCase:$s}},first:50){nodes{identifier title url}}}' \
  "$(jq -nc --arg p $P --arg s "CHESTNUT-API-1A2" '{p:$p,s:$s}')"
```

### 2. Create a ticket
Description template (write to /tmp/desc.md):
```markdown
## Root cause
<one paragraph, code location>

## Sentry issues
- [CHESTNUT-API-1A2](https://<org>.sentry.io/issues/<id>/) — cgic-prod — <error message>
```
```bash
linearis issues create "Sentry: <root cause summary>" --team AI --project $P \
  --labels 299631a9-37e9-48f5-b90b-b26d4f9cfa60,0955694e-3a63-401f-b564-f5cdae1f9698,165b68ab-0d01-461c-bb99-1e875a577918 \
  --description "$(cat /tmp/desc.md)" --priority 3 --fields identifier,url --compact
```

### 3. Add a new Sentry issue to an existing ticket
Append a line to the "## Sentry issues" list (update replaces the whole description), add env/customer labels (`--label-mode add`), and comment.
```bash
linearis issues read AI-123 --fields description --compact | jq -r .description > /tmp/desc.md
# edit /tmp/desc.md: append "- [SHORT-ID](url) — env — message" under "## Sentry issues"
linearis issues update AI-123 --description "$(cat /tmp/desc.md)" \
  --labels 8453d2f8-825a-4a7b-9d04-b2f5a220b0f4 --label-mode add --fields identifier --compact
linearis issues discuss AI-123 --body "Added Sentry issue [SHORT-ID](url) (cgic-uat): same root cause because ..."
```

### 3b. Keep every touched ticket fresh (REQUIRED on any update)
Event counts and thread links go stale fast. Whenever you touch an existing ticket (a new related
issue, a repeat alert, a status change), refresh the WHOLE related-issues table, not just the new row:
- pi has no Sentry access. Fresh counts and thread links come in the brief (a "refresh" block the
  caller built from Sentry and Slack). For every Sentry issue in the table, apply the brief's current
  event count, user count, last seen (PT) and status. Update the "Events" column and add a
  "Last seen" column if missing. Put "Counts as of <YYYY-MM-DD HH:MM PT>" right under the table.
- Rebuild the "#notify-sentry threads" section so it lists every thread for every issue on the ticket
  (from the brief plus the threads already listed; thread link https://chestnutfi.slack.com/archives/C05E4TG0B6J/p<ts without dot>).
  Add any missing ones, never drop existing ones.
- Add Sentry link attachments for any issue on the ticket that doesn't have one yet.
- Re-add Customer/Environment labels for every env the issues hit (`--label-mode add`).
- Then comment with what changed (new issue, counts delta, new threads).
If the brief has no refresh data for an issue, keep its old count and mark it "(not refreshed)".
When you match an existing ticket, your final JSON `siblings` must list EVERY Sentry short id on that ticket so the caller can fetch fresh counts for all of them.

### 4. Add links (Sentry issue, PR, trace) as attachments
```bash
linearis attachments create AI-123 --url "https://<org>.sentry.io/issues/<id>/" --title "Sentry SHORT-ID" --subtitle "cgic-prod"
linearis attachments list AI-123
```

### 5. Relate tickets
```bash
linearis issues relations add AI-123 --related AI-130,PRO-12717   # also --blocks, --duplicate, --similar
linearis issues update AI-123 --duplicate-of AI-100                # or --relates-to / --blocks / --blocked-by
linearis issues relations list AI-123
```

## Notes
- Tested read-only: teams list, issues list/search/read with `--fields`. Mutating commands are from `--help`
  (linearis 2026.8.0); check the JSON for `error` after each call.
- Don't create test tickets. Don't change project settings or other labels.
