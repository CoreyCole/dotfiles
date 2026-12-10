---
source: ~/dotfiles/.agents/skills/qrspi-planning/references/AGENTS-template.md
copied_by: the first QRSPI stage that runs (usually q-question, run by Grok Bot)
note: This is a template. The copy in each plan dir is living, curated memory. Keep it short and prune stale items.
---

# Plan Directory

This directory follows the QRSPI planning pipeline. It grows as stages complete and review loops add artifacts.

## Role of this AGENTS.md

The copy of this file inside a specific plan dir is long-term memory for that plan.

Use it to preserve only durable context that future agents should load before reading stage artifacts and code:

- pointers to canonical q-question artifacts: brainstorm/alignment and research agenda
- approved decisions that must not be undone accidentally
- important tradeoffs and rejected paths
- non-obvious invariants, gotchas, or review learnings
- scope boundaries, naming choices, or sequencing changes that define the work
- language/domain ambiguities future agents are likely to misuse
- ADR candidates that q-design must reconsider after research
- pointers to canonical artifacts or code locations for details

This file complements primary artifacts. It does not replace `context/brainstorms/`, `questions/`, `research/`, `design.md` (with its outline section), `design-product.md`, `plan.md`, `handoffs/`, or `reviews/`.

## Keep It Curated

Do not turn this file into a diary or dump.

Good candidates:

- stable decisions with downstream impact
- nuance that took real effort to learn
- review feedback that changed the accepted approach
- watch-out details easy to miss from happy-path artifacts

Bad candidates:

- raw command output or stack traces
- temporary debugging notes
- status updates already covered by `plan.md` checkboxes or handoffs
- long summaries of artifacts that already exist
- facts likely to go stale

When adding content:

- prefer short bullets
- include exact artifact paths or `file:line` references when useful
- update or delete stale items instead of appending contradictions
- keep the highest-signal items near the top
- if in doubt, leave it out

## How to Orient Yourself

1. Read this file's plan-specific memory first if it has been filled in.
1. Follow the stage skill you were given. It names your inputs and your output.

## Suggested Sections for Plan-Specific Memory

Keep only sections that earn their place:

- **Current focus** — what loop or checkpoint we are in
- **Canonical context** — pointers to q-question brainstorm/alignment and research agenda artifacts
- **Decisions to preserve** — approved choices, scope boundaries, naming, sequencing
- **Language and ambiguity notes** — canonical terms or soft-normalizations likely to matter later
- **Important tradeoffs / rejected paths** — only when future agents might reopen them
- **ADR candidates for design** — candidates raised before research; q-design decides disposition
- **Invariants / gotchas** — non-obvious rules, edge cases, traps
- **Canonical artifacts** — the few docs future agents should open first

## Stages and Skills

Short form of the stages, for orientation:

| Artifact | Stage | Skill | Gate |
|----------|-------|-------|------|
| `context/brainstorms/*.md`, `questions/*.md` | Question | `/skill:q-question` | Corey approves agenda (or the bot flags assumptions) |
| `research/*.md`, `research/index.md` | Research | `/skill:q-research` | Coverage check |
| `design.md` (design, then outline section), `adrs/` | Design | `/skill:q-design` | One approval (Corey's, or the bot's best judgement in auto mode, recorded with its assumptions) |
| `plan.md` | Plan | `/skill:q-plan` | Plan review next |
| `reviews/*_plan-review/review.md` | Plan review | `/skill:q-review` | Blocking findings to Corey |
| code changes, `handoffs/` | Implement | `/skill:q-implement` | Slice test checkpoint |
| `reviews/*_implementation-review/review.md` | Implementation review | `/skill:q-review` | Fixes to the implementer |
| `verify.md` | Verify | `/skill:q-verify` | Corey |

Product-design review is a standalone human-invoked helper, not a QRSPI stage or gate. If the human explicitly creates `design-product.md`, later stages may consume it; its absence is always normal.

## Review Behavior

Planning review happens before implementation:

