# Go toolchain: Nix for Chestnut, mise only if a global `go` is pinned

Chestnut's compiler is the Nix dev shell, not a pacman `go` and not `go@latest`.

- Flake: `~/cn/chestnut-flake/flake.nix` imports `pkgs-go.go_1_27`. The comment there says that pin is Go 1.27.3. `go.work` says `go 1.27.3`.
- Config: `~/.config/mise/config.toml` → `~/dotfiles/.config/mise/config.toml`
- Docs: [mise getting started](https://mise.jdx.dev/getting-started.html), [mise Go](https://mise.jdx.dev/lang/go.html)
- Omarchy helper: `omarchy-install-dev-env go` runs `mise use --global go@latest`. **Do not use it here.** mise's own error text suggests that command. It is still the wrong pin.

The global `go = "1.27.1"` line was removed from mise config in dotfiles commit `6e5a9c1` (2026-10-26). As of 2026-12-01 there is no `go` binary on PATH, no mise Go install, and no pacman `go`. Nix still has `/nix/store/*-go-1.27.3/bin/go` for the Chestnut shell.

## Why `omarchy update` then warns about goimports

`omarchy-update-mise` runs `MISE_MINIMUM_RELEASE_AGE=0 mise up`. Tools with a `go:` backend (`goimports`, `oapi-codegen`, `templ`, `gopls`, `dlv`, `sqls`) upgrade by running `go install`. Without a `go` binary those upgrades fail. mise keeps the previous lock, so the already-installed binaries stay. This step is a warning: `omarchy-update` continues. It is not the red abort. See [update-aur-openssl.md](update-aur-openssl.md) for the abort.

Re-pin only if global `mise up` should rebuild those tools:

```toml
# Match flake.nix pkgs-go.go_1_27, not go@latest.
go = "1.27.3"
```

Then `mise install -y`. A global mise `go` is on PATH outside the Nix shell. AUR Go builds unset `GOROOT` and `GOBIN` (`omarchy-update-aur-pkgs`) because a mismatched mise Go breaks PKGBUILDs. Prefer the Nix shell for Chestnut work either way.

## Pins that must match Chestnut

| Tool | Why |
|---|---|
| Nix `pkgs-go.go_1_27` | Chestnut compiler. Do not replace it with mise `go@latest`. |
| `golangci-lint = "2.4.0"` in mise | Historical mise pin. The flake now builds `pkgs-go.golangci-lint` with Go 1.27.3 (2.15.0 as of this note). Do not treat the mise pin as the Chestnut version. |
| `buf`, `mockery`, `sqlc`, `sqruff`, `protoc-gen-connect-openapi` | `monorepo/tools.versions` (CI reads the same file) |
| `templ = 0.3.1020`, `ifacemaker = 1.3.0` | chestnut-flake pins |

After changing mise tools, run:

```bash
mise install -y
```

zsh needs `eval "$(mise activate zsh)"` in `~/.zshrc`. Omarchy only activates mise for bash. See [dev-env-zsh.md](dev-env-zsh.md).
