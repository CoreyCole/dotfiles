# research/index.md template

```markdown
---
date: <ISO datetime with offset>
stage: research
plan_dir: thoughts/<owner>/plans/<dir>
question_doc: thoughts/<owner>/plans/<dir>/questions/<file>.md
---

# Research index: <title>

## Summary
5 to 10 lines. What the code does today in the area this ticket touches.

## Key files
The files design should open. Design opens these and little else.
| Path:line | Why it matters |
| --- | --- |
| `pkg/x/y.go:120` | Computes payout amount; single writer of `payouts.amount` |

## Existing patterns
- <pattern> — `path:line`. One or two lines on how it works.

## Constraints discovered
- <constraint> — `path:line`.

## Options for Open and Deferred items
### <item>
- Option A: touches ..., constrained by ..., precedent `path:line`.
- Option B: ...
(No recommendation.)

## Coverage
| Question | Answered in | Status |
| --- | --- | --- |
| Q1 | `research/<file>.md#section` | answered / gap: <reason> |

## Artifacts
- `research/<file>.md` — one line.
```