- The plan review reads `design.md` (including its outline section), optional `design-product.md`, and `plan.md`.
- Clear planning findings are fixed directly in the parent docs.
- Findings needing codebase facts create research questions under the timestamped planning review directory.
- Run `/skill:q-research` on those questions (one `q-review` skill is enough; there are no separate review-research skills), then the answers are applied to the parent `design.md`, `design-product.md` and `plan.md`.
- Human judgment questions should be rare and go through `/answer`.

Implementation review happens after code exists:

- Straightforward code findings can be fixed immediately as a final review-fix slice stacked on top of the implementation.
- Deeper findings create a full QRSPI follow-up plan inside the timestamped implementation review directory.
- That implementation review directory owns its own `design.md` (with its outline section), `design-product.md`, and `plan.md` for follow-up slices.
- Never overwrite the parent plan's planning docs for implementation-review follow-up work.

## Path Convention

Top-level plan directories start with `thoughts/`:

```text
thoughts/[git_username]/plans/[timestamp]_[plan-name]/
```

Review follow-up plan directories live under the parent plan:

```text
thoughts/[git_username]/plans/[timestamp]_[plan-name]/reviews/YYYY-MM-DD_HH-MM-SS_[plan-name]_implementation-review/
```

Before creating a new plan directory or markdown artifact, run `~/dotfiles/spec_metadata.sh` and use its `Git Username`, `Timestamp For Filename`, and frontmatter fields.

Recommended top-level subdirectories:

- `prds/`
- `context/{brainstorms,question,research,design,design-product,plan,implement}/`
- `questions/`
- `research/`
- `adrs/`
- `handoffs/`
- `reviews/`

## Key Constraints

- Use stage-specific read-only discovery and write outputs under `context/[stage]/`; q-question also writes active context under `context/brainstorms/` for q-design.
- q-question's brainstorm artifact is the single structured place for early Language / Domain Model, Alignment, decision branches, interview rationale, and ADR candidates. `AGENTS.md` points to it and preserves only durable highlights.
- q-question is a live conversation between Grok Bot and Corey (or the bot alone when he is away). It aligns desired outcome, behavior, scope, terminology, and tradeoffs; it does not choose or recommend an implementation approach unless Corey names ideas to consider.
- q-research reads `AGENTS.md` and the question doc for framing only. Use `AGENTS.md` and the question doc to understand what to look for. Do not treat them as proof of current behavior. Every factual answer must be grounded in current code/docs/tests with file:line references.
- q-design consumes q-question Language / Alignment context and ADR candidates after research, asks only unresolved design-direction questions, and records ADR-candidate disposition.
- QRSPI ADRs use the simplified body format by default: title plus 1-3 sentences covering context, decision, and why; optional sections only when valuable.
- Keep Question and Research in separate, focused contexts.
- Research reads `AGENTS.md` and `questions/*.md` for framing, but stays blind to forward-looking plan docs unless a review follow-up question explicitly references a review artifact.
- Product design is optional. Use it for product-critical, high-stakes, user-facing PRD-sensitive, compliance/security-sensitive, or irreversible user/data behavior changes; skip it for internal tools, bugfixes, refactors, and low product-risk work.
- The plan is a tactical machine document, but it still gets an LLM review before implementation.
- Planning review edits docs directly; implementation review fixes code only for straightforward findings and uses a review-dir QRSPI plan for deeper work.
- Implementation runs in a fresh filesystem copy named for the plan directory or ticket slug. Never use `git worktree`; use macOS `cp -ac source-dir clean-copy-dir` or Linux `cp -a --reflink=auto source-dir clean-copy-dir`.
- For `cn-agents` QRSPI implementation, the fresh workspace starts from latest `main`, then each tracked edit slice gets a Graphite branch (`gt create ..._slice-N`) and Graphite commit. Do not commit slices directly to `main`; merge the completed implementation stack back with `/cn-agents-merge` after implementation/review.

## Handoffs

Use handoffs for checkpoint status. Promote only durable, high-signal learnings into this AGENTS.md.

- Resume stage work with `/skill:q-resume`.
- Create handoffs with `/skill:q-handoff`.
- During implementation, continue with `/skill:q-resume [handoff]` until the final completion handoff points to the implementation review.
- Implementation handoffs should record the fresh implementation directory path when known, or explicitly tell the next agent to create the fresh copy before editing.
