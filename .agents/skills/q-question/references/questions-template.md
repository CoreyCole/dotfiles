# Questions doc template

Write to `questions/<YYYY-MM-DD_HH-MM-SS>_<slug>.md`. No length limit. It records every question asked during the brainstorm and its answer, then the research agenda, so its size depends on how long the brainstorm ran. No solution.

```markdown
---
date: <ISO datetime with offset>
stage: question
plan_dir: thoughts/<owner>/plans/<dir>
brainstorm_doc: thoughts/<owner>/plans/<dir>/context/brainstorms/<file>.md
alignment: approved by Corey <timestamp> | assumed by Grok Bot <timestamp>; pending Corey review
---

# Research questions: <title>

## Outcome in one paragraph
What should be true when done, in behavior terms. Copied from the brainstorm.

## Brainstorm questions and answers
Every question asked, in the order asked, with the answer and who gave it (Corey, or Grok Bot when it ran alone).
1. Q: <question> — A: <answer> (Corey | assumed by Grok Bot)
1. ...

## Research questions
1. <factual, intent-neutral question> — start at: `<code zone or likely files>`
1. ...

## Options to evaluate (only if Corey named ideas)
- Option A: <idea>. Research: what it would touch and what constrains it. No recommendation.

## Deferred items research must cover
- <Open or Deferred decision> — lay out options with evidence, no recommendation.

## Codebase starting points
- `<path>` — why it is likely relevant.
```
