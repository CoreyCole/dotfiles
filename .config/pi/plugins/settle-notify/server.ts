// Server facet for `box.settle-notify`: serves the `box.settle-notify.watch` thing kind
// backed by a per-thing value and registers loopback-only session-control routes under
// `/x/box.settle-notify/ctl/`.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	DEFAULT_WATCH_VALUE,
	LeadWatchKind,
	LeadWatchValue,
	normalizeWatchStatuses,
	WATCH_STATUSES,
	type WatchStatus,
} from "./contract.ts";
import { registerCtlRoutes } from "./ctl.ts";
import { settleNotifyPlugin } from "./plugin.ts";

/**
 * Per-thing value storing each Lead watch's label and enabled statuses.
 * Uses short name `"settings"` (not `"watch"`, which is the kind's own name).
 */
const WatchSettings = settleNotifyPlugin.thingValue(LeadWatchKind, "settings", {
	version: 1,
	schema: LeadWatchValue,
	empty: {
		label: DEFAULT_WATCH_VALUE.label,
		statuses: [...DEFAULT_WATCH_VALUE.statuses],
	},
});

export default defineFacet((host) => {
	thingServer(host, LeadWatchKind, {
		values: [WatchSettings],
		implement: ({ thing, self }) => {
			const settings = WatchSettings.at(self, thing);
			return {
				label: () => self.derive([settings.value], ([{ label }]) => label),
				statuses: () => self.derive([settings.value], ([{ statuses }]) => normalizeWatchStatuses(statuses)),
				setLabel: async ({ label }, ctx) => {
					const trimmed = label.trim();
					await settings.update((current) => {
						current.label = trimmed;
						return current;
					}, ctx);
					return trimmed;
				},
				setStatus: async ({ status, on }, ctx) => {
					let written: WatchStatus[] = [];
					await settings.update((current) => {
						const existing = normalizeWatchStatuses(current.statuses);
						written = normalizeWatchStatuses(
							on ? [...existing, status] : existing.filter((candidate) => candidate !== status),
						);
						current.statuses = [...written];
						return current;
					}, ctx);
					return written;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await WatchSettings.start(
				thing,
				{
					label: input.label?.trim() ?? "",
					statuses: input.statuses === undefined ? [...WATCH_STATUSES] : normalizeWatchStatuses(input.statuses),
				},
				ctx,
			);
		},
	});
	registerCtlRoutes(host);
});
