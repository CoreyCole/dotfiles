---
name: linear-test-triage
description: "Linear recipes for Bolt regression-test bug tickets in project CG Launch Ready (label 'bug auto test'): exhaustive dedupe search across titles, descriptions, comments and attachments; create; comment + refresh occurrences on an existing ticket; relate. Uses linearis + linear-gql with $LINEAR_API_KEY."
disable-model-invocation: true
---

# Linear: Bolt test-failure triage (CG Launch Ready)

## Secrets
`$LINEAR_API_KEY` from the environment. NEVER print/echo/log/write its value (no `env`, `printenv`, `set -x`).
Tools are the same as in /home/box/.pi/agent/skills/linear-sentry-triage/SKILL.md (`linearis`, `linear-gql`); read its Tools section.

## Ids (always pass by UUID)
```bash
P=6636d185-0e6a-4e02-98ed-798ba22f7cae      # project CG Launch Ready
T=c750642c-32a1-4b45-932c-f08378450606      # team PRO
L_AUTO=e5e68a6c-4119-449e-aa1b-344d5849abf2 # label "bug auto test"
L_BUG=299631a9-37e9-48f5-b90b-b26d4f9cfa60  # Bug
L_CGIC=0955694e-3a63-401f-b564-f5cdae1f9698 # customer-cgic
```

## 1. Dedupe search (MANDATORY before every create; run it again right before creating/commenting)
The project has 250+ tickets, so `issues list --limit` alone is NOT enough. Search ALL of these, including Done/Canceled/archived:
a) every test id (e.g. `cgic-local-develop.cgic-aml-renewal`, and its short form `cgic-aml-renewal`), b) the test name,
c) any PRO-#### the test name cites (e.g. "PRO-10952: ..." → read PRO-10952: it is often the test-coverage ticket; a bug
found by that test is related to it, not a duplicate), d) the suite id, e) the root-cause keywords (RPC/method name,
file path, function, error text, UI element).
```bash
s() { linear-gql 'query($p:ID!,$s:String!){
  t:issues(filter:{project:{id:{eq:$p}},title:{containsIgnoreCase:$s}},first:50,includeArchived:true){nodes{identifier title state{name} url}}
  d:issues(filter:{project:{id:{eq:$p}},description:{containsIgnoreCase:$s}},first:50,includeArchived:true){nodes{identifier title state{name} url}}
  c:comments(filter:{body:{containsIgnoreCase:$s},issue:{project:{id:{eq:$p}}}},first:50){nodes{issue{identifier title state{name} url}}}
  a:attachments(filter:{or:[{title:{containsIgnoreCase:$s}},{subtitle:{containsIgnoreCase:$s}},{url:{containsIgnoreCase:$s}}]},first:50){nodes{url issue{identifier title state{name} project{id}}}}
}' "$(jq -nc --arg p $P --arg s "$1" '{p:$p,s:$s}')" | jq -c --arg p $P '[.data.t.nodes[],.data.d.nodes[],(.data.c.nodes[]|.issue),(.data.a.nodes[]|select(.issue.project.id==$p)|.issue)]|unique_by(.identifier)|.[]|{identifier,title,state:.state.name}'; }
s "cgic-aml-renewal"; s "AML renewal"; s "UpsertProducerTermination"
# all tickets already carrying the auto-test label:
linear-gql 'query($p:ID!,$l:ID!){issues(filter:{project:{id:{eq:$p}},labels:{id:{eq:$l}}},first:100,includeArchived:true){nodes{identifier title state{name}}}}' "$(jq -nc --arg p $P --arg l $L_AUTO '{p:$p,l:$l}')"
linearis issues read PRO-123     # read candidates in full (description + comments) before deciding
```
If a query errors (schema), fall back to `linearis issues search "<s>" --project $P --include-archived --limit 50` and say so.
Decision: same root cause (or same test failing the same way on a later date) → comment on existing; different root cause → new.
When unsure: new ticket, mention the near match and relate it.

## 2. Create
Title: plain-English root cause (not "Test failed: ..."). Description from the template in test-results-investigate.
```bash
linearis issues create "<title>" --team $T --project $P --labels $L_AUTO,$L_BUG,$L_CGIC \
  --description "$(cat desc.md)" --priority 3 --fields identifier,url --compact
linearis attachments create PRO-123 --url "<final.html url>" --title "Bolt report <suite> <run>" --subtitle "<outcome>"
```
Status Backlog, unassigned. Never create labels/projects.

## 3. Existing ticket: comment + refresh occurrences
Only on tickets in CG Launch Ready. Read description; rebuild the WHOLE "## Occurrences" table (keep every old row,
add new rows, sort by date), update with `linearis issues update <id> --description "$(cat desc.md)"`, add the auto-test
label with `--labels $L_AUTO --label-mode add`, then `linearis issues discuss <id> --body "$(cat c.md)"` saying what's new
(run, outcome, whether the root cause still holds at the new develop SHA). Attach the new report link.
Done ticket that fails again → comment "regressed", move to Backlog.

## 4. Relate
`linearis issues relations add PRO-1 --related PRO-2`. Outside CG Launch Ready: relations only, no other edits.
Never delete tickets.
