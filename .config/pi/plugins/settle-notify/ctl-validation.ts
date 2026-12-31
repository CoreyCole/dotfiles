// Pure input validation, name/path resolution, model matching, and default folder helpers for ctl routes.

import { createHash } from "node:crypto";
import path from "node:path";
import type { KindName, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ModelChoice, THINKING_LEVELS, type ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { ANSWER_ENTRIES_MAX, SAID_MAX, type WhenBusy } from "@earendil-works/pi-roam/v1/sessions";
import { normalizeWatchStatuses, WATCH_LABEL_MAX, WATCH_STATUSES, type WatchStatus } from "./contract.ts";

export const DEFAULT_ANSWER_ENTRIES = 25;
export const DEFAULT_ANSWER_LIMIT = 1;
export const MAX_ANSWER_LIMIT = 100;
export const NAME_MAX = 200;
export const TARGET_MAX = 1000;
export const FOLDER_MAX = 4096;
export const REQUEST_ID_MAX = 200;

export type ValidationResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: string };

export interface WatchSpec {
	readonly label?: string;
	readonly statuses?: readonly WatchStatus[];
}

export interface PlaceBody {
	readonly name: string;
	readonly parent?: string;
	readonly folder?: string;
	readonly watch?: boolean | WatchSpec;
}

export type ModelInput =
	| { readonly kind: "string"; readonly raw: string }
	| {
			readonly kind: "object";
			readonly provider: string;
			readonly model: string;
			readonly thinking?: ThinkingLevel;
	  };

export interface SessionBody {
	readonly place: string;
	readonly name: string;
	readonly model?: ModelInput;
	readonly prompt?: string;
}

export interface SendBody {
	readonly session: string;
	readonly text: string;
	readonly whenBusy?: WhenBusy;
	readonly requestId?: string;
}

export interface AnswerQuery {
	readonly session: string;
	readonly entries: number;
	readonly limit: number;
}

export interface StopBody {
	readonly session: string;
}

export interface ArchiveBody {
	readonly session: string;
	readonly restore: boolean;
}

