# Agent skill links and symlink skill directories

`omarchy-agent-skills-link` links each skill under `$OMARCHY_PATH/default/agents/skills` into:

- `~/.agents/skills`
- `~/.claude/skills`
- `~/.codex/skills`
- `~/.pi/agent/skills`
- `~/.gemini/config/skills`
- `~/.hermes/skills`
- `~/.hermes/profiles/*/skills`

Migrations `1794988405`, `1795093910`, and `1795181196` call that command. `omarchy-dev-link` and `omarchy-provision-user` call it too.

## Failure

The linker ends with:

```bash
ln -sfn -t "$dir" -- "${pending[@]}"
```

`-n` (`--no-dereference`) is there so a skill link that points at a directory is replaced, not written into. GNU `ln` also refuses to treat the `-t` path as a directory when that path is itself a symlink:

```text
ln: target '/home/coreycole/.claude/skills': Not a directory
```

`mkdir -p` on that symlink succeeds, because it follows the link. Only `ln -sfn -t` fails. With `set -e`, the migration stops and every later migration stays pending.

On this machine `~/.claude` points at `~/dotfiles/.claude`, and `skills` is `../.agents/skills`. That is one shared skill tree. Do not replace it with a real directory permanently. Claude would stop seeing skills that live only in `~/dotfiles/.agents/skills`.

The same links are already written into `~/.agents/skills` before the Claude path fails, so Claude already sees them through the symlink. Codex, Pi, and Hermes are later in the list and do not get the new links until the command finishes.

## Unblock an update without dropping the symlink

The skills path must be a real directory while every pending migration that calls the linker runs. Then put the symlink back.

```bash
mv ~/dotfiles/.claude/skills ~/dotfiles/.claude/skills.symlink-bak
mkdir ~/dotfiles/.claude/skills
omarchy-migrate
rm -rf ~/dotfiles/.claude/skills
mv ~/dotfiles/.claude/skills.symlink-bak ~/dotfiles/.claude/skills
```

`omarchy-update` still has work after migrations (orphan packages, hooks, mise, AUR, boot check). Run that after the symlink is restored. A finished migration is marked in `~/.local/state/omarchy/migrations/` and is not run again.

A later migration or `omarchy dev link` can hit the same `ln` error. The packaged script needs to resolve a symlink skills directory before `ln -t`. Do not edit `/usr/bin/omarchy-agent-skills-link`; package updates overwrite it.

Source: `/usr/bin/omarchy-agent-skills-link`.
