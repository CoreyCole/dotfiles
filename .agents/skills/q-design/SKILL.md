---
name: q-design
description: Third QRSPI stage. Reads the research artifacts plus the desired outcome and writes one design.md - what we want to build (direction and decisions) followed by the outline, how we are going to get there (the header file for the detailed plan - types, signatures, schema and API shape, file map, vertical slices with test checkpoints, and a plan to verify the work after the implementation stack is reviewed) - plus ADRs, then stops once for a single approval.
disable-model-invocation: true
---

# q-design

This stage writes one document, `design.md`: the design (what we want to build) first, the outline (how we are going to get there) at the end. It is approved once, as a whole.

## Inputs, in this order

1. The ticket or desired outcome given in the prompt.
1. `AGENTS.md`, the brainstorm and the questions doc. Note the firmness of every decision and any assumptions recorded while Corey was away.
1. `research/index.md`, then every research artifact it lists.
1. Only the **Key files** the index cites.

Do not search the codebase yourself. Open a file the research does not cite only to check a signature or close a specific gap, and name the gap in the design's Open questions or in your final response. If research is materially thin, stop and say in your final message what research is missing, rather than doing it yourself.

## What design.md is

One document in two parts. Template: [design-template.md](references/design-template.md).

### The design: what we want to build

Direction and decisions. A reader should get the whole idea in 5 lines.

Belongs:

- A 3 to 5 line summary for whoever approves the design.
- Desired end state, as behaviors (from the brainstorm, sharpened by research).
- Current state in at most about 10 bullets, linking to research instead of re-citing it.
- Patterns to follow and to avoid, a few lines each, each pointing at a real file from research.
- The chosen direction in one paragraph. Rejected alternatives in one line each; detail goes in ADRs.
- Decisions, each linked to an ADR when it is hard to reverse, surprising, or a real tradeoff. A disposition for every ADR candidate from the brainstorm: accepted (ADR), rejected (one line why), or not needed.

Does not belong in this part: file lists, function signatures, schema, slice order. Those go in the outline section at the end. Test commands, migration steps and code bodies go to `q-plan`.

Size: about 150 lines; 200 is a hard ceiling. Longer means the scope is too big. Say so and propose a split.

### The outline: how we are going to get there

The final section of `design.md`, and the header file for the detailed plan (`plan.md`). A reader gets every interface the change introduces or alters without any implementation. `q-plan` writes the detailed plan: it fills in the bodies and must match this header exactly, and the plan review checks that it does.

Belongs:

- Overview: 2 or 3 sentences linking the direction above.
- Types and signatures in fenced `go`, `proto`, `ts` or `sql` blocks. Real names, real packages.
- Database schema shape: tables, columns, constraints, indexes, migration order. No backfill scripts.
- API surface: RPCs, routes, events, their request and response shapes.
- Package and file map: which files are new and which change, one line each.
- Vertical slices. Each slice is a working, testable increment: it compiles, passes its own tests, and is reviewable alone. Each lists its files, the signatures it introduces, and a **test checkpoint** (the command or assertion that proves the slice works). Each slice maps to one branch in a Graphite stack, one branch per slice, stacked in slice order.
- Out of scope.
- **Verification plan**, last: how to verify the work after the implementation stack is reviewed. For each success criterion and desired behavior in the brainstorm and questions doc, the check (command, query, UI step or manual step, and the environment) and the expected result. One or two lines per criterion.

Does not belong: function bodies, step-by-step changes, test code, commit messages, workspace notes, re-argued design. If the outline shows the direction is wrong, fix the design part; do not change direction inside the outline.

Size: 150 to 200 lines. If it grows past about 250, either the slices are too detailed (move detail to the plan) or the scope needs a split.

## Slicing rules

- Slice vertically by behavior, not by layer. "Payout rounding stored and returned by the API" is a slice; "all the SQL" is not.
- Database work goes first: schema and migration, then store methods, then logic, API, and UI. A schema slice still ships with its tests.
- Keep behavior tests in the slice that adds the behavior.
- CI path changes (`.github/workflows/` and similar) get their own slice, usually last.
- Aim for few, meaningful slices: about 3 to 8 for a large ticket, 1 or 2 for a small one.
- Give each slice a stable ID (`S1`, `S2`, ...). The plan refers to slices by ID.

## Steps

1. Read the inputs. Note contradictions between research and Preference decisions, and every recorded assumption still pending Corey's review.
1. If a real design fork needs Corey (two eligible options, different behavior), put 2 or 3 options with pros, cons, risk and your recommendation in your final message, in at most 10 lines. One fork at a time. Do not ask him anything research already answers.
1. Write the design part of `design.md` and `adrs/<YYYY-MM-DD_HH-MM-SS>_<slug>.md` files ([adr-template.md](references/adr-template.md)).
1. Write the outline section at the end of `design.md`. Draft it from the design and the key files, and check every signature you change against the current code. Do not stop between the two parts.
1. Leave Open questions empty at approval. If one remains, it is a question for Corey now.
1. Stop once. Your final message gives the summary, the pending assumptions first, the open fork if any, and a one-line-per-slice summary of the outline. Do not approve `design.md` yourself or fill in its `approved:` line.
1. Corrections that arrive in this session before approval update `design.md`. Do not write `plan.md`.

## Done

Your final message is the one in the last step. Run `just sync-thoughts` only if the prompt asks you to.