export interface SessionsQuery {
	readonly place: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRequiredString(
	record: Record<string, unknown>,
	field: string,
	max: number,
	options?: { readonly trim?: boolean },
): ValidationResult<string> {
	const raw = record[field];
	if (typeof raw !== "string") return { ok: false, error: `${field} must be a string` };
	const value = options?.trim === false ? raw : raw.trim();
	if (value.trim().length === 0) return { ok: false, error: `${field} must not be empty` };
	if (value.length > max) return { ok: false, error: `${field} exceeds ${max} characters` };
	return { ok: true, value };
}

function readOptionalString(
	record: Record<string, unknown>,
	field: string,
	max: number,
	options?: { readonly trim?: boolean },
): ValidationResult<string | undefined> {
	const raw = record[field];
	if (raw === undefined) return { ok: true, value: undefined };
	if (typeof raw !== "string") return { ok: false, error: `${field} must be a string` };
	const value = options?.trim === false ? raw : raw.trim();
	if (value.trim().length === 0) return { ok: false, error: `${field} must not be empty` };
	if (value.length > max) return { ok: false, error: `${field} exceeds ${max} characters` };
	return { ok: true, value };
}

function isThinkingLevel(value: string): value is ThinkingLevel {
	return (THINKING_LEVELS as readonly string[]).includes(value);
}

function isWatchStatus(value: unknown): value is WatchStatus {
	return typeof value === "string" && (WATCH_STATUSES as readonly string[]).includes(value);
}

/** Validates `POST /ctl/place` JSON body. */
export function validatePlaceBody(raw: unknown): ValidationResult<PlaceBody> {
	if (!isPlainObject(raw)) return { ok: false, error: "body must be a JSON object" };

	const name = readRequiredString(raw, "name", NAME_MAX);
	if (!name.ok) return name;

	const parent = readOptionalString(raw, "parent", TARGET_MAX);
	if (!parent.ok) return parent;

	const folder = readOptionalString(raw, "folder", FOLDER_MAX);
	if (!folder.ok) return folder;

	let watch: boolean | WatchSpec | undefined;
	if (raw.watch !== undefined) {
		if (typeof raw.watch === "boolean") {
			watch = raw.watch;
		} else if (isPlainObject(raw.watch)) {
			let label: string | undefined;
			if (raw.watch.label !== undefined) {
				if (typeof raw.watch.label !== "string") {
					return { ok: false, error: "watch.label must be a string" };
				}
				const trimmed = raw.watch.label.trim();
				if (trimmed.length > WATCH_LABEL_MAX) {
					return { ok: false, error: `watch.label exceeds ${WATCH_LABEL_MAX} characters` };
				}
				label = trimmed;
			}
			let statuses: WatchStatus[] | undefined;
			if (raw.watch.statuses !== undefined) {
				if (!Array.isArray(raw.watch.statuses) || !raw.watch.statuses.every(isWatchStatus)) {
					return { ok: false, error: `watch.statuses must be an array of ${WATCH_STATUSES.join("|")}` };
				}
				statuses = normalizeWatchStatuses(raw.watch.statuses);
			}
			watch = {
				...(label === undefined ? {} : { label }),
				...(statuses === undefined ? {} : { statuses }),
			};
		} else {
			return { ok: false, error: "watch must be a boolean or object" };
		}
	}

	return {
		ok: true,
		value: {
			name: name.value,
			...(parent.value === undefined ? {} : { parent: parent.value }),
			...(folder.value === undefined ? {} : { folder: folder.value }),
			...(watch === undefined ? {} : { watch }),
		},
	};
}

/** Validates `POST /ctl/session` JSON body. */
export function validateSessionBody(raw: unknown): ValidationResult<SessionBody> {
	if (!isPlainObject(raw)) return { ok: false, error: "body must be a JSON object" };

	const place = readRequiredString(raw, "place", TARGET_MAX);
	if (!place.ok) return place;

	const name = readRequiredString(raw, "name", NAME_MAX);
	if (!name.ok) return name;

	let model: ModelInput | undefined;
	if (raw.model !== undefined) {
		if (typeof raw.model === "string") {
			const trimmed = raw.model.trim();
			if (trimmed.length === 0) return { ok: false, error: "model must not be empty" };
			if (trimmed.length > 400) return { ok: false, error: "model exceeds 400 characters" };
			model = { kind: "string", raw: trimmed };
		} else if (isPlainObject(raw.model)) {
			const provider = readRequiredString(raw.model, "provider", 200);
			if (!provider.ok) return { ok: false, error: `model.${provider.error}` };
			const modelId = readRequiredString(raw.model, "model", 200);
			if (!modelId.ok) return { ok: false, error: `model.${modelId.error}` };
			let thinking: ThinkingLevel | undefined;
			if (raw.model.thinking !== undefined) {
				if (typeof raw.model.thinking !== "string" || !isThinkingLevel(raw.model.thinking)) {
					return { ok: false, error: `model.thinking must be one of ${THINKING_LEVELS.join("|")}` };
				}
				thinking = raw.model.thinking;
			}
			model = {
				kind: "object",
				provider: provider.value,
				model: modelId.value,
				...(thinking === undefined ? {} : { thinking }),
			};
		} else {
			return { ok: false, error: "model must be a string or { provider, model, thinking? }" };
		}
	}

	const prompt = readOptionalString(raw, "prompt", SAID_MAX, { trim: false });
	if (!prompt.ok) return prompt;

	return {
		ok: true,
		value: {
			place: place.value,
			name: name.value,
			...(model === undefined ? {} : { model }),
			...(prompt.value === undefined ? {} : { prompt: prompt.value }),
		},
	};
}

/** Validates `POST /ctl/send` JSON body. */
export function validateSendBody(raw: unknown): ValidationResult<SendBody> {
	if (!isPlainObject(raw)) return { ok: false, error: "body must be a JSON object" };

	const session = readRequiredString(raw, "session", TARGET_MAX);
	if (!session.ok) return session;

	const text = readRequiredString(raw, "text", SAID_MAX, { trim: false });
	if (!text.ok) return text;

	let whenBusy: WhenBusy | undefined;
	if (raw.whenBusy !== undefined) {
		if (raw.whenBusy !== "followUp" && raw.whenBusy !== "steer") {
			return { ok: false, error: 'whenBusy must be "followUp" or "steer"' };
		}
		whenBusy = raw.whenBusy;
	}

	const requestId = readOptionalString(raw, "requestId", REQUEST_ID_MAX);
	if (!requestId.ok) return requestId;

	return {
		ok: true,
		value: {
			session: session.value,
			text: text.value,
			...(whenBusy === undefined ? {} : { whenBusy }),
			...(requestId.value === undefined ? {} : { requestId: requestId.value }),
		},
	};
}

function parseBoundedIntParam(
	raw: string | null,
	name: string,
	fallback: number,
	min: number,
	max: number,
): ValidationResult<number> {
	if (raw === null || raw.trim() === "") return { ok: true, value: fallback };
	if (!/^\d+$/.test(raw.trim())) return { ok: false, error: `${name} must be an integer between ${min} and ${max}` };
	const parsed = Number.parseInt(raw.trim(), 10);
	if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
		return { ok: false, error: `${name} must be an integer between ${min} and ${max}` };
	}
	return { ok: true, value: parsed };
}

