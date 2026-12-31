// Loopback-only local session-control HTTP routes under `/x/box.settle-notify/ctl/` (v0.3.0).
// `POST ctl/archive` archives or restores a session. It never removes.
// Acts through `ServerRuntime.host.root`: server principal for Things/People/Gives/SelectionList/
// SessionModels/SessionControl/makeWorkspace/makeThing, and owner principal for RolePlaces/ThingsList/
// LeadWatchKind edits.

import { mkdir } from "node:fs/promises";
import {
	ArchivedList,
	type Context,
	type Ctx,
	contribute,
	type FacetHost,
	type Host,
	isChordError,
	type JsonValue,
	type PersonId,
	type PiRoamPrincipal,
	RolePlaces,
	SelectionList,
	type SelectionRow,
	type SessionId,
	sessionOf,
	ThingsList,
	type TypedPath,
	until,
	uuidv7,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { InputAuthor, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	Gives,
	Http,
	HttpFailure,
	type HttpRequest,
	type HttpResponse,
	makeThing,
	makeWorkspace,
	NEW_AGENTS,
	People,
	ServerRuntime,
	serveSelections,
	Things,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { LeadWatchKind, normalizeWatchStatuses, WATCH_STATUSES, type WatchStatus } from "./contract.ts";
import { checkLoopbackRequest, jsonError, jsonResponse } from "./ctl-gate.ts";
import {
	type NamedPlace,
	type NamedSession,
	resolveModelInput,
	resolvePlaceFolder,
	resolvePlaceTarget,
	resolveSessionTarget,
	validateAnswerQuery,
	validateArchiveBody,
	validatePlaceBody,
	validateSendBody,
	validateSessionBody,
	validateSessionsQuery,
	validateStopBody,
	type WatchSpec,
} from "./ctl-validation.ts";
import { settleNotifyPlugin } from "./plugin.ts";

const MAX_JSON_BODY_BYTES = 1024 * 1024;
const LEAD_AUTHOR: InputAuthor = { kind: "plugin", plugin: settleNotifyPlugin.name, name: "Lead" };

/** Direct child sessions under a workspace, listed as the server without waking workers. */
const SessionsHere = settleNotifyPlugin.selection("sessions-here", {
	kinds: [SessionWorkspace],
	depth: "here",
	sort: [],
});

interface OwnerIdentity {
	readonly person: PersonId;
	readonly name: string;
	readonly principal: PiRoamPrincipal;
}

interface WatchResponse {
	readonly id: string;
	readonly label: string;
	readonly statuses: WatchStatus[];
	readonly created: boolean;
}

async function readOwner(root: Ctx<PiRoamPrincipal>): Promise<OwnerIdentity> {
	const people = await root.get(People, {});
	const owner = await people.owner({}, root);
	return {
		person: owner.person,
		name: owner.name,
		principal: { kind: "person", person: owner.person, name: owner.name },
	};
}

async function readWholeList<R>(
	member: Watchable<{ readonly rows: readonly R[] }>,
	ctx: Context,
): Promise<readonly R[]> {
	const watch = await member.watch(ctx);
	try {
		return [...watch.value.rows];
	} finally {
		await watch.stop();
	}
}

async function listContainerPlaces(
	host: Host<PiRoamPrincipal>,
	owner: OwnerIdentity,
	piId: WorkspaceId,
	ctx: Context,
): Promise<NamedPlace[]> {
	const rows = await host.root(
		async (ownerRoot) => {
			const places = await ownerRoot.get(RolePlaces, {
				under: piId,
				kind: "",
				containers: true,
				makes: "",
				activity: false,
			});
			return readWholeList(places.list, ownerRoot);
		},
		ctx,
		{ principal: owner.principal },
	);

	return rows
		.map((row): NamedPlace => {
			const parentStep = row.path.length >= 2 ? row.path[row.path.length - 2] : undefined;
			return {
				id: row.workspace,
				name: row.name,
				kind: row.kind,
				path: row.path.map((step) => step.name),
				parentId: parentStep?.workspace ?? null,
			};
		})
		.sort((a, b) => a.path.join("/").localeCompare(b.path.join("/")) || a.id.localeCompare(b.id));
}

async function listAllSessions(
	host: Host<PiRoamPrincipal>,
	owner: OwnerIdentity,
	piId: WorkspaceId,
	ctx: Context,
): Promise<NamedSession[]> {
	const rows = await host.root(
		async (ownerRoot) => {
			const sessions = await ownerRoot.get(RolePlaces, {
				under: piId,
				kind: SessionWorkspace.name,
				containers: false,
				makes: "",
				activity: false,
			});
			return readWholeList(sessions.list, ownerRoot);
		},
		ctx,
		{ principal: owner.principal },
	);

	return rows
		.map(
			(row): NamedSession => ({
				id: sessionOf(row.workspace),
				title: row.name,
				path: row.path.map((step) => step.name),
			}),
		)
		.sort((a, b) => a.path.join("/").localeCompare(b.path.join("/")) || a.id.localeCompare(b.id));
}

async function isPlaceWatched(workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const gives = await root.get(Gives, { workspace, callerKey: NEW_AGENTS });
	const answers = gives.answers.value;
	return Object.values(answers).some((answer) => answer.kind === LeadWatchKind.name && answer.ticks.includes("read"));
}

async function resolveSessionId(
	raw: string,
	host: Host<PiRoamPrincipal>,
	owner: OwnerIdentity,
	piId: WorkspaceId,
	root: Ctx<PiRoamPrincipal>,
): Promise<
	{ readonly kind: "found"; readonly id: SessionId } | { readonly kind: "error"; readonly response: HttpResponse }
> {
	const trimmed = raw.trim();
	// Fast O(1) check if the caller passed a live session workspace id directly.
	const things = await root.get(Things, {});
	const candidateId = trimmed as WorkspaceId;
	const kindRef = await root.get(WorkspaceKindOf, { workspace: candidateId });
	if (kindRef.kind.value === SessionWorkspace.name) {
		const archived = await things.archivedOf({ workspaces: [candidateId] }, root);
		if (archived.length > 0 && archived[0]?.archived === false) {
			return { kind: "found", id: sessionOf(candidateId) };
		}
	}

	const sessions = await listAllSessions(host, owner, piId, root);
	const resolved = resolveSessionTarget(trimmed, sessions);
	if (resolved.kind === "found") return { kind: "found", id: resolved.item.id };
	if (resolved.kind === "ambiguous") {
		return {
			kind: "error",
			response: jsonError(409, `ambiguous session: ${trimmed}`, {
				candidates: resolved.candidates.map((c) => ({
					id: c.id,
					title: c.title,
					path: [...c.path],
				})),
			}),
		};
	}
	return { kind: "error", response: jsonError(404, `session not found: ${trimmed}`) };
}

function isSessionFactsRunning(attention: "failed" | "needs-you" | "none" | "working", summary: unknown): boolean {
	if (attention === "working") return true;
	if (summary !== null && typeof summary === "object") {
		const rec = summary as Partial<SessionSummary>;
		if (typeof rec.busy === "number" && rec.busy > 0) return true;
		if (rec.run === "busy") return true;
	}
	return false;
}

async function listDirectSessions(placeId: WorkspaceId, root: Ctx<PiRoamPrincipal>): Promise<readonly SelectionRow[]> {
	const screen = `${settleNotifyPlugin.id("ctl")}:${uuidv7()}`;
	const selection = await root.get(SelectionList, {
		screen,
		selection: SessionsHere.name,
		workspace: placeId,
	});
	const watch = await selection.list.watch(root);
	watch.start(async () => {});
	try {
		let current = selection.list.value;
		while (current.moreAfter && root.abortSignal?.aborted !== true) {
			const previous = current;
			await selection.more(root);
			current = await until(selection.list, (next) => next !== previous, root);
		}
		return [...current.rows];
	} finally {
		await watch.stop();
	}
}

async function ensureWatchOnPlace(
	host: Host<PiRoamPrincipal>,
	owner: OwnerIdentity,
	placeId: WorkspaceId,
	spec: WatchSpec,
	root: Ctx<PiRoamPrincipal>,
): Promise<WatchResponse> {
	const existingHere = await host.root(
		async (ownerRoot) => {
			const list = await ownerRoot.get(ThingsList, {
				workspace: placeId,
				kind: LeadWatchKind.name,
				from: "here",
			});
			const rows = await readWholeList(list.list, ownerRoot);
			return rows.find((row) => row.kind === LeadWatchKind.name && row.from === null);
		},
		root,
		{ principal: owner.principal },
	);

	if (existingHere === undefined) {
		const things = await root.get(Things, {});
		const input = {
			...(spec.label === undefined ? {} : { label: spec.label }),
			...(spec.statuses === undefined ? {} : { statuses: normalizeWatchStatuses(spec.statuses) }),
		};
		const { thing } = await makeThing(
			things,
			LeadWatchKind,
			{
				workspace: placeId,
				name: "Lead watch",
				input,
				by: { kind: "person", person: owner.person },
			},
			root,
		);
		return {
			id: thing,
			label: spec.label ?? "",
			statuses: spec.statuses === undefined ? [...WATCH_STATUSES] : normalizeWatchStatuses(spec.statuses),
			created: true,
		};
	}

	return host.root(
		async (ownerRoot) => {
			const ref = await ownerRoot.get(LeadWatchKind.contract, {
				workspace: placeId,
				thing: existingHere.thing,
			});
			const edit = withTicks(ref, "edit");
			if (edit !== undefined) {
				if (spec.label !== undefined && edit.label.value !== spec.label) {
					await edit.setLabel({ label: spec.label }, ownerRoot);
				}
				if (spec.statuses !== undefined) {
					const desired = new Set(normalizeWatchStatuses(spec.statuses));
					const current = new Set(normalizeWatchStatuses(edit.statuses.value));
					for (const status of WATCH_STATUSES) {
						const want = desired.has(status);
						if (current.has(status) !== want) {
							await edit.setStatus({ status, on: want }, ownerRoot);
						}
					}
				}
			}
			const read = withTicks(ref, "read");
			return {
				id: existingHere.thing,
				label: read?.label.value ?? spec.label ?? "",
				statuses:
					read !== undefined
						? normalizeWatchStatuses(read.statuses.value)
						: spec.statuses === undefined
							? [...WATCH_STATUSES]
							: normalizeWatchStatuses(spec.statuses),
				created: false,
			};
		},
		root,
		{ principal: owner.principal },
	);
}

async function readJsonBody(
	request: HttpRequest,
): Promise<{ readonly ok: true; readonly value: JsonValue } | { readonly ok: false; readonly response: HttpResponse }> {
	try {
		return { ok: true, value: await request.json(MAX_JSON_BODY_BYTES) };
	} catch (error) {
		if (error instanceof HttpFailure) {
			return { ok: false, response: jsonError(error.status, error.message || "invalid JSON body") };
		}
		return { ok: false, response: jsonError(400, "invalid JSON body") };
	}
}

function mapRoamError(error: unknown): HttpResponse {
	if (error instanceof HttpFailure) {
		return jsonError(error.status, error.message || "bad request");
	}
	if (isChordError(error)) {
		if (error.code === "invalid") return jsonError(400, error.message);
		if (error.code === "forbidden") return jsonError(403, error.message);
		if (error.code === "gone") return jsonError(404, error.message);
	}
	if (error instanceof Error) {
		const message = error.message;
		if (message.includes("not_found") || message.includes("not_directory") || message.includes("no full path")) {
			return jsonError(400, message);
		}
	}
	return jsonError(500, "internal server error");
}

interface ArchivedWorkspaceRow {
	readonly workspace: WorkspaceId;
	readonly kind: string;
	readonly name: string;
	readonly parent: WorkspaceId;
}

/** Archived workspaces below Pi whose parent is still live (what a restore brings back). */
async function listArchivedWorkspaces(
	host: Host<PiRoamPrincipal>,
	owner: OwnerIdentity,
	piId: WorkspaceId,
	ctx: Context,
): Promise<readonly ArchivedWorkspaceRow[]> {
	return host.root(
		async (ownerRoot) => {
			const screen = `${settleNotifyPlugin.id("ctl")}:${uuidv7()}`;
			const archived = await ownerRoot.get(ArchivedList, { workspace: piId, screen });
			const watch = await archived.list.watch(ownerRoot);
			watch.start(async () => {});
			try {
				let current = archived.list.value;
				while (current.moreAfter && ownerRoot.abortSignal?.aborted !== true) {
					const previous = current;
					await archived.more(ownerRoot);
					current = await until(archived.list, (next) => next !== previous, ownerRoot);
				}
				return current.rows.map((row) => ({
					workspace: row.workspace,
					kind: row.kind,
					name: row.name,
					parent: row.parent,
				}));
			} finally {
				await watch.stop();
			}
		},
		ctx,
		{ principal: owner.principal },
	);
}

function notSession(raw: string): HttpResponse {
	return jsonError(400, `not a session: ${raw}`);
}

function sessionNotFound(raw: string): HttpResponse {
	return jsonError(404, `session not found: ${raw}`);
}

function ambiguousSessions(
	raw: string,
	candidates: readonly { id: string; title: string; path: readonly string[] }[],
): HttpResponse {
	return jsonError(409, `ambiguous session: ${raw}`, {
		candidates: candidates.map((c) => ({
			id: c.id,
			title: c.title,
			path: [...c.path],
		})),
	});
}

/**
 * Live session `sessionId` and the parent `archiveWorkspace` is asked on.
 * Listed as the server (`SessionsHere`), which sees sessions the owner is not a party on.
 * A direct child of Pi is found under Pi, not only under a project.
 */
async function findLiveSession(
	host: Host<PiRoamPrincipal>,
	owner: OwnerIdentity,
	piId: WorkspaceId,
	sessionId: WorkspaceId,
	root: Ctx<PiRoamPrincipal>,
): Promise<{ readonly id: SessionId; readonly parent: WorkspaceId } | undefined> {
	const places = await listContainerPlaces(host, owner, piId, root);
	for (const place of places) {
		const rows = await listDirectSessions(place.id, root);
		const row = rows.find((item) => item.row === sessionId);
		if (row !== undefined) return { id: sessionOf(row.row as WorkspaceId), parent: row.parent };
	}
	return undefined;
}

/**
 * Resolves `raw` to a session and the parent an archive or restore is asked through.
 * A workspace that exists and is not a session is refused. Missing targets are 404.
 */
async function resolveArchiveTarget(
	raw: string,
	host: Host<PiRoamPrincipal>,
	owner: OwnerIdentity,
	piId: WorkspaceId,
	root: Ctx<PiRoamPrincipal>,
): Promise<
	| { readonly kind: "found"; readonly id: SessionId; readonly parent: WorkspaceId }
	| { readonly kind: "try-parents"; readonly id: SessionId }
	| { readonly kind: "error"; readonly response: HttpResponse }
> {
	const trimmed = raw.trim();
	const kindRef = await root.get(WorkspaceKindOf, { workspace: trimmed as WorkspaceId });
	const liveKind = kindRef.kind.value;
	if (liveKind !== null && liveKind !== SessionWorkspace.name) {
		return { kind: "error", response: notSession(trimmed) };
	}
	if (liveKind === SessionWorkspace.name) {
		const found = await findLiveSession(host, owner, piId, trimmed as WorkspaceId, root);
		if (found !== undefined) return { kind: "found", id: found.id, parent: found.parent };
		// Listed nowhere live: archived between the kind read and the list, or omitted from it.
		return { kind: "try-parents", id: sessionOf(trimmed as WorkspaceId) };
	}

	const sessions = await listAllSessions(host, owner, piId, root);
	const resolved = resolveSessionTarget(trimmed, sessions);
	if (resolved.kind === "ambiguous") {
		return {
			kind: "error",
			response: ambiguousSessions(
				trimmed,
				resolved.candidates.map((c) => ({ id: c.id, title: c.title, path: c.path })),
			),
		};
	}
	if (resolved.kind === "found") {
		const found = await findLiveSession(host, owner, piId, resolved.item.id, root);
		if (found === undefined) return { kind: "error", response: sessionNotFound(trimmed) };
		return { kind: "found", id: found.id, parent: found.parent };
	}

	const archivedRows = await listArchivedWorkspaces(host, owner, piId, root);
	const archivedById = archivedRows.find((row) => row.workspace === trimmed);
	if (archivedById !== undefined) {
		if (archivedById.kind !== SessionWorkspace.name) return { kind: "error", response: notSession(trimmed) };
		return { kind: "found", id: sessionOf(archivedById.workspace), parent: archivedById.parent };
	}
	if (!trimmed.includes("/")) {
		const archivedSessions = archivedRows.filter((row) => row.kind === SessionWorkspace.name);
		for (const ignoreCase of [false, true]) {
			const matched = archivedSessions.filter((row) =>
				ignoreCase ? row.name.toLowerCase() === trimmed.toLowerCase() : row.name === trimmed,
			);
			if (matched.length === 1) {
				const row = matched[0]!;
				return { kind: "found", id: sessionOf(row.workspace), parent: row.parent };
			}
			if (matched.length > 1) {
				return {
					kind: "error",
					response: ambiguousSessions(
						trimmed,
						matched.map((row) => ({ id: row.workspace, title: row.name, path: [row.name] })),
					),
				};
			}
		}
	}

	const things = await root.get(Things, {});
	const archivedFlag = await things.archivedOf({ workspaces: [trimmed as WorkspaceId] }, root);
	if (archivedFlag[0]?.archived === true) {
		// Archived, but the owner's archive list does not show it (a session directly under Pi can).
		// The handler asks each live container until the parent accepts it.
		return { kind: "try-parents", id: sessionOf(trimmed as WorkspaceId) };
	}

	const places = await listContainerPlaces(host, owner, piId, root);
	const place = resolvePlaceTarget(trimmed, places, piId);
	if (place.kind === "found") return { kind: "error", response: notSession(trimmed) };
	return { kind: "error", response: sessionNotFound(trimmed) };
}

/** Asks `archiveWorkspace` on each container until one is the session's parent. */
async function archiveThroughContainers(
	host: Host<PiRoamPrincipal>,
	owner: OwnerIdentity,
	piId: WorkspaceId,
	workspace: WorkspaceId,
	archived: boolean,
	ctx: Context,
): Promise<{ readonly parent: WorkspaceId; readonly archived: boolean }> {
	const places = await listContainerPlaces(host, owner, piId, ctx);
	const ordered = [...places].sort((a, b) => Number(a.parentId !== null) - Number(b.parentId !== null));
	let missed = false;
	for (const place of ordered) {
		try {
			const result = await setSessionArchived(host, owner, place.id, workspace, archived, ctx);
			return { parent: place.id, archived: result.archived };
		} catch (error) {
			if (
				isChordError(error) &&
				(error.message.includes("is not a workspace below") || error.message.includes("nearest live workspace"))
			) {
				missed = true;
				continue;
			}
			throw error;
		}
	}
	if (missed) throw new Error("session is not below a place the owner can archive");
	throw new Error("no place to archive through");
}

/**
 * Archives or restores `workspace` through `parent`. Never removes.
 * `ThingsStore` cannot be required from a plugin: the plugin's copy is a different object, and
 * `root.get` refuses it (`not a declared contract`). `archiveWorkspace` on the owner's hold of the
 * parent is the public write of `setArchived({ parent, workspace, archived })`.
 */
async function setSessionArchived(
	host: Host<PiRoamPrincipal>,
	owner: OwnerIdentity,
	parent: WorkspaceId,
	workspace: WorkspaceId,
	archived: boolean,
	ctx: Context,
): Promise<{ readonly archived: boolean }> {
	return host.root(
		async (ownerRoot) => {
			const parentPlace = await ownerRoot.get(Workspace, { workspace: parent });
			const move = withTicks(parentPlace, "move");
			if (move === undefined) {
				throw new Error("owner lacks move tick on parent workspace");
			}
			return move.archiveWorkspace({ workspace, archived }, ownerRoot);
		},
		ctx,
		{ principal: owner.principal },
	);
}

function placeErrorResponse(
	resolved: Exclude<ReturnType<typeof resolvePlaceTarget>, { readonly kind: "found" }>,
	label: string,
	raw: string,
): HttpResponse {
	if (resolved.kind === "ambiguous") {
		return jsonError(409, `ambiguous ${label}: ${raw}`, {
			candidates: resolved.candidates.map((c) => ({
				id: c.id,
				name: c.name,
				path: [...c.path],
			})),
		});
	}
	return jsonError(404, `${label} not found: ${raw}`);
}

/**
 * Registers the `SessionsHere` selection and all `/x/box.settle-notify/ctl/*` loopback routes on `host`.
 */
export function registerCtlRoutes(host: FacetHost<PiRoamPrincipal>): void {
	serveSelections(host, [SessionsHere]);

	contribute(host, settleNotifyPlugin.id("ctl-routes"), (self) => {
		const runtimeRef = self.registry(ServerRuntime);

		const guarded = (fn: (request: HttpRequest, ctx: Ctx, runtime: ServerRuntime) => Promise<HttpResponse>) => ({
			public: true as const,
			handler: async (request: HttpRequest, ctx: Ctx): Promise<HttpResponse> => {
				const gate = checkLoopbackRequest(request);
				if (!gate.ok) return jsonError(403, gate.reason);
				try {
					return await fn(request, ctx, runtimeRef.value);
				} catch (error) {
					return mapRoamError(error);
				}
			},
		});

		const handleGetPlaces = guarded(async (_request, ctx, runtime) => {
			return runtime.host.root(async (root) => {
				const things = await root.get(Things, {});
				const piId = await things.pi({}, root);
				const owner = await readOwner(root);
				const places = await listContainerPlaces(runtime.host, owner, piId, root);
				const entries = await Promise.all(
					places.map(async (place) => ({
						id: place.id,
						name: place.name,
						path: [...place.path],
						kind: place.kind,
						watched: await isPlaceWatched(place.id, root),
					})),
				);
				return jsonResponse({ places: entries });
			}, ctx);
		});

		const handlePostPlace = guarded(async (request, ctx, runtime) => {
			const body = await readJsonBody(request);
			if (!body.ok) return body.response;
			const parsed = validatePlaceBody(body.value);
			if (!parsed.ok) return jsonError(400, parsed.error);
			const input = parsed.value;

			return runtime.host.root(async (root) => {
				const things = await root.get(Things, {});
				const piId = await things.pi({}, root);
				const owner = await readOwner(root);
				const places = await listContainerPlaces(runtime.host, owner, piId, root);

				let parentPlace: NamedPlace;
				if (input.parent === undefined) {
					const foundPi = places.find((p) => p.id === piId);
					if (foundPi === undefined) return jsonError(404, "root workspace not found");
					parentPlace = foundPi;
				} else {
					const resolved = resolvePlaceTarget(input.parent, places, piId);
					if (resolved.kind !== "found") return placeErrorResponse(resolved, "parent place", input.parent);
					parentPlace = resolved.item;
				}

				const matchingChildren = places.filter((p) => p.parentId === parentPlace.id && p.name === input.name);
				if (matchingChildren.length > 1) {
					return jsonError(409, `ambiguous place: ${input.name}`, {
						candidates: matchingChildren.map((c) => ({
							id: c.id,
							name: c.name,
							path: [...c.path],
						})),
					});
				}

				let placeId: WorkspaceId;
				let placePath: string[];
				let created: boolean;

				if (matchingChildren.length === 1) {
					const existing = matchingChildren[0]!;
					placeId = existing.id;
					placePath = [...existing.path];
					created = false;
				} else {
					const folderCheck = resolvePlaceFolder(runtime.home, input.name, input.folder);
					if (!folderCheck.ok) return jsonError(400, folderCheck.error);
					if (folderCheck.value.autoCreate) {
						await mkdir(folderCheck.value.folder, { recursive: true });
					}
					const made = await makeWorkspace(
						things,
						Project,
						{
							workspace: parentPlace.id,
							name: input.name,
							input: { folder: folderCheck.value.folder as TypedPath },
							by: { kind: "person", person: owner.person },
						},
						root,
					);
					placeId = made.workspace;
					placePath = [...parentPlace.path, input.name];
					created = true;
				}

				let watch: WatchResponse | null = null;
				if (input.watch === true) {
					watch = await ensureWatchOnPlace(runtime.host, owner, placeId, {}, root);
				} else if (typeof input.watch === "object") {
					watch = await ensureWatchOnPlace(runtime.host, owner, placeId, input.watch, root);
				}

				return jsonResponse(
					{
						id: placeId,
						name: input.name,
						path: placePath,
						created,
						watch:
							watch === null
								? null
								: {
										id: watch.id,
										label: watch.label,
										statuses: watch.statuses,
										created: watch.created,
									},
					},
					created ? 201 : 200,
				);
			}, ctx);
		});

		const handlePostSession = guarded(async (request, ctx, runtime) => {
			const body = await readJsonBody(request);
			if (!body.ok) return body.response;
			const parsed = validateSessionBody(body.value);
			if (!parsed.ok) return jsonError(400, parsed.error);
			const input = parsed.value;

			return runtime.host.root(async (root) => {
				const things = await root.get(Things, {});
				const piId = await things.pi({}, root);
				const owner = await readOwner(root);
				const places = await listContainerPlaces(runtime.host, owner, piId, root);

				const resolvedPlace = resolvePlaceTarget(input.place, places, piId);
				if (resolvedPlace.kind !== "found") {
					return placeErrorResponse(resolvedPlace, "place", input.place);
				}
				const placeId = resolvedPlace.item.id;

				let modelChoice: ModelChoice | undefined;
				if (input.model !== undefined) {
					const models = await root.get(SessionModels, { workspace: placeId, agents: "new" });
					await until(models.complete, (done) => done, root);
					const workerModels = withTicks(models, "worker");
					if (workerModels === undefined) {
						return jsonError(500, "server lacks worker tick on SessionModels");
					}
					const rows = await workerModels.list({}, root);
					const resolvedModel = resolveModelInput(input.model, rows);
					if (resolvedModel.kind === "not_found") {
						return jsonError(404, resolvedModel.error);
					}
					if (resolvedModel.kind === "ambiguous") {
						return jsonError(409, "ambiguous model", {
							candidates: resolvedModel.candidates.map((c) => ({
								provider: c.provider,
								providerName: c.providerName,
								name: c.name,
								model: c.model,
							})),
						});
					}
					modelChoice = resolvedModel.choice;
				}

				const { workspace: sessionWorkspaceId } = await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: placeId,
						name: input.name,
						input: modelChoice === undefined ? {} : { model: modelChoice },
						by: { kind: "person", person: owner.person },
					},
					root,
				);

				const sessionId = sessionOf(sessionWorkspaceId);
				let started = false;
				if (input.prompt !== undefined) {
					const control = await root.get(SessionControl, { session: sessionId });
					await control.send(
						{
							text: input.prompt,
							author: LEAD_AUTHOR,
							requestId: uuidv7(),
						},
						root,
					);
					started = true;
				}

				return jsonResponse(
					{
						id: sessionId,
						name: input.name,
						place: placeId,
						started,
					},
					201,
				);
			}, ctx);
		});

		const handlePostSend = guarded(async (request, ctx, runtime) => {
			const body = await readJsonBody(request);
			if (!body.ok) return body.response;
			const parsed = validateSendBody(body.value);
			if (!parsed.ok) return jsonError(400, parsed.error);
			const input = parsed.value;

			return runtime.host.root(async (root) => {
				const things = await root.get(Things, {});
				const piId = await things.pi({}, root);
				const owner = await readOwner(root);
				const resolved = await resolveSessionId(input.session, runtime.host, owner, piId, root);
				if (resolved.kind === "error") return resolved.response;

				const control = await root.get(SessionControl, { session: resolved.id });
				await control.send(
					{
						text: input.text,
						author: LEAD_AUTHOR,
						requestId: input.requestId ?? uuidv7(),
						...(input.whenBusy === undefined ? {} : { whenBusy: input.whenBusy }),
					},
					root,
				);
				return jsonResponse({ sent: true });
			}, ctx);
		});

		const handleGetAnswer = guarded(async (request, ctx, runtime) => {
			const parsed = validateAnswerQuery(request.query);
			if (!parsed.ok) return jsonError(400, parsed.error);
			const input = parsed.value;

			return runtime.host.root(async (root) => {
				const things = await root.get(Things, {});
				const piId = await things.pi({}, root);
				const owner = await readOwner(root);
				const resolved = await resolveSessionId(input.session, runtime.host, owner, piId, root);
				if (resolved.kind === "error") return resolved.response;

				const control = await root.get(SessionControl, { session: resolved.id });
				const answered = await control.answer({ entries: input.entries }, root);
				const answers = answered.answers.slice(-input.limit).map((item) => item.text);
				return jsonResponse({
					session: resolved.id,
					state: answered.state,
					answers,
				});
			}, ctx);
		});

		const handlePostStop = guarded(async (request, ctx, runtime) => {
			const body = await readJsonBody(request);
			if (!body.ok) return body.response;
			const parsed = validateStopBody(body.value);
			if (!parsed.ok) return jsonError(400, parsed.error);
			const input = parsed.value;

			return runtime.host.root(async (root) => {
				const things = await root.get(Things, {});
				const piId = await things.pi({}, root);
				const owner = await readOwner(root);
				const resolved = await resolveSessionId(input.session, runtime.host, owner, piId, root);
				if (resolved.kind === "error") return resolved.response;

				// Avoid waking an idle worker: inspect World row facts first.
				// A brand-new session has `summary: null, attention: "none"` before any run, which is also idle.
				const [facts] = await things.factsOf({ rows: [resolved.id] }, root);
				if (facts !== undefined && !isSessionFactsRunning(facts.attention, facts.summary)) {
					return jsonResponse({ stopped: false });
				}

				const control = await root.get(SessionControl, { session: resolved.id });
				const result = await control.stop({}, root);
				return jsonResponse({ stopped: result.stopped });
			}, ctx);
		});

		const handlePostArchive = guarded(async (request, ctx, runtime) => {
			const body = await readJsonBody(request);
			if (!body.ok) return body.response;
			const parsed = validateArchiveBody(body.value);
			if (!parsed.ok) return jsonError(400, parsed.error);
			const input = parsed.value;

			return runtime.host.root(async (root) => {
				const things = await root.get(Things, {});
				const piId = await things.pi({}, root);
				const owner = await readOwner(root);
				const resolved = await resolveArchiveTarget(input.session, runtime.host, owner, piId, root);
				if (resolved.kind === "error") return resolved.response;

				const archived = !input.restore;
				const result =
					resolved.kind === "try-parents"
						? await archiveThroughContainers(runtime.host, owner, piId, resolved.id, archived, root)
						: {
								parent: resolved.parent,
								archived: (
									await setSessionArchived(runtime.host, owner, resolved.parent, resolved.id, archived, root)
								).archived,
							};
				return jsonResponse({
					session: resolved.id,
					parent: result.parent,
					archived: result.archived,
				});
			}, ctx);
		});

		const handleGetSessions = guarded(async (request, ctx, runtime) => {
			const parsed = validateSessionsQuery(request.query);
			if (!parsed.ok) return jsonError(400, parsed.error);
			const input = parsed.value;

			return runtime.host.root(async (root) => {
				const things = await root.get(Things, {});
				const piId = await things.pi({}, root);
				const owner = await readOwner(root);
				const places = await listContainerPlaces(runtime.host, owner, piId, root);

				const resolvedPlace = resolvePlaceTarget(input.place, places, piId);
				if (resolvedPlace.kind !== "found") {
					return placeErrorResponse(resolvedPlace, "place", input.place);
				}

				const rows = await listDirectSessions(resolvedPlace.item.id, root);
				const sessions = rows.map((row) => ({
					id: row.row,
					title: row.name,
					state: isSessionFactsRunning(row.attention, row.summary) ? "running" : "idle",
				}));
				return jsonResponse({ sessions });
			}, ctx);
		});

		self.contribute(Http, {
			routes: {
				[`GET ${settleNotifyPlugin.route("ctl/places")}`]: handleGetPlaces,
				[`POST ${settleNotifyPlugin.route("ctl/place")}`]: handlePostPlace,
				[`POST ${settleNotifyPlugin.route("ctl/session")}`]: handlePostSession,
				[`POST ${settleNotifyPlugin.route("ctl/send")}`]: handlePostSend,
				[`GET ${settleNotifyPlugin.route("ctl/answer")}`]: handleGetAnswer,
				[`POST ${settleNotifyPlugin.route("ctl/stop")}`]: handlePostStop,
				[`POST ${settleNotifyPlugin.route("ctl/archive")}`]: handlePostArchive,
				[`GET ${settleNotifyPlugin.route("ctl/sessions")}`]: handleGetSessions,
			},
		});
	});
}
