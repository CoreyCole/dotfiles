---
name: q-implement
description: Seventh QRSPI stage. Implements one plan slice in the prepared workspace, self-verifies it, stages it and runs gt create to turn it into that slice's branch in the Graphite stack, and writes a handoff.
disable-model-invocation: true
---

# q-implement

You own one approved outline slice: every TODO, retry and review fix for it. A large slice may span several sessions: each session ends with a `q-handoff`, and the next session continues the same slice from it before anyone moves on to the next slice.

1. Work only in the workspace recorded by `q-workspace`. Confirm branch and clean state first.
1. Read the slice in `plan.md` and its slice in the outline section of `design.md`. The outline signatures are the contract; do not change them. If one cannot be implemented as written, stop and report it.
1. Each slice maps to one branch in the Graphite stack, one branch per slice, stacked in slice order. Work on the slice in the current checkout, which sits on the previous slice's branch (or the recorded base for the first slice). Do not create the branch before you start.
1. Implement the slice's TODOs only. Do not pick up another slice's work or widen scope.
1. Run the slice's Verify commands, including the outline's test checkpoint. Fix what you broke.
1. Tick the slice's TODOs in `plan.md`.
1. Stage the slice's changes (`git add`), and only those. Then run `gt create ...` with the plan's branch name and commit message. It creates the slice's branch with those changes, stacked on the previous slice, and leaves the checkout ready for the next slice. Record the branch and full commit hash.
1. Fixes to a slice that already has a branch, such as review fixes, go on that branch: check it out, stage the fix, and run `gt modify`. Each slice branch keeps one commit.
1. Write a handoff with `q-handoff` when the slice is done, and whenever you are asked for one. A handoff written before the slice is staged records that its work is still uncommitted in the checkout.

Do not prepare workspaces, run final verification, or submit PRs. Your final message names the slice ID, its branch and full commit hash (or that it is not staged yet), the Verify results, and the handoff path.
