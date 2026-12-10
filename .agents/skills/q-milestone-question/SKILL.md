---
name: q-milestone-question
description: First stage of milestone (project) planning. A live brainstorm between Grok Bot and Corey about milestone outcomes, scope, dependencies and ticket shape, using the q-question protocol.
disable-model-invocation: true
---

# q-milestone-question

Load `qrspi-planning` and `qrspi-project-planning` first. Follow the `q-question` protocol exactly: Grok Bot runs it live with Corey in chat (or alone, with assumptions recorded, when he is away), and no child agent interviews him.

Focus the interview on the milestone, not on any one ticket:

- The outcome the milestone delivers and how Corey will know it is done.
- Scope and non-goals at milestone level.
- Dependencies on other teams, systems, releases or customers.
- Ticket shape: what a good ticket in this milestone looks like and roughly how many.
- Which tickets likely touch the ledger, the database, a state machine, an external API or a customer boundary.

Do not pick an approach or split tickets yet; `q-milestone-design` does that after research.

Write the brainstorm and the research agenda with the `q-question` templates, record alignment in the questions frontmatter, run `just sync-thoughts`, and start the `q-milestone-research` stage.