/** Validates `GET /ctl/answer` query parameters. */
export function validateAnswerQuery(query: URLSearchParams): ValidationResult<AnswerQuery> {
	const session = query.get("session")?.trim() ?? "";
	if (session.length === 0) return { ok: false, error: "session query parameter is required" };
	if (session.length > TARGET_MAX) return { ok: false, error: `session exceeds ${TARGET_MAX} characters` };

	const entries = parseBoundedIntParam(query.get("entries"), "entries", DEFAULT_ANSWER_ENTRIES, 1, ANSWER_ENTRIES_MAX);
	if (!entries.ok) return entries;

	const limit = parseBoundedIntParam(query.get("limit"), "limit", DEFAULT_ANSWER_LIMIT, 1, MAX_ANSWER_LIMIT);
	if (!limit.ok) return limit;

	return {
		ok: true,
		value: {
			session,
			entries: entries.value,
			limit: limit.value,
		},
	};
}

/** Validates `POST /ctl/stop` JSON body. */
export function validateStopBody(raw: unknown): ValidationResult<StopBody> {
	if (!isPlainObject(raw)) return { ok: false, error: "body must be a JSON object" };
	const session = readRequiredString(raw, "session", TARGET_MAX);
	if (!session.ok) return session;
	return { ok: true, value: { session: session.value } };
}

/** Validates `POST /ctl/archive` JSON body. `restore` defaults to false; only a boolean is accepted. */
export function validateArchiveBody(raw: unknown): ValidationResult<ArchiveBody> {
	if (!isPlainObject(raw)) return { ok: false, error: "body must be a JSON object" };
	const session = readRequiredString(raw, "session", TARGET_MAX);
	if (!session.ok) return session;
	if (raw.restore !== undefined && typeof raw.restore !== "boolean") {
		return { ok: false, error: "restore must be a boolean" };
	}
	return { ok: true, value: { session: session.value, restore: raw.restore === true } };
}

/** Validates `GET /ctl/sessions` query parameters. */
export function validateSessionsQuery(query: URLSearchParams): ValidationResult<SessionsQuery> {
	const place = query.get("place")?.trim() ?? "";
	if (place.length === 0) return { ok: false, error: "place query parameter is required" };
	if (place.length > TARGET_MAX) return { ok: false, error: `place exceeds ${TARGET_MAX} characters` };
	return { ok: true, value: { place } };
}

export interface NamedPlace {
	readonly id: WorkspaceId;
	readonly name: string;
	readonly kind: KindName;
	readonly path: readonly string[];
	readonly parentId: WorkspaceId | null;
}

export interface NamedSession {
	readonly id: SessionId;
	readonly title: string;
	readonly path: readonly string[];
}

export type ResolveResult<T> =
	| { readonly kind: "found"; readonly item: T }
	| { readonly kind: "not_found" }
	| { readonly kind: "ambiguous"; readonly candidates: readonly T[] };

function splitPathSegments(raw: string): string[] {
	return raw
		.split("/")
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
}

function sameSegments(a: readonly string[], b: readonly string[], ignoreCase: boolean): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) {
		const left = a[i]!;
		const right = b[i]!;
		if (ignoreCase ? left.toLowerCase() !== right.toLowerCase() : left !== right) return false;
	}
	return true;
}

function pickSingleOrAmbiguous<T>(matches: readonly T[]): ResolveResult<T> | undefined {
	if (matches.length === 1) return { kind: "found", item: matches[0]! };
	if (matches.length > 1) return { kind: "ambiguous", candidates: matches };
	return undefined;
}

/**
 * Resolves a place by exact id, `/`-separated path (with or without leading Pi root name), or leaf name.
 * Also recognizes `"/"` and `"Pi"` for the root workspace when no child matches.
 */
