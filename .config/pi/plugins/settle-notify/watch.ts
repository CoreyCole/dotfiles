// Pure helpers for resolving the nearest Lead watch, filtering statuses, and building session paths.

import { type Context, type LocateAnswer, type Reference, until, withTicks } from "@earendil-works/pi-roam/v1";
import type { HeldThing, Holding } from "@earendil-works/pi-roam/v1/worker/harness";
import { LeadWatchKind, normalizeWatchStatuses, type WatchStatus } from "./contract.ts";

export interface ActiveWatch {
	readonly thing: string;
	readonly label: string | undefined;
	readonly statuses: readonly WatchStatus[];
}

/**
 * Returns the watch's label when non-empty, else the watch thing's name, else undefined.
 */
export function resolveWatchLabel(label: string | undefined, name: string | undefined): string | undefined {
	const trimmedLabel = label?.trim() ?? "";
	if (trimmedLabel.length > 0) return trimmedLabel;
	const trimmedName = name?.trim() ?? "";
	return trimmedName.length > 0 ? trimmedName : undefined;
}

/**
 * Returns whether the active watch allows notifications for `status`.
 * Stored `statuses: []` notifies on nothing.
 */
export function watchAllowsStatus(watch: Pick<ActiveWatch, "statuses"> | undefined, status: WatchStatus): boolean {
	if (watch === undefined) return false;
	return watch.statuses.includes(status);
}

/**
 * Extracts active watch metadata from a held `LeadWatchKind` entry if its reference is live and grants `read`.
 */
export function extractActiveWatch(held: HeldThing | undefined): ActiveWatch | undefined {
	if (held === undefined) return undefined;
	if (held.ref.state.value.kind !== "live") return undefined;
	const ref = held.ref as unknown as Reference<typeof LeadWatchKind.contract>;
	const read = withTicks(ref, "read");
	if (read === undefined) return undefined;
	const label = resolveWatchLabel(read.label.value, ref.name.value);
	const statuses = normalizeWatchStatuses(read.statuses.value);
	return {
		thing: held.thing,
		label,
		statuses,
	};
}

/**
 * Selects the nearest watch (`list.at(-1)`) from a held list ordered farthest-first / nearest-last.
 */
export function selectNearestWatch(list: readonly HeldThing[] | undefined): ActiveWatch | undefined {
	if (!list || list.length === 0) return undefined;
	return extractActiveWatch(list.at(-1));
}

/**
 * Synchronously selects the nearest live Lead watch from a `Holding`.
 */
export function selectNearestWatchFromHolding(holding: Holding | undefined | null): ActiveWatch | undefined {
	if (!holding) return undefined;
	return selectNearestWatch(holding.things.get(LeadWatchKind.name));
}

/**
 * Resolves the nearest Lead watch from a `Holding`, waiting briefly if the nearest reference is still `loading`.
 */
export async function resolveNearestWatchFromHolding(
	holding: Holding | undefined | null,
	context: Context,
): Promise<ActiveWatch | undefined> {
	if (!holding) return undefined;
	const list = holding.things.get(LeadWatchKind.name);
	const nearest = list?.at(-1);
	if (nearest === undefined) return undefined;
	if (nearest.ref.state.value.kind === "loading") {
		try {
			await until(nearest.ref.state, (state) => state.kind !== "loading", context);
		} catch {
			// Bounded wait timed out or worker disposed; fall through to current state check.
		}
	}
	return extractActiveWatch(nearest);
}

/**
 * Builds the `sessionPath` array of place names from Pi down to the session from a `LocateAnswer`.
 * Keeps Pi's stored root name as `Locate` provides it; returns `[]` when unavailable or denied.
 */
export function buildSessionPath(located: LocateAnswer | undefined | null): string[] {
	if (!located || located.kind !== "ready") return [];
	return located.path.map((row) => row.name);
}

/**
 * Reads the session's own name (last element of `path`) from a `LocateAnswer`, or `null` when unavailable.
 */
export function sessionTitleFromLocate(located: LocateAnswer | undefined | null): string | null {
	if (!located || located.kind !== "ready") return null;
	const name = located.path.at(-1)?.name?.trim() ?? "";
	return name.length > 0 ? name : null;
}
