// The Lead watch kind (`box.settle-notify.watch`): an override configuration thing placed on a
// workspace or session so sessions here and below notify the Lead webhook. Data only: every facet imports it.

import {
	arr,
	bool,
	editor,
	type IdOf,
	method,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { settleNotifyPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** Statuses a Lead watch may notify on, in canonical order. */
export const WATCH_STATUSES = ["settled", "question", "error"] as const;

/** One notification status. */
export const WatchStatus = oneOf(...WATCH_STATUSES);

/** One notification status (`"settled" | "question" | "error"`). */
export type WatchStatus = (typeof WATCH_STATUSES)[number];

/** Subset of notification statuses. */
export const WatchStatuses = arr(WatchStatus);

/** Maximum length for a watch's optional label. */
export const WATCH_LABEL_MAX = 200;

/** Schema for a watch's optional label. */
export const WatchLabel = str({ max: WATCH_LABEL_MAX });

/** Stored shape of a Lead watch's settings value. */
export const LeadWatchValue = obj({
	label: WatchLabel,
	statuses: WatchStatuses,
});

/** Stored shape of a Lead watch's settings value. */
export type LeadWatchValue = Static<typeof LeadWatchValue>;

/** Default Lead watch value when created with no overrides. */
export const DEFAULT_WATCH_VALUE: LeadWatchValue = {
	label: "",
	statuses: [...WATCH_STATUSES],
};

/** Optional make input for a Lead watch; omitted fields take defaults. */
export const LeadWatchInput = obj({
	label: opt(WatchLabel),
	statuses: opt(WatchStatuses),
});

/** Returns only known statuses in canonical `WATCH_STATUSES` order without duplicates. */
export function normalizeWatchStatuses(statuses: readonly WatchStatus[]): WatchStatus[] {
	return WATCH_STATUSES.filter((status) => statuses.includes(status));
}

/**
 * Place-level Lead watch (`box.settle-notify.watch`).
 * `override: true`: one watch per place, nearest shown applies, and "Disable here" suppresses all
 * watches from above at that place and below with no fallback. Placeable on sessions too (no `appliesOnlyBelow`).
 */
export const LeadWatchKind = settleNotifyPlugin.thing("watch", {
	version: 1,
	make: { atLeast: editor },
	override: true,
	state: {
		label: str(),
		statuses: WatchStatuses,
	},
	methods: {
		setLabel: method(obj({ label: WatchLabel }), str()),
		setStatus: method(obj({ status: WatchStatus, on: bool() }), WatchStatuses),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["label", "statuses"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setLabel", "setStatus"],
			atLeast: editor,
		},
	},
	input: LeadWatchInput,
});

/** A Lead watch thing's id. */
export type LeadWatchId = IdOf<typeof LeadWatchKind>;

/** A Lead watch thing's id as a schema. */
export const LeadWatchId = str<LeadWatchId>();