export function resolvePlaceTarget(
	raw: string,
	places: readonly NamedPlace[],
	piId: WorkspaceId,
): ResolveResult<NamedPlace> {
	const trimmed = raw.trim();
	if (trimmed.length === 0) return { kind: "not_found" };

	const byId = places.find((place) => place.id === trimmed);
	if (byId !== undefined) return { kind: "found", item: byId };

	if (trimmed === "/") {
		const root = places.find((place) => place.id === piId);
		return root ? { kind: "found", item: root } : { kind: "not_found" };
	}

	const segments = splitPathSegments(trimmed);
	if (segments.length === 0) return { kind: "not_found" };

	// Match full path (including Pi root) or path relative to Pi, exact-case first then case-insensitive.
	for (const ignoreCase of [false, true]) {
		const matched = places.filter(
			(place) =>
				sameSegments(place.path, segments, ignoreCase) ||
				(place.path.length > 1 && sameSegments(place.path.slice(1), segments, ignoreCase)),
		);
		const picked = pickSingleOrAmbiguous(matched);
		if (picked !== undefined) return picked;
	}

	// Single segment without `/`: fall back to leaf name anywhere in the tree.
	if (!trimmed.includes("/")) {
		for (const ignoreCase of [false, true]) {
			const matched = places.filter((place) =>
				ignoreCase ? place.name.toLowerCase() === trimmed.toLowerCase() : place.name === trimmed,
			);
			const picked = pickSingleOrAmbiguous(matched);
			if (picked !== undefined) return picked;
		}
		if (trimmed.toLowerCase() === "pi") {
			const root = places.find((place) => place.id === piId);
			if (root !== undefined) return { kind: "found", item: root };
		}
	}

	return { kind: "not_found" };
}

/**
 * Resolves a session by exact id, `/`-separated path (with or without leading Pi root name), or leaf title.
 */
export function resolveSessionTarget(raw: string, sessions: readonly NamedSession[]): ResolveResult<NamedSession> {
	const trimmed = raw.trim();
	if (trimmed.length === 0) return { kind: "not_found" };

	const byId = sessions.find((session) => session.id === trimmed);
	if (byId !== undefined) return { kind: "found", item: byId };

	const segments = splitPathSegments(trimmed);
	if (segments.length === 0) return { kind: "not_found" };

	for (const ignoreCase of [false, true]) {
		const matched = sessions.filter(
			(session) =>
				sameSegments(session.path, segments, ignoreCase) ||
				(session.path.length > 1 && sameSegments(session.path.slice(1), segments, ignoreCase)),
		);
		const picked = pickSingleOrAmbiguous(matched);
		if (picked !== undefined) return picked;
	}

	if (!trimmed.includes("/")) {
		for (const ignoreCase of [false, true]) {
			const matched = sessions.filter((session) =>
				ignoreCase ? session.title.toLowerCase() === trimmed.toLowerCase() : session.title === trimmed,
			);
			const picked = pickSingleOrAmbiguous(matched);
			if (picked !== undefined) return picked;
		}
	}

	return { kind: "not_found" };
}

export interface ModelCandidate {
	readonly provider: ProviderId;
	readonly providerName: string;
	readonly name: string;
	readonly model: ModelId;
}

export type ModelResolution =
	| { readonly kind: "found"; readonly choice: ModelChoice }
	| { readonly kind: "not_found"; readonly error: string }
	| { readonly kind: "ambiguous"; readonly candidates: readonly ModelCandidate[] };

function providerMatches(row: ProviderRows, query: string): boolean {
	if (row.provider === query) return true;
	const lower = query.toLowerCase();
	return row.name.toLowerCase() === lower || row.providerName.toLowerCase() === lower;
}

function splitOptionalThinking(raw: string): { readonly base: string; readonly thinking?: ThinkingLevel } {
	const colon = raw.lastIndexOf(":");
	if (colon > 0) {
		const suffix = raw.slice(colon + 1).trim();
		if (isThinkingLevel(suffix)) {
			return { base: raw.slice(0, colon), thinking: suffix };
		}
	}
	return { base: raw };
}

/**
 * Resolves a caller-supplied `ModelInput` (either a `ModelChoice`-like object or a compact string
 * `"<provider>/<model>[:<thinking>]"` / `"<model>[:<thinking>]"`) against offered `ProviderRows`.
 */
