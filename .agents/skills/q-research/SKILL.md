---
name: q-research
description: Second QRSPI stage. Answers the approved research questions with cited codebase facts and writes research artifacts plus a key-files index that the design step reads instead of searching the code itself.
disable-model-invocation: true
---

# q-research

Answer the approved research questions with facts from the code. You may spawn scouts for focused lookups.

## Inputs

- The questions doc named in the prompt, and its `alignment` line. If alignment is neither `approved by Corey` nor `assumed by Grok Bot`, stop and say so.
- The brainstorm doc, `AGENTS.md`, the ticket. Read these for **framing only**. They are not evidence of how the code behaves.
- Do not read `design.md` or `plan.md` even if they exist. Research stays blind to the solution.

## What to write

- One artifact per question cluster: `research/<YYYY-MM-DD_HH-MM-SS>_<topic>.md`.
- One `research/index.md` from [index-template.md](references/index-template.md). The design stage reads it first instead of searching the code, so get it right.

Each finding is a fact with a `path:line` citation, or it is marked **Unverified** with the reason. Describe how the code works today. Quote short snippets only when the shape matters.

## Rules

- **Facts, not opinions.** No "we should", no recommended approach, no design.
- **Options without a recommendation** for every Open or Deferred item in the questions doc, and for every idea Corey asked to consider: what each option would touch, what constrains it, existing precedent. Leave the choice to design.
- **Existing patterns.** When the code already solves a similar problem, cite where and how, so design can follow or reject it on purpose.
- **Constraints discovered.** Invariants, DB constraints, triggers, auth checks, customer gates, workflow determinism, generated code, CI rules: anything that limits the design.
- **Bounded search.** Search inside the repo root or named directories. When a bounded read cannot answer a question, record the gap instead of widening forever.
- Size: no line cap. Cover what the questions need, and no more.

## Scouts

Give a scout one question, the starting paths, and the report shape: Findings (with `path:line`), Relevant files, Smallest next-read set, Tests/docs/config, Gaps. Merge its report into your artifact; do not paste it whole.

## Coverage check

Before you finish, map every research question in the questions doc (not the brainstorm Q&A) to the artifact section that answers it, in the index's Coverage table. A question with no answer gets a Gap row and a reason.

## Done

Run `just sync-thoughts` from the chestnut-flake root or from cn-agents. If it fails, say so in your final message. Your final message names the index path and the coverage: how many questions are answered, and each gap.
