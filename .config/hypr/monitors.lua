-- Scale, resolution and arrangement are set from the monitor panel in the top
-- bar, as are refresh rate and rotation, and saved for each monitor in
-- ~/.local/state/omarchy/monitors/settings. This file is for what the panel
-- doesn't cover, and it loads after Omarchy's defaults. A choice made in the
-- panel still wins for that monitor, unless the panel's choices are switched
-- off below.
--
-- See https://wiki.hypr.land/Configuring/Basics/Monitors/
-- List current monitors and supported resolutions with: hyprctl monitors all

-- Ignore the monitor panel's saved choices, so this file alone sets every
-- monitor, such as to keep the same setup in your dotfiles across machines.
-- The panel's changes then last only until Hyprland reloads. With the panel
-- off, match a monitor by its description rather than the port it's in:
-- hl.monitor({ output = "desc:Dell Inc. DELL U2723QE", mode = "preferred", position = "auto", scale = 1.5 })
-- omarchy_monitor_panel_settings = false

-- Scale every monitor without a choice of its own (Omarchy picks "auto").
-- hl.monitor({ output = "", mode = "preferred", position = "auto", scale = 1.6 })

-- GTK and XWayland scale, a whole number (Omarchy sets 2 until a scale is
-- chosen in the panel, then follows the lowest monitor scale).
-- hl.env("GDK_SCALE", "1")

-- Keep a monitor off, such as the phantom output an Apple 6K XDR can show.
-- hl.monitor({ output = "DP-3", disabled = true })

-- Run a mode the panel doesn't offer: a resolution below 1080p or of another
-- shape, a fast rate at a resolution other than the current one, or a scale
-- outside its presets.
-- hl.monitor({ output = "DP-2", mode = "2560x1440@144", position = "auto", scale = 1.5 })

-- 10-bit color.
-- hl.monitor({ output = "DP-2", mode = "preferred", position = "auto", scale = 1, bitdepth = 10 })

-- Variable refresh rate (0 = off, 1 = always, 2 = fullscreen only, 3 = fullscreen games/video).
-- hl.config({ misc = { vrr = 2 } })

local dell = "desc:Dell Inc. DELL U2717D"
local seanix = "desc:Seanix Technology Inc NX-EDG27  NIX27F17"
local lg_monitor = "desc:LG Electronics 32GK650G"
local lg_hdr = "desc:LG Electronics LG HDR 4K 0x0000E053"
local lg_tv = "desc:LG Electronics LG TV"

hl.env("GDK_SCALE", "1")

hl.monitor({ output = dell, mode = "2560x1440", position = "0x0", scale = 1, transform = 1 })
-- 144 Hz is 580 MHz into a 600 MHz HDMI limit on this iGPU. The link does not
-- retrain after boot or sleep, and the connector stays "connected" so nothing retries.
hl.monitor({ output = seanix, mode = "2560x1440@60", position = "0x0", scale = 1, transform = 1 })
hl.monitor({ output = lg_monitor, mode = "2560x1440", position = "1440x0", scale = 1 })
hl.monitor({ output = lg_tv, mode = "3840x2160", position = "4000x0", scale = 1 })
hl.monitor({ output = "", mode = "preferred", position = "auto", scale = 1 })

-- Full-width equal stack on the focused portrait monitor. Reapply-only, never toggles.
local function collapse_scrolling_workspace(id)
	local ws = hl.get_workspace(id)
	if not ws or ws.tiled_layout ~= "scrolling" or (ws.windows or 0) < 2 then
		return
	end

	local wins = ws:get_windows()
	if not wins then
		return
	end

	local leftmost
	local columns = {}
	local column_count = 0
	for _, window in ipairs(wins) do
		if not window.floating and window.at then
			if not leftmost or window.at.x < leftmost.at.x then
				leftmost = window
			end
			if not columns[window.at.x] then
				columns[window.at.x] = true
				column_count = column_count + 1
			end
		end
	end

	if not leftmost or column_count < 2 then
		return
	end

	hl.dispatch(hl.dsp.focus({ window = leftmost }))
	for _ = 1, column_count - 1 do
		hl.dispatch(hl.dsp.layout("consume"))
	end
end

local function focused_portrait_monitor()
	local active = hl.get_active_monitor()
	if not active then
		return nil
	end

	for _, selector in ipairs({ dell, seanix }) do
		local monitor = hl.get_monitor(selector)
		if monitor and monitor.id == active.id then
			return active
		end
	end
end

function stack_portrait_windows()
	if not focused_portrait_monitor() then
		return
	end

	local ws = hl.get_active_workspace()
	if not ws then
		return
	end

	local active = hl.get_active_window()
	local id = ws.id

	hl.workspace_rule({
		workspace = tostring(id),
		layout = "scrolling",
	})

	local function restack()
		collapse_scrolling_workspace(id)
		if active then
			hl.dispatch(hl.dsp.focus({ window = active }))
		end
	end

	restack()
	hl.timer(restack, { timeout = 80, type = "oneshot" })
	hl.timer(restack, { timeout = 250, type = "oneshot" })
end
