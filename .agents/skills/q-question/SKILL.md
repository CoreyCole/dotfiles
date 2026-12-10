---
name: q-question
description: First QRSPI stage. A live brainstorm between Grok Bot and Corey about the desired outcome and behavior, ending in a brainstorm artifact and a factual research agenda. Use when starting a plan for a ticket or request. Not a child-agent stage.
disable-model-invocation: true
---

# q-question

Load `qrspi-planning` first. This stage is a conversation, not a task handed to a child agent. Grok Bot runs it directly with Corey in chat. No coding subagent asks Corey questions, and nothing is relayed through another agent. The same protocol works for any agent that is talking to Corey directly.

## What this stage is for

Pin down **what should be true when the work is done**, not how to get there.

In scope: the desired outcome, the observable behavior (who sees what, when, in which states), scope and non-goals, success criteria, constraints, risks, domain terms, and which decisions are Corey's to make.

Out of scope: a preferred approach, a chosen implementation, file or table names to change, a solution phrased as a question. Bring up an approach **only** when Corey names ideas to look into and consider. Then record each idea as an option for research to evaluate, not as a decision.

## Steps

1. **Create the plan dir** if none was given: `thoughts/CoreyCole/plans/<YYYY-MM-DD_HH-MM-SS>_<slug>/`, with `AGENTS.md` from `qrspi-planning/references/AGENTS-template.md`.
1. **Quick context scan, read-only.** Read the ticket and its comments and images, related cn-agents plan dirs, and at most a handful of monorepo files to get the vocabulary right. Do not map the code; that is research. Share a 3 to 5 line "what I found" and ask Corey to confirm or correct it.
1. **Interview.** Rules:
   - One question per message. Give your recommended answer and a one-line reason, then ask him to confirm, reject, or adjust.
   - **Ask test:** ask only what is Corey's to decide and what changes what research should read. Everything else goes under Deferred.
   - Never ask Corey a codebase fact. Look it up or defer it to research.
   - Resolve upstream decisions before downstream ones.
   - Normalize fuzzy terms to one canonical term; ask only when the mismatch changes scope or meaning.
   - Keep messages short. Stop when you would bet about 95% you know the outcome he wants, or when he says stop.
1. **Record each decision** with firmness Firm, Preference or Open (see `qrspi-planning`).
1. **Write the brainstorm** to `context/brainstorms/<ts>_<slug>.md` from [brainstorm-template.md](references/brainstorm-template.md). Structured sections, not a transcript.
1. **Write the questions doc** to `questions/<ts>_<slug>.md` from [questions-template.md](references/questions-template.md): every question asked during the brainstorm with its answer, then the research agenda. No length limit; its size follows how long the brainstorm ran.
1. **Get approval.** Send Corey the chestnutmoney.com link to the questions doc (never the markdown itself) and a 3 line summary. When he approves in chat, set `alignment: approved by Corey <ISO timestamp>` in the questions frontmatter. Then run `just sync-thoughts`.
1. **Hand off to research**: start the research stage's coding agent in rex on `q-research` with the plan dir and the questions path (see `coding-agent-in-rex` and the current configuration in `qrspi-planning`).

## Good research questions

- Factual and answerable from code, docs, data or tests.
- Intent-neutral: they do not reveal or assume the solution. "How is the payout amount computed today, and where is it stored?" not "Where should we add the new rounding step?"
- Bounded: each names the code zone or likely key files to start from.
- As many as the outcome needs. Each Open or Deferred decision maps to at least one question.
- Ideas Corey named become "Evaluate option X: what would it touch, what constrains it?" questions, with no preference implied.

## When Corey is away

If Corey does not answer within the session, or he asked the bot to proceed alone:

- Run the same steps without the interview. Answer your own questions from the ticket, prior plans and the scan.
- Record every self-made decision as **Preference** (a reasonable default) or **Open** (genuinely his call). Never mark one Firm.
- Add a `## Assumptions for Corey to review` section to the brainstorm, one line each, worst-if-wrong first.
- Set `alignment: assumed by Grok Bot <ISO timestamp>; pending Corey review` in the questions frontmatter, and proceed to research.
- Carry the assumptions forward. Show them to Corey first at the next checkpoint where he is present. In auto mode, nobody is waiting for that: at the design gate Grok Bot approves the design with its best judgement and records the approval and its assumptions (see `qrspi-planning`), and Corey reviews them afterwards.

## Milestones

`q-milestone-question` follows this same protocol for milestone outcomes and ticket shape.