export function resolveModelInput(input: ModelInput, rows: readonly ProviderRows[]): ModelResolution {
	type Match = {
		readonly row: ProviderRows;
		readonly model: ProviderRows["models"][number];
		readonly thinking?: ThinkingLevel;
	};

	const matches: Match[] = [];
	if (input.kind === "object") {
		for (const row of rows) {
			if (!providerMatches(row, input.provider)) continue;
			for (const info of row.models) {
				if (info.model === input.model) {
					matches.push({ row, model: info, thinking: input.thinking });
				}
			}
		}
	} else {
		const { base, thinking } = splitOptionalThinking(input.raw);
		const slash = base.indexOf("/");
		if (slash > 0) {
			const providerPart = base.slice(0, slash);
			const modelPart = base.slice(slash + 1);
			for (const row of rows) {
				if (!providerMatches(row, providerPart)) continue;
				for (const info of row.models) {
					if (info.model === modelPart) {
						matches.push({ row, model: info, thinking });
					}
				}
			}
		}
		// Also allow matching the whole base directly as a model id (e.g. bare id or OpenRouter `vendor/model`).
		if (matches.length === 0) {
			for (const row of rows) {
				for (const info of row.models) {
					if (info.model === base) {
						matches.push({ row, model: info, thinking });
					}
				}
			}
		}
	}

	if (matches.length === 0) {
		const label = input.kind === "string" ? input.raw : `${input.provider}/${input.model}`;
		return { kind: "not_found", error: `model not offered at this place: ${label}` };
	}
	if (matches.length > 1) {
		return {
			kind: "ambiguous",
			candidates: matches.map(({ row, model }) => ({
				provider: row.provider,
				providerName: row.providerName,
				name: row.name,
				model: model.model,
			})),
		};
	}

	const only = matches[0]!;
	const thinking: ThinkingLevel = only.thinking ?? (only.model.reasoning ? "medium" : "off");
	return {
		kind: "found",
		choice: {
			provider: only.row.provider,
			model: only.model.model,
			thinking,
		},
	};
}

const LEAD_PLACES_SUBDIR = [".local", "share", "pi-roam-lead-places"] as const;

/**
 * Computes a safe per-place directory under `<home>/.local/share/pi-roam-lead-places/<slug>`.
 * Prevents path traversal and appends a short hash when sanitization alters non-whitespace characters.
 */
export function defaultPlaceFolder(home: string, name: string): string {
	const base = path.resolve(home, ...LEAD_PLACES_SUBDIR);
	const trimmed = name.trim();
	const rawSlug = trimmed
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^[-.]+|[-.]+$/g, "")
		.slice(0, 80);
	const simpleNormalized = trimmed.toLowerCase().replace(/\s+/g, "-");
	let dirName = rawSlug.length > 0 && rawSlug !== "." && rawSlug !== ".." ? rawSlug : "place";
	if (dirName !== simpleNormalized) {
		const suffix = createHash("sha256").update(trimmed).digest("hex").slice(0, 8);
		dirName = `${dirName}-${suffix}`;
	}
	const resolved = path.resolve(base, dirName);
	const rel = path.relative(base, resolved);
	if (rel.length === 0 || rel.startsWith("..") || path.isAbsolute(rel)) {
		const fallback = `place-${createHash("sha256").update(trimmed).digest("hex").slice(0, 12)}`;
		return path.resolve(base, fallback);
	}
	return resolved;
}

const WINDOWS_FULL_PATH = /^[A-Za-z]:[\\/]|^\\\\[^\\/]+[\\/][^\\/]+(?:[\\/]|$)/;

function isAbsoluteTypedPath(target: string): boolean {
	return target.startsWith("/") || WINDOWS_FULL_PATH.test(target);
}

/**
 * Resolves the folder for `POST /ctl/place`: uses `defaultPlaceFolder(home, name)` when omitted,
 * expands leading `~/` against `home`, and rejects relative paths or NUL bytes.
 */
export function resolvePlaceFolder(
	home: string,
	name: string,
	requested: string | undefined,
): ValidationResult<{ readonly folder: string; readonly autoCreate: boolean }> {
	if (requested === undefined) {
		return { ok: true, value: { folder: defaultPlaceFolder(home, name), autoCreate: true } };
	}
	if (requested.includes("\0")) {
		return { ok: false, error: "folder contains invalid characters" };
	}
	let expanded = requested;
	if (expanded === "~") {
		expanded = home;
	} else if (expanded.startsWith("~/")) {
		expanded = path.join(home, expanded.slice(2));
	}
	if (!isAbsoluteTypedPath(expanded)) {
		return { ok: false, error: "folder must be an absolute path" };
	}
	return { ok: true, value: { folder: expanded, autoCreate: false } };
}
