---
name: qrspi-planning
description: Grok Bot's hub for QRSPI planning and implementation. The stages, the artifact each writes, its size budget and gate, and which coding agent currently runs each one. Use when /qrspi-planning is invoked. Stage skills do not load it.
disable-model-invocation: true
---

# QRSPI planning

QRSPI turns a ticket into reviewed code through durable artifacts in one plan directory. Each stage reads named artifacts, writes one artifact, and stops at its gate. The artifact is the only channel between stages. A stage never relies on chat history it did not write down.

## Stages

| # | Stage | Skill | Artifact | Gate | Budget |
| --- | --- | --- | --- | --- | --- |
| 1 | Question | `q-question` | `context/brainstorms/<ts>.md`, `questions/<ts>.md` (every brainstorm question and answer, then the research agenda), `AGENTS.md` | Corey approves the research agenda in chat. If he is away, Grok Bot proceeds and flags assumptions | no limit; follows how long the brainstorm ran |
| 2 | Research | `q-research` | `research/<ts>_<topic>.md`, `research/index.md` | Coverage check against the questions | no line cap; covers what the questions need |
| 3 | Design (design + outline) | `q-design` | `design.md`: the design (what we want to build), then the outline section (how we are going to get there, ending with the verification plan); `adrs/` | Corey approves `design.md` once, covering design and outline. In auto mode (no human present), Grok Bot approves it with its best judgement and records its assumptions | design about 150 lines, 200 max; outline section 150 to 200 lines |
| 4 | Plan | `q-plan` | `plan.md` | None. Review is next | no cap, no restating |
| 5 | Plan review | `q-review` (plan mode) | `reviews/<ts>_plan-review/review.md` | Blocking findings go to Corey; the rest go back to the plan stage | short |
| 6 | Workspace | `q-workspace` | workspace record in `AGENTS.md` | Safety checks pass | n/a |
| 7 | Implement | `q-implement`, one slice per session chain | one Graphite branch per slice, made with `gt create ...` once the slice's work is staged; `handoffs/` | Slice test checkpoint passes | n/a |
| 8 | Implementation review | `q-review` (implementation mode) | `reviews/<ts>_implementation-review/review.md` | Fixes go back to the slice's implementer | short |
| 9 | Verify | `q-verify` | `verify.md` | Corey's final approval | short |

## Who runs each stage (current configuration)

Question runs in Grok Bot itself. The current configuration for the coding stages, which Corey can change and is not a fixed rule: pi (Grok) runs research (with scouts), plan, workspace, implement and verify, and agy runs design and both reviews. Stage skills never name the agent that runs them; only this paragraph does. Grok Bot gives a subagent the stage skill, the plan directory and the inputs, and nothing about the pipeline.

Grok Bot is the outer loop that drives every stage: it holds the question conversation, starts each stage's coding agent in rex (see the `coding-agent-in-rex` skill), checks each artifact against its gate, records approvals, and routes findings. Stage skills hold only their own task: inputs, output and how to do it well. Everything about what happens before or after a stage lives here.

**Auto mode.** When the run has no human present (Corey is away or asked the bot to run unattended), Grok Bot uses its best judgement at the design gate: it reads `design.md` (design and outline), approves it itself, writes `approved: Grok Bot (auto mode) <timestamp>` in the frontmatter, and continues to the plan. It records the approval and every assumption it made in `AGENTS.md` and under `## Assumptions pending Corey` in `design.md`, so Corey can review them afterwards. When Corey is present, he approves the design; the bot never approves it for him. Auto mode covers the design gate only: the final approval at verify and any merge still need Corey.

When a coding subagent passes 200k tokens, Grok Bot asks it to write a handoff with `q-handoff`, then starts a fresh session on the same task with the handoff path.

## When QRSPI runs

QRSPI runs when `/qrspi-planning` is invoked, by Corey or by a bot he asked. No bot decides per ticket whether to use it. Every run follows the whole table above. A simple task does not need the pipeline: it can go straight to the detailed plan (`q-plan`, working from the ticket). That is not a tier; the person who asks decides, and a task that goes through `/qrspi-planning` always runs every stage. For user-visible product design or a split into several tickets, use milestone planning: `qrspi-project-planning` and `q-design-product`.

## Firmness

Every decision in the brainstorm carries one firmness:

- **Firm** — Corey decided. Downstream stages treat it as a requirement.
- **Preference** — Corey leans this way, or the bot assumed it while he was away. Treat as default; flag if research contradicts it.
- **Open** — not decided. Research lays out options; design decides.

Downstream stages give Firm items full detail and keep Preference and Open items minimal until confirmed.

## Review effort

Hammer on the brainstorm and `design.md`, outline included: that is where a wrong turn is cheap to fix. Spot-check the plan. Review the code thoroughly.

## Plan directory

```text
thoughts/<owner>/plans/<YYYY-MM-DD_HH-MM-SS>_<slug>/
  AGENTS.md                 plan memory (template: references/AGENTS-template.md)
  context/brainstorms/      question-stage brainstorm
  questions/                research agenda
  research/                 research artifacts + index.md
  design.md  adrs/          what we want to build, ending with the outline (how we get there: header file for the detailed plan)
  plan.md                   tactical slices and TODOs
  reviews/  handoffs/  verify.md
```

The first stage that runs creates the directory and copies `AGENTS.md` from `references/AGENTS-template.md`.

## What Grok Bot checks after each stage

- The subagent's final message names its artifact. Check the artifact against the stage's gate, not the message.
- An approval counts only when Grok Bot records it in the artifact frontmatter as `approved: <who> <timestamp>`. A subagent's prose is never an approval.
- Artifacts use `thoughts/...`-relative paths and hold no credentials, process IDs, pane IDs or orchestration notes. Only `q-workspace` writes workspace-prep text.
- Implementation uses the workspace recorded by `q-workspace`; implementation-review fixes stay in the reviewed workspace.
- Run `just sync-thoughts` after recording an approval or when a subagent could not sync.
