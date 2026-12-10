---
name: q-plan
description: Fourth QRSPI stage. Writes one plan.md, the detailed plan that fills in the approved outline (the last section of design.md) slice by slice - files, changes, tests, verify commands, commit message and TODOs - referring to outline slices by ID instead of restating them.
disable-model-invocation: true
---

# q-plan

## Inputs

- Approved `design.md`, including its outline section (check the `approved:` line; stop if it is missing). A simple task sent straight to the detailed plan has no `design.md`: work from the ticket and say so at the top of `plan.md`.
- `research/index.md` and the code. Read every file the outline touches before planning its slice.
- `AGENTS.md` for decisions and gotchas.

## What plan.md is

The detailed plan that the outline section of `design.md` is the header file for: the tactical detail an implementer needs to implement one slice without re-deriving anything. Template: [plan-template.md](references/plan-template.md).

Per outline slice, in outline order:

- **Implements:** the slice ID (`S2`). Do not copy its signatures or file list. Add only what the outline lacks.
- **Changes:** what to do in each file, concretely enough that the implementer does not need to make design choices. Short snippets only where a shape is subtle.
- **Tests:** which tests to add or change and what each asserts.
- **Verify:** exact commands, starting with the outline's test checkpoint.
- **Commit message:** Conventional Commit subject and body.
- **TODOs:** checkboxes, each independently executable, with exact references and acceptance criteria.

Plan-level sections, once:

- **PR stack** for monorepo work: each slice maps to one branch in a Graphite stack, one branch per slice, stacked in slice order. One row per slice with branch name `coreycole/<ticket>-<n>-<slug>`, concern, files and estimated reviewed lines. The implementer creates each branch with `gt create ...` once that slice's work is staged, which leaves the checkout ready for the next slice.
- **Risks and rollback**, a few lines.

Does not belong: restated outline signatures or file lists, re-argued design, workspace-prep text (that is `q-workspace`), process notes.

## Rules

- Every outline slice appears exactly once. No plan slice without an outline slice. If the outline is wrong or unbuildable, stop and say what is wrong in your final message; do not silently diverge from it.
- Every signature you use matches the outline exactly. If it cannot, that is an outline change.
- Firm decisions get full detail. Preference and Open items stay minimal and are flagged.
- No length cap, but if a slice's section is longer than its outline section plus about 80 lines, check you are not restating.

## Done

Run `just sync-thoughts` from the chestnut-flake root or from cn-agents. If it fails, say so in your final message. Your final message names the plan path, the slice count, and anything the outline left unclear.
