# Omarchy update stopped on an AUR dependency the stable mirror does not have

Seen 2026-12-01. `omarchy update` upgraded system packages, then exited red at the AUR step:

```
-> No AUR package found for openssl-3 (required by: antigravity-ide)
-> could not find all required packages: openssl-3
```

That is not a typo in the PKGBUILD, and it is not a reason to install OpenSSL from a raw Arch mirror.

## What changed upstream

On 2026-12-01 Arch split OpenSSL:

- [`openssl` 4.1.1](https://archlinux.org/packages/core/x86_64/openssl/) provides `libssl.so=4-64`
- [`openssl-3` 3.5.10](https://archlinux.org/packages/core/x86_64/openssl-3/) is the 3.5 LTS package and provides `libssl.so=3-64`

`antigravity-ide` 2.8.0-1 depends on `openssl-3`. The installed 2.7.0-1 still depends on `openssl`. AUR comments: [antigravity-ide](https://aur.archlinux.org/packages/antigravity-ide).

## What this machine has

Omarchy's Arch mirror is `https://stable-mirror.omarchy.org`. On 2026-12-01 that mirror's `core.db` was still last-modified 2026-10-22 and still published one package, `openssl` 3.6.5-1. `openssl-3-3.5.10-1-x86_64.pkg.tar.zst` returned 404.

`yay -Sua` only sees enabled repos. It cannot see a package that exists on archlinux.org but not on this mirror.

## Do not partial-upgrade

Do not `pacman -S openssl-3` from a live Arch mirror, and do not add a second Arch mirror to satisfy one AUR package. This machine would then mix Omarchy's October core snapshot with Arch's December OpenSSL 4 split. Partial upgrades are unsupported: [System maintenance#Partial upgrades are unsupported](https://wiki.archlinux.org/title/System_maintenance#Partial_upgrades_are_unsupported).

`openssl` 3.6.5 and `openssl-3` both provide `libssl.so=3-64`. Pulling the new pair early can also replace the system `openssl` the rest of the install was built against.

## How the updater treats this

`omarchy-update` uses `set -e`. `omarchy-update-mise` is allowed to fail. `omarchy-update-aur-pkgs` is not: it runs `yay -Sua --noconfirm --cleanafter --ignore gcc14,gcc14-libs` and the script stops before `omarchy-update-boot` and the reboot prompt.

On this x86 machine `omarchy-lifecycle-dispatch --resolve update-verify` is empty (boot verify is a no-op until a platform boot package exists). The practical miss is the reboot prompt. A `linux-omarchy` upgrade in the same run is already on disk.

Hold the foreign package, finish the update, then drop the hold when the mirror has `openssl-3`:

```bash
# /etc/pacman.conf [options]
IgnorePkg = antigravity-ide
```

`yay -Sua` honors `IgnorePkg`. `omarchy update` will then get past the AUR step. Remove the line after:

```bash
curl -fsSI https://stable-mirror.omarchy.org/core/os/x86_64/openssl-3-3.5.10-1-x86_64.pkg.tar.zst
```

returns 200, or `pacman -Ss '^openssl-3$'` shows the package. See [Pacman#Skip package from being upgraded](https://wiki.archlinux.org/title/Pacman#Skip_package_from_being_upgraded).

Leaving 2.7.0-1 installed is safe. It already links the system OpenSSL 3 libraries this mirror ships.

## Related mise failure in the same run

`mise up` failing on `goimports` / `oapi-codegen` is a separate warning. See [mise-go.md](mise-go.md). It does not abort `omarchy update`.
