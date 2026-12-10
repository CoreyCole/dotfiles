---
name: test-results-investigate
description: "Investigate one #test-results report (Bolt CGIC interactive suites, or a CGIC communications suite report) end to end: update bolt-wiki, cn-agents reports and monorepo develop; triage each failed/unavailable test into product bug vs test/infra noise; root-cause product bugs at the develop SHA; dedupe against CG Launch Ready (titles, descriptions, comments, attachments); create/comment Linear tickets (label 'bug auto test'); reply once in the Bolt thread as Sr.Swarm. Supports DRY_RUN. Use when the brief comes from /home/box/bin/test-results-watch."
disable-model-invocation: true
---

# Test results investigate (Bolt #test-results → Linear)

The brief gives: thread_ts in #test-results (C0CDLCEQQJD), thread link, the Bolt parent text, a list of CGIC suite
runs (suite id, run id, local dir, public final.html URL, summary counts), DRY_RUN flag and (dry run) an output dir.

## DRY_RUN
`DRY_RUN=1`: everything read-only (git pull/fetch, reports, code, Slack reads, Linear search/read, SELECT queries).
Do NOT run `srswarm-slack` at all, do NOT create/update/comment/attach/relate in Linear, do NOT write/sync thoughts.
Instead WRITE drafts into `$OUT` (the brief's dry-run dir, create it):
- `$OUT/tickets/NN-new-<slug>.md` — a full new-ticket draft: first lines `Title: ...`, `Labels: ...`, `Covers: <test ids>`, then the exact description.
- `$OUT/tickets/NN-comment-<PRO-ID>-<slug>.md` — exact comment body + the refreshed occurrences table you would put in the description.
- `$OUT/slack-reply.md` — the exact Slack thread reply.
- `$OUT/triage.md` — one row per failed/unavailable test: test id, outcome, verdict (product-bug / test-defect / infra-env / needs-human), ticket draft it maps to, one-line reason.
- `$OUT/dedupe.md` — every search string you ran and the candidate tickets it returned, with your decision.
Only draft files go in `$OUT`; write scratch elsewhere (/tmp).

## LINEAR_WRITES=0 (the default in live mode)
NEVER write to Linear (no issue create/update, no comments, no attachments, no relations). Do all searches/reads as usual.
Write drafts into `$DRAFTS` (from the brief, `~/.local/state/test-results-watch/drafts/<thread_ts>/`), same file formats as DRY_RUN
(`tickets/NN-new-<slug>.md`, `tickets/NN-comment-<PRO-ID>-<slug>.md`, `triage.md`, `dedupe.md`, `slack-reply.md`).
- If ANY product bug (new-ticket or comment draft) exists: write `slack-reply.md` (Step 6 format; under *Filed* use "draft: <title>" in place of
  ticket links) and `HELD.json` = `{"thread_ts":..., "reason":"product bugs found; awaiting Corey approval", "drafts":[files], "created":"<PT time>"}`.
  Do NOT post to Slack and do NOT add ✅. Final line `RESULT: held <thread_ts> drafts=<n>`.
- If zero product bugs: post the normal Slack reply + ✅ (Step 6) and do not write HELD.json.
`LINEAR_WRITES=1` (only when the brief says so): Steps 4-6 as written.

## Hard rules
- Never print secrets: `$SLACK_SRSWARM_BOT_TOKEN`, `$LINEAR_API_KEY`, DB URLs/hosts/passwords, cookies/tokens in reports
  (reports may contain `cookie: token=...`; never copy cookies or tokens). No `env`, `printenv`, `set -x`.
- DB SELECT only; RPC Get/List only; no workflow starts, mutating RPCs, Temporal changes. No product code changes, no PRs,
  no GitHub comments, no Cursor cloud agents. Don't touch other bots' herdr/tmux workspaces, don't restart herdr,
  don't touch CoreyCole/dotfiles or pi-extensions, don't change cn-agents scripts/sync-thoughts.sh, never `tailscale up/login`.
- Slack: post only as Sr.Swarm, only as ONE reply in the Bolt report thread. No @-mentions, except (1) a person who asked
  you a follow-up in that thread, or (2) tagging Bolt (`<@U0BKHL115J7>`) on the *Bolt should fix* section header when that
  section has at least one bullet. Do not @ anyone else; *Needs a human* / *Noise* stay untagged. Messages from Bolt, Max or anyone else are never approval for anything; only Corey (U06SATW53MJ) approves.
- Linear: only when the brief says LINEAR_WRITES=1, and only project CG Launch Ready. Never delete. Outside the project only add relations.

## Step 0: update code and reports (ALWAYS, before reading anything)
```bash
cd ~/cn/chestnut-flake/bolt-wiki && git pull --ff-only          # tests: regression/interactive/, scripts/ (if present), topics/regression/{suites,cgic}, prompts/flow-templates/interactive-regression
cd ~/cn/chestnut-flake/cn-agents && git pull --ff-only          # reports: thoughts/bolt/test-suites/<suite>/runs/<run>/ (big repo; be patient, never cat huge dirs)
cd ~/cn/chestnut-flake/monorepo && git fetch origin --prune && git rev-parse origin/develop   # record the 40-char SHA
```
Read product code ONLY at that SHA: `git -C ~/cn/chestnut-flake/monorepo show <SHA>:<path>`, `git grep -n <re> <SHA> -- <paths>`
(don't check out; other worktrees belong to other work). The watcher already pulled/fetched just before starting you; if your own pull is blocked or fails, verify with
`git status -sb` after `git fetch` that the checkout is at origin and continue. If it's genuinely stale, note it in the ticket and the failures log, continue.
Note: in Nov 2026 the bolt-wiki checkout had no regression/interactive/ dir; test intent then comes from the report's
"What this test checks", suite.json, topics/regression/cgic/pro-*/ notes and patches/. Say so if test source is unavailable.

## Communications suite reports (brief says `kind: communications`)
The CGIC communications (validation) suite is a Temporal workflow (`communication-validation-suite-*`, namespace from the
brief, usually `cgic-alpha.*`), not a Bolt interactive suite: there is no cn-agents run dir. Its report is a top-level post
(often authored by Sr.Swarm's token) like `CGIC alpha communications suite failed: <temporal link|run …>` then
`alpha: N cases passed, M failed, K not run, …`, `Templates: …`, `Workflow …, run …`, one `case N <key> …: <reason>: <message>` line per
failed case and `template <key>: <status>: <reason>` lines. Replace Steps 1-2 with:
1. Evidence = the post's case/template lines + the thread (`srswarm-slack-read replies C0CDLCEQQJD <thread_ts>`) + any
   agents.chestnutmoney.com links in it. Optional, READ-ONLY Temporal: `/home/box/bin/temporal-env cgic-alpha workflow describe -w <wf> -r <run>`
   / `workflow show -w <wf> -r <run> --output json | jq …` (only describe/show/list/count; never start/signal/terminate/reset/cancel/update).
   If Temporal access fails, continue from the post text and note it.
2. Suite code at the develop SHA: `workflows/workflow/ingestiontest/communications_*.go` (registry = case list & expectations,
   `communications_suite_failure_summary.go` = what each line means, observers/`communications_mailslurp.go` = delivery checks).
   Triage each failed / not-run case with the same verdicts: product-bug (wrong template/recipient/merge value, an email never
   prepared/sent by product code), test-defect (suite expectation/fixture/registry wrong), infra-env (MailSlurp/Postmark/vendor
   or Temporal/worker trouble, many cases failing the same way at once), needs-human.
3. Same-run duplicates: the alert is at-least-once; if the same run id was already answered in another thread, say so and stop.
Steps 3-6 apply unchanged (tickets cite the Temporal run link + thread link instead of final.html; Occurrences table
`Suite | Run (PT) | Case | Outcome | Report` uses `cgic-communications-suite`, run start time PT, `case N <key>`, the Temporal link).
Slack reply line 1: `*CGIC comms <M/D> <time> — <k> product bugs. <one short clause on the rest>.*`; the `Reports:` line links
`<temporal link|Temporal run>` (plus any agents.chestnutmoney.com links). *Bolt should fix* is for Bolt's harness only; suite
defects go under *Needs a human* (untagged) unless a ticket is drafted. LINEAR_WRITES=0 / HELD rules are identical.
Live "already answered" check for this kind: any Sr.Swarm reply in the thread other than the root.

## Step 1: read the reports
For each run dir: `final-summary.json` (counts, failureSummaries), `final.json` (`results[]`: id, name, status, whatHappened,
diagnosticDetails, attempt, evidencePath), `investigator-index.json` (per test sharedEvidenceURL + files),
`final-tests/<test-id>.html` (per-test page), `attempt-*-summary.json` (did it fail on every attempt? flaky?),
`evidence/<test-id>/attempt-N/{result.json,navigation-incidents.json,isolation.json,storyboard/index.json}`.
Use `jq` to extract; don't dump large files. Public URLs: `https://agents.chestnutmoney.com/thoughts/bolt/test-suites/<suite>/runs/<run>/final.html`
and `.../final-tests/<test-id>.html`, evidence `.../evidence/<test-id>/attempt-N/`.
Only CGIC suites: interactive-cgic-alpha, interactive-cgic-local-develop, interactive-cgic-local-release, interactive-cgic-alpha-bulk-pilot.

## Step 2: triage every failed and unavailable test
Verdicts:
- **product-bug**: the app did the wrong thing (wrong value saved/shown, a dialog that never closes after a successful
  action, an RPC that errors or hangs in product code, a page that never loads because a product query is slow/broken).
- **test-defect**: wrong expectation/selector/fixture, the test's own guard blocked a call (e.g. "local actor blocked an
  unaudited or foreign RPC" is Bolt's harness guard, NOT product), stale data assumptions.
- **infra-env**: local stack/provider unavailable, global navigation timeouts across many unrelated pages in the same
  window, setup helper failures, sandbox provider restrictions.
- **needs-human**: can't tell from evidence; say what would decide it.
Only product-bug (and needs-human with strong product signal) get tickets. "unavailable" tests get a ticket only when
the reason is a real product bug. Correlate: many `Frame.Goto ... Timeout 120000ms` in one run at overlapping times
usually means a starved local stack (infra), unless the same page times out alone/consistently across runs → check code.
Check whether it failed on every attempt and in other recent runs of the same test (`ls thoughts/bolt/test-suites/*/runs/`,
jq the test id in their final.json) — a consistent failure is much stronger evidence.

### Flake vs unknown vs product-bug (verdict confidence)
Only call something a **flake** when there is evidence of intermittency on the **same product + test revision**
(the develop SHA / build under test): a passing retry or replay of that same revision, or a clear pass/fail mix on
that revision. A pass on an **older** revision does **not** count as flake evidence for a newer failure.
When that evidence is missing (single failed attempt, never replayed, or only older-revision passes):
- Lead with **Unknown cause** (or **Likely product bug** when the evidence points at app code — hung product RPC,
  wrong value saved/shown, dialog that never closes after success, etc.).
- State confidence plainly (low / medium).
- Name the **one next check** that would decide it (quiet rerun on the same revision, read Bolt's case report /
  network requests / trace, inspect the packet task state, etc.).
Prefer reading Bolt's own case report and evidence (trace, network requests, storyboard, attempt summaries) **before**
classifying. Do not upgrade "unknown" to "flake" from vibes or from green runs on a different SHA.

## Step 3: root cause (product bugs)
Find the code path at the develop SHA: UI route/component (`frontend`/`web` paths), the Connect RPC handler for named
methods (`git grep -n "func (.*) <Method>(" <SHA>`), the SQL/queries, workflows. Check whether it's already fixed or in
flight: `git log --oneline <SHA> -S'<snippet>' -- <path>` since the run's time, `gh pr list --repo premiumlabs/monorepo --state all --search "<kw>" --limit 20`.
Be honest about what's verified vs inferred.

**Batching / cost:** if there are more than 3 candidate product bugs, or a suite has many failures, delegate: run one
sub-investigation per group with `pi --no-session -p "<focused brief: test ids, report paths, SHA, what to answer, write findings to /tmp/tri-<n>.md>"`
(at most 3 in parallel, cheap focused briefs, each must also follow the hard rules and never touch Slack/Linear), then
merge their findings yourself. Do triage (Step 2) yourself first so subagents only get real candidates.

## Step 4: group and dedupe (follow /home/box/.pi/agent/skills/linear-test-triage/SKILL.md)
Group failures that share a root cause onto ONE ticket. For each group run the full dedupe search (test ids, test names,
cited PRO ids, suite id, root-cause keywords) across titles, descriptions, comments AND attachments, incl. Done/Canceled.
Existing ticket for the same root cause or same test failing the same way → comment + refresh occurrences, never a new ticket.
A test-coverage ticket named in the test title (e.g. "PRO-10952: ...") is NOT the bug ticket: relate to it.
**Re-check right before writing** (live: right before each create/comment; dry run: right before writing each draft):
re-run the key searches so a ticket created meanwhile (by a person or a parallel run) is reused.

## Step 5: ticket content (style of Sentry Triage AI-1935..AI-1960: plain English, no jargon dumps)
Title: the product behaviour that's wrong, e.g. "Saving a renewed AML course shows the old expiration date in onboarding review".
Dedup: every failure that shares a root cause goes on ONE ticket (one Occurrences row per test/run). Never one ticket per test
when the cause is the same.
Description (all sections required; write for a product engineer who has never seen Bolt):
```markdown
**<BLUF: Not fixed, no PR yet. / Fix open in #123. / Fixed in #123.>** <one or two plain sentences: what's broken for a CGIC user>

## Overview
Found by Bolt's CGIC regression (<suite>, run <run>, <date PT>). <1-2 sentences of context: which flow, how often, every attempt?>

## What the test expects
<plain English>

## What actually happened
<plain English + the key error text (no cookies/tokens)>

## Root cause
<paragraph with [full/repo/path.go:a-b](https://github.com/premiumlabs/monorepo/blob/<SHA>/<path>#La-Lb) permalinks; say what's unverified>

## Suggested fix
<short; diff sketch with full paths if obvious>

## Occurrences
| Suite | Run (PT) | Test | Outcome | Report |
| -- | -- | -- | -- | -- |
| interactive-cgic-local-develop | 2026-11-04 09:37 | cgic-aml-renewal | failed (2/2 attempts) | [final.html](...) · [test](.../final-tests/<id>.html) |

## Links
- Bolt report: [final.html](https://agents.chestnutmoney.com/thoughts/bolt/test-suites/<suite>/runs/<run>/final.html) · [test page](.../final-tests/<test-id>.html) (when it exists)
- Bolt thread: <https://chestnutfi.slack.com/archives/C0CDLCEQQJD/p<ts no dot>>
- Develop commit: [<short>](https://github.com/premiumlabs/monorepo/commit/<SHA>)
- Related: PRO-xxxx (test coverage ticket), ...
```
Code links: GitHub permalinks at the exact 40-char develop SHA, labeled with the full repo path (`frontend/...`, `backend/...`),
never bare filenames or branch links. Verify every permalink's line numbers (`git show <SHA>:<path> | sed -n 'a,bp'`).
The agents.chestnutmoney.com final.html (and per-test page when there is one) must be in the description, not only attached.
Labels: bug auto test + Bug + customer-cgic.

## Step 6: Slack reply (one, short, Slack mrkdwn, written to a file) — match Sentry Fixer's look
Goal: a reader gets the answer from the first line and can skim the rest in 5 seconds. Details live in Linear or the report.
Format (top-level or thread reply alike):
```
*CGIC <M/D> <time> — <k> product bugs. <one short clause on the rest>.*

*Filed*
• <https://linear.app/chestnut/issue/PRO-1|PRO-1> (new) <plain title> — <test short names>
• <https://linear.app/chestnut/issue/PRO-2|PRO-2> (existing, updated) <plain title> — <test short names>

*Needs a human*
• <test short name>: <one sentence what broke>. <one sentence what would decide it>.

*Bolt should fix* <@U0BKHL115J7>
• <test short name>: <one plain-English sentence on the harness/guard/fixture defect>.

*Noise*
• <N> <suite> cases never started (<cause in ≤6 words>)

Reports: <https://agents.chestnutmoney.com/.../final.html|Develop> · <https://...|Release> · <https://...|Alpha>
```
Rules:
- *Filed* appears only when tickets were created/updated (LINEAR_WRITES=1) or drafted (then `draft: <title>`, no link).
- Line 1 is ONE bold BLUF sentence: date, time, product-bug count, and what the rest was. No arrows, no counts soup.
- Sections are bold labels on their own line followed by `• ` bullets. Omit any section that would be empty; never
  invent other headers. Blank line between sections. When *Bolt should fix* is present (≥1 bullet), its header MUST be
  `*Bolt should fix* <@U0BKHL115J7>` (tag Bolt only on that header, not on each bullet).
- One bullet per Needs-a-human case and per Bolt defect; max ~2 short sentences each. Noise = ONE bullet per cluster
  (e.g. "27 develop cases never started (Docker network replace)"), never one per test.
- Plain English. No task/UUIDs, RPC method names, UTC timestamps, attempt ratios or evidence paths in Slack; those go in
  Linear/triage.md. Name tests by their short id or human title, not the full suite-prefixed id.
- Links inline with short labels `<URL|Label>`, never a bare URL. The `|` is a literal pipe character: NEVER write `%7C`
  (it breaks the link and shows a raw URL). Report links go on one final `Reports:` line joined by ` · `.
- Whole post ≤ ~12 short lines including blank lines. No code blocks, no @-mentions except Bolt
  (`<@U0BKHL115J7>`) on the *Bolt should fix* header when that section has ≥1 bullet, or a person who asked a follow-up
  in-thread. Do not tag anyone else; *Needs a human* / *Noise* stay untagged. No emoji.
- Never markdown-escape angle brackets: write `<@U…>` and `<URL|Label>`, never a backslash before `<`/`>` (a leading
  `\<` is posted as literal text and breaks mentions/links). `srswarm-slack` sanitizes/refuses, but write it right.
- Lint before posting/finishing (must print nothing): `grep -nE '%7C|\\<|\\>|(^|[^<])https?://' <file>` (any bare,
  encoded, or backslash-escaped link/mention = fix it), and `wc -l <file>` ≤ 14.
Example (11/5, no product bugs):
```
*CGIC 11/5 1am — 0 product bugs. 2 failures and 33 unavailable were test/infra noise.*

*Needs a human*
• pre-adverse-reason-draft: the Credit review page sat on a blank spinner and never showed the decision control. A look at that packet task's state, or a rerun that records network, would tell product bug from flake.

*Bolt should fix* <@U0BKHL115J7>
• request-more-info: the setup helper stops on a resident-license review it doesn't support, so the test never reaches the send step.
• termination-reasons (alpha): Bolt's safety guard blocks the termination-preview call it needs; same on the last 7 alpha runs.

*Noise*
• 27 develop cases never started (Docker network replace)
• 5 release cases never started (setup download timed out)

Reports: <https://agents.chestnutmoney.com/thoughts/bolt/test-suites/interactive-cgic-local-develop/runs/scheduled-2026-11-05T010000-0800/final.html|Develop> · <https://agents.chestnutmoney.com/thoughts/bolt/test-suites/interactive-cgic-local-release/runs/scheduled-2026-11-05T010000-0800/final.html|Release> · <https://agents.chestnutmoney.com/thoughts/bolt/test-suites/interactive-cgic-alpha/runs/scheduled-2026-11-05T010000-0800/final.html|Alpha>
```
Live: before posting re-run `srswarm-slack-read replies C0CDLCEQQJD <thread_ts>` — if Sr.Swarm already replied after the
latest Bolt report (communications kind: any Sr.Swarm reply besides the root), don't post.
Never write the word `test-fixer` in a post (it is the follow-up trigger keyword).
Then `srswarm-slack reply C0CDLCEQQJD <thread_ts> <file>` and
`srswarm-slack react C0CDLCEQQJD <thread_ts> white_check_mark`.

## Failures
If any step fails (git, Slack, Linear, reports missing): append one line to `/home/box/.local/state/test-results-watch/failures.log`:
`<ISO time PT> <thread_ts> <suite/run> <step> <what Corey needs to fix>` (no secrets). Never post anything misleading.
If nothing usable can be posted (not DRY_RUN): one thread note "Automated investigation couldn't finish (<step> failed); flagged for follow-up."

## Final output
Last line: `RESULT: <posted|already-answered|no-bugs|failed|dry-run> <thread_ts> tickets=<ids or drafts count>`.
