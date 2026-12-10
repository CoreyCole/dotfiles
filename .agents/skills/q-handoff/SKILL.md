---
name: q-handoff
description: Write a handoff doc so a fresh coding session can continue your work, for example the same implementation slice, without your conversation. Use when asked to write a handoff, and when you finish a slice.
disable-model-invocation: true
---

# q-handoff

You are writing for a fresh agent that has not seen this conversation. It gets the handoff doc, the plan directory and the repository, and nothing else. A large slice can take several sessions; each one ends with a handoff, and the next session continues the same slice. A handoff never starts the next slice or stage.

Write the doc, then read it once as the successor would. If you could not act on it without asking you a question, fix it.

## Principles

- **The repository is the source of truth.** Say what you saw and when. The successor will check it against the real branch, commit and working tree, so give it the identifiers to check.
- **Link, do not copy.** Point at `design.md`, `plan.md`, the outline slice ID, ADRs, research files, PRs and commits by path, URL or hash. Do not paste diffs, plan text or commit messages.
- **Be concise and specific.** Use `path:line`, exact commands and exact names. Skip the narrative of the session.
- **Be honest.** Record what failed and what is still blocked, not only what worked. If you do not know a safe next step, say so instead of inventing one.
- **No secrets.** Leave out credentials, tokens, `.env` values, process IDs and pane IDs.

## What goes in

Write to `handoffs/<YYYY-MM-DD_HH-MM-SS>_<slug>.md` in the plan directory, with frontmatter holding the date, plan directory, stage, slice ID and, for implementation, the branch and HEAD commit.

1. **Goal and scope.** The stage and slice ID, the outcome this session was working toward, and what is out of scope.
1. **State of play.** Done, in progress and not started, by TODO in `plan.md`. Name the TODO you were in the middle of.
1. **Workspace and branch state.** Workspace path, current branch, stack parent, HEAD hash, and the `git status` summary. Say whether the slice's work is staged, committed or still loose in the checkout. The slice becomes its branch only when it is staged and `gt create ...` runs, so say whether that has happened.
1. **Verification.** The exact commands you ran, with pass or fail and the key output line. Separate what passed from what you have not run. Include the outline's test checkpoint for the slice.
1. **What worked and what did not.** Approaches that failed and why, dead ends, flaky tests, and root causes you proved, so the successor does not repeat them.
1. **Decisions and constraints.** Choices you made and why, firm decisions from `design.md` that apply, and any correction or instruction Corey gave, quoted, with image paths.
1. **Open questions and blockers.** Who or what each is waiting on.
1. **Next steps.** An ordered list that starts with the single next concrete action, with the file and command.
1. **Artifacts.** Every file you wrote or changed that the successor should read first, as paths or `path:line`.

## What the successor will do

It reads this doc, then checks the branch, HEAD, referenced files and working tree against what you wrote, and trusts the repository over the doc where they differ. Write so that check is quick: give the branch, hash and file list.

## Required ending

End in this order. Do not skip a step or reverse them.

1. Create the handoff file under the plan directory in `thoughts/`.
1. Sync thoughts. From the chestnut-flake root, run `just sync-thoughts`. That runs `cd cn-agents/thoughts && just sync-thoughts`. From canonical cn-agents, `just sync-thoughts` is the thoughts-only sync. If it fails, say the handoff is not synced.
1. Your final message is the paste for the successor, with nothing after it. It names the handoff path, says whether it is synced, names the skill to continue with (for example `q-implement` for the same slice), and tells the successor to read the handoff and verify the branch and working tree before doing anything else.
