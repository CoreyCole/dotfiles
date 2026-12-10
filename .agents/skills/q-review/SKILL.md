---
name: q-review
description: QRSPI review, read-only. Reviews either the plan (design.md with its outline, plus plan.md) before implementation, or the implementation (the Graphite stack) after it. Judges the work against the desired outcome and the project's own docs and rules, and writes one short, severity-ranked review.md.
disable-model-invocation: true
---

# q-review

One skill, two modes: **plan review** or **implementation review**, as the prompt says. Write one file, `reviews/<YYYY-MM-DD_HH-MM-SS>_plan-review/review.md` or `..._implementation-review/review.md` in the plan directory, and change nothing else: no code, plan docs or git state. Do not fix what you find. The artifacts are your evidence; you do not need the author's history.

## What counts as important here

This skill carries no project checklist. The repository says what matters, so read that first, and only for the paths the plan or diff touches:

1. Root `AGENTS.md` and `CLAUDE.md`, then the nearest package `AGENTS.md`.
1. `.agents/rules/` files whose `paths:` match, and the skills they point at.
1. Project docs the artifacts or nearby code reference: ADRs, specs, READMEs, `docs/`.
1. The plan directory's `AGENTS.md`, the brainstorm and questions doc (Firm decisions), and the ADRs.

Cite the source for every finding that rests on a rule. If two sources disagree, report it as a question instead of picking one. If a rule matters but no doc states it, call it a blind spot.

## Plan review

Inputs: the brainstorm and questions doc, `design.md` (with its outline), `adrs/`, `plan.md`, `research/index.md`.

1. **Outcome.** The design delivers the desired outcome and every Firm decision, and adds nothing nobody asked for.
1. **Header match.** Every outline slice and signature appears in `plan.md` unchanged, keyed by slice ID.
1. **Fidelity.** The plan does not contradict the design, an ADR or a Firm decision.
1. **Slices.** Each is a vertical, testable increment with a test checkpoint, in an order that builds.
1. **Facts.** Spot-check the riskiest claims against the code research cites. List a missing fact as a research question.
1. **Rules and blind spots.** What breaks the project's docs and rules, and the inputs, failures and ordering the plan does not cover.

## Implementation review

Inputs: `plan.md`, the outline, the handoffs, and the stack. Read it branch by branch in slice order (`gt log short`, `git diff`). Use `git show` and `git diff` only; never move HEAD.

1. **Contract.** The code matches the outline's types, signatures, schema and API shapes.
1. **Behavior and correctness.** Each slice does what the outcome says. Look for bugs, not taste: error and nil paths, races, idempotency, migration order, data loss, authorization. Look past the hunks at callers.
1. **Tests.** They test behavior, fail without the change, and were not loosened. Run the targeted ones if you can.
1. **Rules and stack hygiene.** The project's docs and rules; one branch per slice, no unrelated changes, generated files current, no secrets.

## Findings

Try to refute each candidate before you report it. Drop style taste and anything without a `path:line` and a concrete trigger. Report a repeated pattern once, with every location. Rank each one **Blocking** (wrong behavior, data loss, security or rule break, contradicts the outline or a Firm decision), **Should fix**, **Minor** (at most three) or **Pre-existing** (not introduced here; does not block). Give the fix for each.

## review.md

```markdown
---
date: <ISO datetime with offset>
stage: plan-review | implementation-review
reviewed: <paths | branch range and commit>
---
# <Plan|Implementation> review: <title>
**Verdict:** ready | fix first | needs a decision. <one line why>
## Docs and rules used
## Blocking
## Should fix
## Minor
## Pre-existing
## Questions
## Not reviewed or not run
```

If there is nothing to fix, say so and why you are confident. Your final message gives the review path, the verdict and the count per severity.
