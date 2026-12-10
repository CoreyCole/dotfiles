# design.md template

````markdown
---
date: <ISO datetime with offset>
stage: design
plan_dir: thoughts/<owner>/plans/<dir>
research_index: thoughts/<owner>/plans/<dir>/research/index.md
approved: <empty until design and outline are approved: "Corey <timestamp>", or "Grok Bot (auto mode) <timestamp>" when no human is present>
---

# Design: <title>

<!-- Part 1, the design: what we want to build. -->

## Summary
3 to 5 lines: what changes, the direction, the one thing to watch.

## Desired end state
- Behavior bullets.

## Current state
At most 10 bullets, each linking to `research/...#section`.

## Patterns to follow
- <pattern> — `path` (from research). Why.

## Patterns to avoid
- <anti-pattern> — why.

## Direction
One paragraph.

Rejected:
- <alternative> — one line why. (ADR link if any)

## Decisions
| Decision | Firmness | ADR |
| --- | --- | --- |

ADR candidate disposition:
- <candidate> — accepted (`adrs/...`) / rejected: <why> / not needed.

## Assumptions pending Corey
Only when the question stage ran without him, or Grok Bot approved this design in auto mode. List each assumption and the approval, worst-if-wrong first.

## Open questions
None at approval.

## Outline
How we are going to get there: the header file for the detailed plan (`plan.md`). The plan must match it exactly.

### Overview
2 or 3 sentences.

### Types and signatures
```go
type PayoutRounding struct {
    Mode RoundingMode
}

func (s *Service) ComputePayout(ctx context.Context, in ComputePayoutInput) (Payout, error)
```

### Database schema (if any)
```sql
alter table payouts add column rounding_mode text not null default 'half_even';
```
Migration order: ...

### API surface (if any)
```proto
rpc GetPayout(GetPayoutRequest) returns (GetPayoutResponse);
```

### File map
- `pkg/payout/rounding.go` (new) — rounding modes.
- `pkg/payout/service.go` (modify) — uses rounding.

### Slices
#### S1: <behavior>
Files: `...` (new), `...` (modify)
Introduces: `ComputePayout` rounding param, migration `NNNN_add_rounding_mode`.
Test checkpoint: `go test ./pkg/payout/... -run TestRounding`

#### S2: <behavior>
...

### Out of scope
- ...

### Verification plan
How to verify the work after the implementation stack is reviewed. One row per success criterion from the brainstorm and questions doc.
| Success criterion | Check (command, query, UI or manual step; environment) | Expected result |
| --- | --- | --- |
````
