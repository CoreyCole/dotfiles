# AppImages

Omarchy has no AppImage installer. `omarchy install app` and `omarchy-pkg-add` install repo or AUR packages only. There is no current AUR package for the CurseForge desktop app. `wowup-cf-bin` is a different addon manager.

`fuse2` must be installed. This machine already has it. Without it, an AppImage cannot mount its filesystem.

## Install one AppImage

1. Make the file executable. A download is mode `644`, so the kernel refuses to run it.
2. Move it out of `~/Downloads`. A launcher entry that points at Downloads breaks when the file is deleted.
3. Add a desktop file under `~/.local/share/applications/`. The shell launcher reads that directory.
4. Run `update-desktop-database ~/.local/share/applications`.

Stable path:

```bash
install -m 755 ~/Downloads/curseforge-latest-linux.AppImage ~/.local/bin/curseforge.AppImage
```

Desktop file `~/.local/share/applications/curseforge.desktop`:

```ini
[Desktop Entry]
Type=Application
Name=CurseForge
Comment=CurseForge app
Exec=/home/coreycole/.local/bin/curseforge.AppImage --no-sandbox %U
Icon=curseforge
Terminal=false
Categories=Utility;
StartupWMClass=CurseForge
```

The CurseForge 1.325 AppImage ships `Exec=AppRun --no-sandbox %U` and `StartupWMClass=CurseForge`. Keep `--no-sandbox`. Copy `usr/share/icons/hicolor/1024x1024/apps/curseforge.png` to `~/.local/share/icons/hicolor/1024x1024/apps/`.

Extract the real icon and `StartupWMClass` from the AppImage if the launcher icon is missing:

```bash
~/.local/bin/curseforge.AppImage --appimage-extract
```

That writes `./squashfs-root/`. Copy the `.desktop` and icon from there, then delete the extract. Point `Exec=` at the AppImage path, not at a file inside the extract.

## Do not

- Run `omarchy-refresh-applications` to install this. That command copies Omarchy's own desktop files into `~/.local/share/applications/` and refreshes the database. It does not register an AppImage. A same-named file would be overwritten.
- Leave the AppImage in `~/Downloads`.

## If it fails to start

Electron AppImages on Arch sometimes refuse to start because `chrome-sandbox` is not setuid. The error mentions `chrome-sandbox` or the SUID sandbox. The usual workaround is `curseforge.AppImage --no-sandbox`. Prefer that in the desktop `Exec=` line only after the sandbox error is confirmed.

Sources: [Arch Wiki AppImage](https://wiki.archlinux.org/title/AppImage), [AppImage user guide](https://docs.appimage.org/introduction/quickstart.html).
