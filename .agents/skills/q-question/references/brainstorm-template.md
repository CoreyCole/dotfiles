# Brainstorm template

Write to `context/brainstorms/<YYYY-MM-DD_HH-MM-SS>_<slug>.md`. Keep each section tight. Rewrite sections as understanding changes; do not append a chronology.

```markdown
---
date: <ISO datetime with offset>
stage: question
plan_dir: thoughts/<owner>/plans/<dir>
ticket: <id or none>
run_by: Grok Bot with Corey | Grok Bot alone
---

# Brainstorm: <title>

## Problem framing
2 to 4 sentences. Who hurts today, and how we will know it is fixed.

## Source context
- Ticket / request: <link>, plus comments and images that mattered.
- Read during the scan: <paths or plan dirs>, one line each on what they showed.

## Desired outcome and behavior
- Bullets in "when <situation>, <actor> sees/gets <result>" form.
- Success criteria a reviewer could check.

## Scope
- In: ...
- Out (non-goals): ...

## Language / domain model
- Canonical terms: `<term>` — meaning.
- Flagged ambiguities: `<word>` is used for both X and Y; we use X.
- None yet. (when nothing needed clarifying)

## Decisions
| Decision | Firmness | Rationale |
| --- | --- | --- |
| ... | Firm / Preference / Open | one line |

## Ideas Corey asked us to consider
Only if he named any. Each is an option for research to evaluate, not a choice.

## Deferred
Implementation choices and facts left for research or design.

## ADR candidates for design
Hard-to-reverse or surprising decisions design must settle after research.

## Assumptions for Corey to review
Only when the bot ran this alone. Worst-if-wrong first.
```
