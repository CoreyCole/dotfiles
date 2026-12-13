---
name: pr-links
description: >-
  Use whenever you give a person a link to a pull request in
  premiumlabs/monorepo, especially a PR in a Graphite stack: report, summary,
  chat message, or handoff.
disable-model-invocation: true
---
# PR links

Corey prefers Graphite links over GitHub links for premiumlabs/monorepo PRs.

- Link a PR as `https://app.graphite.com/github/pr/premiumlabs/monorepo/<number>`.
- For a stack, link the stack tip, so the whole stack shows.
- Don't paste `https://github.com/premiumlabs/monorepo/pull/<number>` in a report, summary, chat message, or handoff.
- `gh` and `gt` commands still talk to GitHub as usual.
- Links inside PR descriptions or other repo content follow that repo's own skills (for example the flake's `submit` and `describe-pr`).
