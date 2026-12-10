---
name: q-resume
description: Resume a QRSPI handoff in its recorded workspace.
disable-model-invocation: true
---

# q-resume

Read the handoff, plan memory, current plan status, and only needed artifacts. Confirm the workspace is safe, then self-verify the handoff's completed slice with its targeted tests and relevant diff/check evidence before performing one bounded pending activity. Record that evidence in the replacement handoff or final completion. If implementation slices remain unchecked, continue implementation rather than routing a slice to review or verify.

If the resumed role is q-ceo, this session is the only CEO. It owns every durable `q-manager` named in the handoff. Steer those managers. Do not start a second manager for the same task. Do not write "other CEO" as an owner. Follow `q-ceo` and `q-handoff`.
