---
name: q-verify
description: Ninth QRSPI stage. Validates the finished change the way the codebase's own docs say to, writes a short verify.md with the evidence, and stops before any merge.
disable-model-invocation: true
---

# q-verify

1. Find how this codebase says to validate a change like this one: root and package `AGENTS.md`, `.agents/rules/`, the repo's testing, CI and verification docs and skills, and the plan's verify section. Follow them. This skill adds no checks of its own.
1. Run what those docs require for the touched code, and check the desired outcome from the brainstorm against real behavior. Show the output.
1. Fix a small defect in its own slice branch with `gt modify`. Record anything bigger as a finding.
1. Write `verify.md` in the plan directory: each success criterion with its evidence (command and result), findings, what is still manual, and known gaps. Keep it short.
1. Run `just sync-thoughts` from the chestnut-flake root or from cn-agents.
1. Stop. Do not merge or submit; the change still needs final approval. Your final message names `verify.md`, the result for each criterion, and what is still manual.
