# Monitor Configuration

Omarchy Quattro configures displays in `~/.config/hypr/monitors.lua`, not `monitors.conf`. Match outputs with `desc:` so a dock cannot hand the rule to a different port.

## Use `desc:` matching for multi-monitor setups

Match monitors by EDID description instead of port name. This is essential for **DisplayLink docks** where port names (DVI-I-3, DVI-I-4) can shift when monitors are added or removed.

```bash
# Find monitor descriptions
hyprctl monitors | grep description
```

```conf
# Match by model name — follows the monitor, not the cable
monitor = desc:Dell Inc. DELL U2717D, 2560x1440, 0x0, 1, transform, 1
monitor = desc:LG Electronics 32GK650G, 2560x1440, 1440x0, 1
monitor = desc:LG Electronics LG TV, 3840x2160, 4000x0, 1

# Fallback for any unrecognized monitor
monitor = , preferred, auto, 1
```

Do not pin `workspace = 1, monitor:...` here. Quattro workspace numbers come from the block file below, not from a global monitor pin.

## One shared 1–10, not 1–5 on every bar

Quattro gives every monitor its own workspaces 1–10. The stock bar always draws the first five of that monitor's block, labeled 1–5. Swapping `~/.local/state/omarchy/monitor-workspaces` does not remove 1/2/3 from the LG bar.

This machine wants one strip: vertical Dell 1–3, middle LG 4–6, TV 7–9. `workspace_groups` in `~/.config/hypr/bindings.lua` owns that strip. Super+number, Super+Tab, and Super+scroll stay inside it. A window that opens on any other slot is moved back. The bar clone `~/.config/omarchy/plugins/coreycole.workspaces/` draws only that screen's numbers. It reads `~/.local/state/omarchy/monitors/workspaces` (older Omarchy wrote `monitor-workspaces`). Do not pin global ids with `hl.workspace_rule`; Omarchy's reconciler renumbers them back into the monitor's block.

Sources: `/usr/share/omarchy/default/hypr/monitor-workspaces.lua`, `/usr/share/omarchy/shell/plugins/bar/widgets/Workspaces.qml`, [Hyprland monitors](https://wiki.hypr.land/Configuring/Basics/Monitors/).

## Why not port-based matching?

Port names like `DVI-I-3` are assigned by the kernel/driver at enumeration time. With DisplayLink docks, unplugging one monitor can cause remaining monitors to shift to different port names. A monitor configured for portrait on port A will rotate the wrong monitor if it moves to that port.

`desc:` rules bind config to the monitor's identity, making the setup robust to any combination of monitors being connected.

## Follow-up: Seanix HDMI stays black (unproven, 2026-12-15)

Open. Do not call this fixed until both checks below pass. A live `hyprctl` reading of 60 Hz only proves the mode is applied now.

This machine only. Swarm Omarchy does not do it. Hawk Point iGPU (`1002:1900`), left Seanix `NX-EDG27` on `HDMI-A-1`, portrait (`transform = 1`). EDID: 144 Hz is 580.1 MHz into a 600 MHz HDMI max; 120 Hz is 497.8 MHz; 60 Hz is 248.1 MHz. Preferred mode is 144 Hz.

The panel stays black after reboot, and after the screensaver ends and the machine sleeps. Hyprland still sees the connector connected and modesets it, so there is no hotplug to recover from. The power button is a real `monitorremoved` / `monitoradded` and the picture returns. A kernel log with no DRM line, plus `Connector HDMI-A-1 disconnected` only after that button, means the link never retrained. Do not treat that power cycle as proof that DPMS wake worked. The reconciler then parks the left screen's windows on raw ids 4 and 6, which the bar does not draw. Labeled 4 is the middle LG's first slot, Hyprland id 11, not id 4.

`omarchy-system-lock` blanks every output about 5 seconds later via `omarchy-brightness-display off` (`hl.dsp.dpms({ action = "disable" })`). Unlock and screensaver dismiss call `omarchy-system-wake`. `omarchy-brightness-display on` skips that enable when Hyprland already reports every active output lit, so a sink that missed the train stays dark.

Change in `~/.config/hypr/monitors.lua`, applied live on 2026-12-15 and confirmed at 59.997 Hz:

```lua
hl.monitor({ output = seanix, mode = "2560x1440@60", position = "0x0", scale = 1, transform = 1 })
```

Do not switch it back to `@144` or `preferred`. A DDC VCP D6 power-cycle watcher was tried and removed. It was not shown to drop HPD, and it is not the fix.

When the user returns, check both, and say which one was not tested:

1. Reboot. The Seanix should light without the power button. `hyprctl monitors` should show `HDMI-A-1` at about 60 Hz and `transform` 1.
1. Let the screensaver end, then sleep, then wake. Same check. A black panel with the connector still `connected` means 60 Hz did not fix the retrain.

If either fails, do not add another poller first. Read `journalctl -b -k` for `HDMI-A-1` and the Hyprland log for `Modesetting HDMI-A-1`. A missing disconnect until the power button means the sink still did not lock. Next step is a GPU connector reset, not DDC, and not `@144`.

Sources: `/usr/share/omarchy/bin/omarchy-system-lock`, `/usr/share/omarchy/bin/omarchy-brightness-display`, `/usr/share/omarchy/shell/plugins/lock/Service.qml` (`idleBlankTimer`, 5000 ms), `/usr/share/omarchy/shell/plugins/services/idle/Service.qml`.
