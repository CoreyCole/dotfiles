# plan.md template

```markdown
---
date: <ISO datetime with offset>
stage: plan
plan_dir: thoughts/<owner>/plans/<dir>
design: thoughts/<owner>/plans/<dir>/design.md  # the outline is its last section
---

# Plan: <title>

## Status
- [ ] S1 <name>
- [ ] S2 <name>

## PR stack
One Graphite branch per slice, stacked in slice order. Each is created with `gt create ...` once the slice's work is staged.
| # | Slice | Branch | Concern | Est. reviewed lines |
| --- | --- | --- | --- | --- |
| 1 | S1 | `coreycole/<ticket>-1-<slug>` | ... | ~250 |

## S1: <name>
Implements: outline S1.

### Changes
- `pkg/payout/rounding.go`: add the modes as an enum with ...; reject unknown values at parse time.

### Tests
- `TestRounding_HalfEven`: asserts ...

### Verify
- `go test ./pkg/payout/... -run TestRounding`

### Commit message
`feat(payout): add rounding modes`

### TODOs
- [ ] Add rounding modes — acceptance: tests above pass.

## S2: <name>
...

## Risks and rollback
- ...
```
