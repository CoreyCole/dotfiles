import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import {
	allow,
	BACKGROUND_CONTEXT,
	constant,
	contribute,
	createHost,
	defineFacet,
	epochNow,
	type Host,
	type KindName,
	memoryLinkPair,
	type PiRoamPrincipal,
	Session,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import {
	People,
	ServerRuntime,
	setRowFacts,
	Things,
	type WorkerRunner,
	WorkerRunners,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { checkLoopbackRequest, isLoopbackAddress } from "../ctl-gate.ts";
import {
	defaultPlaceFolder,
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
} from "../ctl-validation.ts";
import { settleNotifyPlugin } from "../plugin.ts";

const execFileAsync = promisify(execFile);
const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");
const ROAMCTL_PATH = path.join(PLUGIN_ROOT, "bin", "roamctl");

/** Sends a plain HTTP/1.1 request to `127.0.0.1:<port>` without undici's automatic `Sec-Fetch-Mode: cors`. */
async function rawHttp(
	port: number,
	reqPath: string,
	options?: {
		readonly method?: string;
		readonly headers?: Record<string, string>;
		readonly body?: string;
	},
): Promise<{ readonly status: number; readonly text: string; json<T>(): T }> {
	const headers: Record<string, string> = { ...(options?.headers ?? {}) };
	if (options?.body !== undefined && headers["content-length"] === undefined) {
		headers["content-length"] = String(Buffer.byteLength(options.body));
	}
	return new Promise((resolve, reject) => {
		const req = http.request(
			{
				hostname: "127.0.0.1",
				port,
				path: reqPath,
				method: options?.method ?? "GET",
				headers,
			},
			(res) => {
				const chunks: Buffer[] = [];
				res.on("data", (chunk: Buffer) => chunks.push(chunk));
				res.on("end", () => {
					const text = Buffer.concat(chunks).toString("utf8");
					resolve({
						status: res.statusCode ?? 0,
						text,
						json: <T>() => JSON.parse(text) as T,
					});
				});
			},
		);
		req.on("error", reject);
		if (options?.body !== undefined) req.write(options.body);
		req.end();
	});
}

function makeGateReq(overrides?: {
	provenance?:
		| { kind: "local" }
		| { kind: "remote"; host: string }
		| { kind: "relayed"; relay: string; origin: string };
	remoteAddress?: string | undefined;
	headers?: Record<string, string>;
}) {
	return {
		provenance: overrides?.provenance ?? ({ kind: "local" } as const),
		remoteAddress: overrides !== undefined && "remoteAddress" in overrides ? overrides.remoteAddress : "127.0.0.1",
		headers: new Headers(overrides?.headers ?? {}),
	};
}

describe("ctl loopback gate", () => {
	it("accepts valid loopback addresses and rejects non-loopback addresses", () => {
		assert.equal(isLoopbackAddress("127.0.0.1"), true);
		assert.equal(isLoopbackAddress("127.255.0.42"), true);
		assert.equal(isLoopbackAddress("::1"), true);
		assert.equal(isLoopbackAddress("0:0:0:0:0:0:0:1"), true);
		assert.equal(isLoopbackAddress("::ffff:127.0.0.1"), true);
		assert.equal(isLoopbackAddress("::FFFF:127.1.2.3"), true);

		assert.equal(isLoopbackAddress(undefined), false);
		assert.equal(isLoopbackAddress(""), false);
		assert.equal(isLoopbackAddress("10.0.0.1"), false);
		assert.equal(isLoopbackAddress("192.168.1.10"), false);
		assert.equal(isLoopbackAddress("100.64.0.1"), false);
		assert.equal(isLoopbackAddress("::ffff:10.0.0.1"), false);
		assert.equal(isLoopbackAddress("127.999.0.1"), false);
		assert.equal(isLoopbackAddress("localhost"), false);
	});

	it("allows local provenance with loopback remoteAddress and clean headers", () => {
		assert.deepEqual(checkLoopbackRequest(makeGateReq()), { ok: true });
		assert.deepEqual(
			checkLoopbackRequest(
				makeGateReq({
					remoteAddress: "::1",
					headers: { accept: "application/json", "user-agent": "curl/8.7.1" },
				}),
			),
			{ ok: true },
		);
		assert.deepEqual(checkLoopbackRequest(makeGateReq({ remoteAddress: "::ffff:127.0.0.1" })), { ok: true });
	});

	it("rejects remote and relayed provenance", () => {
		const remote = checkLoopbackRequest(makeGateReq({ provenance: { kind: "remote", host: "box.tailnet.ts.net" } }));
		assert.equal(remote.ok, false);

		const relayed = checkLoopbackRequest(
			makeGateReq({ provenance: { kind: "relayed", relay: "radius", origin: "https://radius.example" } }),
		);
		assert.equal(relayed.ok, false);
	});

	it("rejects non-loopback or missing remoteAddress", () => {
		assert.equal(checkLoopbackRequest(makeGateReq({ remoteAddress: "100.64.1.2" })).ok, false);
		assert.equal(checkLoopbackRequest(makeGateReq({ remoteAddress: undefined })).ok, false);
		assert.equal(checkLoopbackRequest(makeGateReq({ remoteAddress: "::ffff:192.168.1.2" })).ok, false);
	});

	it("rejects forwarded and x-forwarded-* headers", () => {
		for (const header of ["Forwarded", "X-Forwarded-For", "X-Forwarded-Proto", "X-Forwarded-Host"]) {
			const res = checkLoopbackRequest(makeGateReq({ headers: { [header]: "1.2.3.4" } }));
			assert.equal(res.ok, false, `expected ${header} to be rejected`);
		}
	});

	it("rejects tailscale-* headers", () => {
		for (const header of ["Tailscale-User-Login", "Tailscale-User-Name", "tailscale-cap"]) {
			const res = checkLoopbackRequest(makeGateReq({ headers: { [header]: "alice@example.com" } }));
			assert.equal(res.ok, false, `expected ${header} to be rejected`);
		}
	});

	it("rejects browser Origin and Sec-Fetch-* headers", () => {
		for (const [header, value] of [
			["Origin", "http://127.0.0.1:8799"],
			["Sec-Fetch-Site", "same-origin"],
			["Sec-Fetch-Mode", "cors"],
			["Sec-Fetch-Dest", "empty"],
		] as const) {
			const res = checkLoopbackRequest(makeGateReq({ headers: { [header]: value } }));
			assert.equal(res.ok, false, `expected ${header} to be rejected`);
		}
	});
});

describe("ctl input validation and resolution", () => {
	it("validates POST place bodies", () => {
		assert.deepEqual(validatePlaceBody({ name: "vamos" }), { ok: true, value: { name: "vamos" } });
		assert.deepEqual(
			validatePlaceBody({
				name: "  vamos v2  ",
				parent: "Engineering",
				folder: "/tmp/vamos",
				watch: { label: "  lead  ", statuses: ["error", "settled", "error"] },
			}),
			{
				ok: true,
				value: {
					name: "vamos v2",
					parent: "Engineering",
					folder: "/tmp/vamos",
					watch: { label: "lead", statuses: ["settled", "error"] },
				},
			},
		);
		assert.equal(validatePlaceBody(null).ok, false);
		assert.equal(validatePlaceBody({}).ok, false);
		assert.equal(validatePlaceBody({ name: "   " }).ok, false);
		assert.equal(validatePlaceBody({ name: "ok", watch: "yes" }).ok, false);
		assert.equal(validatePlaceBody({ name: "ok", watch: { statuses: ["idle"] } }).ok, false);
	});

	it("validates POST session bodies", () => {
		assert.deepEqual(validateSessionBody({ place: "vamos", name: "Task 1" }), {
			ok: true,
			value: { place: "vamos", name: "Task 1" },
		});
		assert.deepEqual(
			validateSessionBody({
				place: "vamos",
				name: "Task 1",
				model: "anthropic/claude-sonnet-4-5:high",
				prompt: "Hello",
			}),
			{
				ok: true,
				value: {
					place: "vamos",
					name: "Task 1",
					model: { kind: "string", raw: "anthropic/claude-sonnet-4-5:high" },
					prompt: "Hello",
				},
			},
		);
		assert.deepEqual(
			validateSessionBody({
				place: "vamos",
				name: "Task 1",
				model: { provider: "prov_1", model: "claude-sonnet-4-5", thinking: "low" },
			}),
			{
				ok: true,
				value: {
					place: "vamos",
					name: "Task 1",
					model: { kind: "object", provider: "prov_1", model: "claude-sonnet-4-5", thinking: "low" },
				},
			},
		);
		assert.equal(validateSessionBody({ place: "", name: "x" }).ok, false);
		assert.equal(
			validateSessionBody({ place: "p", name: "x", model: { provider: "p", model: "m", thinking: "bogus" } }).ok,
			false,
		);
		assert.equal(validateSessionBody({ place: "p", name: "x", prompt: "   " }).ok, false);
	});

	it("validates POST send, GET answer, POST stop, and GET sessions inputs", () => {
		assert.deepEqual(validateSendBody({ session: "s1", text: "go", whenBusy: "steer" }), {
			ok: true,
			value: { session: "s1", text: "go", whenBusy: "steer" },
		});
		assert.equal(validateSendBody({ session: "s1", text: "go", whenBusy: "now" }).ok, false);
		assert.equal(validateSendBody({ session: "s1", text: "   " }).ok, false);

		assert.deepEqual(validateAnswerQuery(new URLSearchParams("session=s1")), {
			ok: true,
			value: { session: "s1", entries: 25, limit: 1 },
		});
		assert.deepEqual(validateAnswerQuery(new URLSearchParams("session=s1&entries=50&limit=3")), {
			ok: true,
			value: { session: "s1", entries: 50, limit: 3 },
		});
		assert.equal(validateAnswerQuery(new URLSearchParams("")).ok, false);
		assert.equal(validateAnswerQuery(new URLSearchParams("session=s1&entries=0")).ok, false);
		assert.equal(validateAnswerQuery(new URLSearchParams("session=s1&entries=101")).ok, false);
		assert.equal(validateAnswerQuery(new URLSearchParams("session=s1&limit=abc")).ok, false);

		assert.deepEqual(validateStopBody({ session: "s1" }), { ok: true, value: { session: "s1" } });
		assert.equal(validateStopBody({}).ok, false);

		assert.deepEqual(validateArchiveBody({ session: "s1" }), {
			ok: true,
			value: { session: "s1", restore: false },
		});
		assert.deepEqual(validateArchiveBody({ session: "  s1  ", restore: true }), {
			ok: true,
			value: { session: "s1", restore: true },
		});
		assert.equal(validateArchiveBody({ session: "s1", restore: false }).ok, true);
		assert.equal(validateArchiveBody({}).ok, false);
		assert.equal(validateArchiveBody({ session: "s1", restore: "true" }).ok, false);

		assert.deepEqual(validateSessionsQuery(new URLSearchParams("place=vamos")), {
			ok: true,
			value: { place: "vamos" },
		});
		assert.equal(validateSessionsQuery(new URLSearchParams("")).ok, false);
	});

	it("resolves places and sessions by id, path, and leaf name, reporting 404 and 409", () => {
		const piId = "ws_pi" as WorkspaceId;
		const places: NamedPlace[] = [
			{ id: piId, name: "Root", kind: "pi.things.pi" as KindName, path: ["Root"], parentId: null },
			{
				id: "ws_a" as WorkspaceId,
				name: "Eng",
				kind: "pi.coding.project" as KindName,
				path: ["Root", "Eng"],
				parentId: piId,
			},
			{
				id: "ws_b" as WorkspaceId,
				name: "Ops",
				kind: "pi.coding.project" as KindName,
				path: ["Root", "Ops"],
				parentId: piId,
			},
			{
				id: "ws_a_sub" as WorkspaceId,
				name: "App",
				kind: "pi.coding.project" as KindName,
				path: ["Root", "Eng", "App"],
				parentId: "ws_a" as WorkspaceId,
			},
			{
				id: "ws_b_sub" as WorkspaceId,
				name: "App",
				kind: "pi.coding.project" as KindName,
				path: ["Root", "Ops", "App"],
				parentId: "ws_b" as WorkspaceId,
			},
		];

		assert.equal(resolvePlaceTarget("ws_a", places, piId).kind, "found");
		assert.equal(resolvePlaceTarget("Pi", places, piId).kind, "found");
		assert.equal(resolvePlaceTarget("/", places, piId).kind, "found");
		const byRel = resolvePlaceTarget("Eng/App", places, piId);
		assert.equal(byRel.kind, "found");
		if (byRel.kind === "found") assert.equal(byRel.item.id, "ws_a_sub");
		const byFull = resolvePlaceTarget("Root/Ops/App", places, piId);
		assert.equal(byFull.kind, "found");
		if (byFull.kind === "found") assert.equal(byFull.item.id, "ws_b_sub");
		const amb = resolvePlaceTarget("App", places, piId);
		assert.equal(amb.kind, "ambiguous");
		if (amb.kind === "ambiguous") assert.equal(amb.candidates.length, 2);
		assert.equal(resolvePlaceTarget("Missing", places, piId).kind, "not_found");

		const sessions: NamedSession[] = [
			{ id: "ses_1" as SessionId, title: "Fix bug", path: ["Root", "Eng", "Fix bug"] },
			{ id: "ses_2" as SessionId, title: "Fix bug", path: ["Root", "Ops", "Fix bug"] },
		];
		assert.equal(resolveSessionTarget("ses_1", sessions).kind, "found");
		assert.equal(resolveSessionTarget("Eng/Fix bug", sessions).kind, "found");
		assert.equal(resolveSessionTarget("Fix bug", sessions).kind, "ambiguous");
		assert.equal(resolveSessionTarget("Nope", sessions).kind, "not_found");
	});

	it("resolves model strings and ModelChoice objects against offered ProviderRows", () => {
		const rows: ProviderRows[] = [
			{
				provider: "prov_anth" as ProviderId,
				name: "Anthropic",
				providerName: "Anthropic",
				models: [
					{
						model: "claude-sonnet-4-5" as ModelId,
						name: "Claude Sonnet 4.5",
						reasoning: true,
						thinkingLevels: ["off", "low", "medium", "high"],
						contextWindow: 200000,
						cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
					},
				],
			},
			{
				provider: "prov_test" as ProviderId,
				name: "Test",
				providerName: "Test Provider",
				models: [
					{
						model: "plain-model" as ModelId,
						name: "Plain Model",
						reasoning: false,
						thinkingLevels: ["off"],
						contextWindow: 128000,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
					},
					{
						model: "claude-sonnet-4-5" as ModelId,
						name: "Claude Mirror",
						reasoning: true,
						thinkingLevels: ["off", "high"],
						contextWindow: 200000,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
					},
				],
			},
		];

		const byProv = resolveModelInput({ kind: "string", raw: "anthropic/claude-sonnet-4-5:high" }, rows);
		assert.deepEqual(byProv, {
			kind: "found",
			choice: {
				provider: "prov_anth",
				model: "claude-sonnet-4-5",
				thinking: "high",
			},
		});

		const bareUnique = resolveModelInput({ kind: "string", raw: "plain-model" }, rows);
		assert.deepEqual(bareUnique, {
			kind: "found",
			choice: {
				provider: "prov_test",
				model: "plain-model",
				thinking: "off",
			},
		});

		const bareAmbiguous = resolveModelInput({ kind: "string", raw: "claude-sonnet-4-5" }, rows);
		assert.equal(bareAmbiguous.kind, "ambiguous");

		const objInput = resolveModelInput({ kind: "object", provider: "prov_anth", model: "claude-sonnet-4-5" }, rows);
		assert.deepEqual(objInput, {
			kind: "found",
			choice: {
				provider: "prov_anth",
				model: "claude-sonnet-4-5",
				thinking: "medium",
			},
		});

		assert.equal(resolveModelInput({ kind: "string", raw: "nonexistent/model" }, rows).kind, "not_found");
	});

	it("builds safe per-place default folders and validates custom folders", () => {
		const home = "/tmp/fake-home";
		const normal = defaultPlaceFolder(home, "vamos v2 migration");
		assert.equal(normal, path.resolve(home, ".local/share/pi-roam-lead-places/vamos-v2-migration"));

		const traversal = defaultPlaceFolder(home, "../../etc/passwd");
		assert.equal(traversal.startsWith(path.resolve(home, ".local/share/pi-roam-lead-places") + path.sep), true);

		assert.deepEqual(resolvePlaceFolder(home, "a", "~/work"), {
			ok: true,
			value: { folder: path.join(home, "work"), autoCreate: false },
		});
		assert.equal(resolvePlaceFolder(home, "a", "relative/path").ok, false);
		assert.equal(resolvePlaceFolder(home, "a", "/tmp/bad\0path").ok, false);
	});
});

describe("ctl HTTP routes integration (Roam testServer, mock model only)", () => {
	it("enforces loopback gate, manages places/watches/sessions, sends/reads answers, stops idly, and drives roamctl", async () => {
		// Copy plugin source files into a temp folder outside node_modules so Chord's bundler sees
		// `@earendil-works/pi-roam` as an external API package rather than inside the plugin dir.
		const stagedPluginDir = await mkdtemp(path.join(tmpdir(), "settle-notify-ctl-test-"));
		for (const entry of await readdir(PLUGIN_ROOT, { withFileTypes: true })) {
			if (!entry.isFile()) continue;
			if (
				entry.name === "plugin.json" ||
				entry.name === "package.json" ||
				entry.name.endsWith(".ts") ||
				entry.name.endsWith(".tsx")
			) {
				await copyFile(path.join(PLUGIN_ROOT, entry.name), path.join(stagedPluginDir, entry.name));
			}
		}

		// In-process mock worker runner so SessionControl routes can be exercised without forking
		// Node child processes (avoids Node v24 vs v26 V8 flag mismatch under plain `npm test`).
		const workerHosts = new Map<SessionId, Host<PiRoamPrincipal>>();
		const startedWorkerIds: SessionId[] = [];
		const sentCalls: {
			readonly session: SessionId;
			readonly text: string;
			readonly author: InputAuthor;
			readonly whenBusy?: string;
		}[] = [];
		const stoppedCalls: SessionId[] = [];
		const sessionAnswers = new Map<
			SessionId,
			{
				state: "working" | "idle";
				answers: { text: string; at: ReturnType<typeof epochNow>; author: InputAuthor | null }[];
			}
		>();

		const mockRunnerFacet = defineFacet((_host, self) => {
			const runner: WorkerRunner = {
				start: async (address, context) => {
					const session = address.params.session;
					startedWorkerIds.push(session);
					const [serverLink, workerLink] = memoryLinkPair();
					const workerHost = createHost<PiRoamPrincipal>({
						address: Session({ session }),
						principal: { kind: "worker", session },
						onError: () => {},
					});
					workerHost.connect(workerLink, { principal: { kind: "server" } }, context);
					await workerHost.load(
						[
							{
								name: "test.mock-session-control",
								facet: defineFacet((wh) => {
									wh.serve(
										SessionControl,
										() => ({
											send: async ({ text, author, whenBusy }) => {
												sentCalls.push({ session, text, author, ...(whenBusy ? { whenBusy } : {}) });
												const state = sessionAnswers.get(session) ?? { state: "idle", answers: [] };
												state.answers.push({
													text: `Reply to: ${text}`,
													at: epochNow(),
													author,
												});
												sessionAnswers.set(session, state);
												return null;
											},
											answer: async ({ entries }) => {
												const state = sessionAnswers.get(session) ?? { state: "idle", answers: [] };
												const count = entries ?? 1;
												return {
													state: state.state,
													answers: state.answers.slice(-count),
												};
											},
											stop: async () => {
												stoppedCalls.push(session);
												const state = sessionAnswers.get(session);
												if (state?.state === "working") {
													state.state = "idle";
													return { stopped: true };
												}
												return { stopped: false };
											},
										}),
										{ admit: () => constant(allow({})) },
									);
								}),
							},
						],
						context,
					);
					workerHosts.set(session, workerHost);
					return {
						link: serverLink,
						refused: () => {
							void workerHost.close(BACKGROUND_CONTEXT).catch(() => {});
							workerHosts.delete(session);
						},
					};
				},
				stop: async (session) => {
					const wh = workerHosts.get(session);
					workerHosts.delete(session);
					if (wh) await wh.close(BACKGROUND_CONTEXT);
				},
				retry: () => {},
				remove: async (session) => {
					const wh = workerHosts.get(session);
					workerHosts.delete(session);
					if (wh) await wh.close(BACKGROUND_CONTEXT);
				},
				stored: async () => [],
				state: () =>
					Object.fromEntries(
						[...workerHosts.keys()].map((id) => [id, { status: "running" as const, pid: process.pid }]),
					),
				pids: () => [],
				reload: async () => ({ hosts: [] }),
			};
			contribute(_host, "test.mock-runner", (contribSelf) => contribSelf.contribute(WorkerRunners, runner));
			void self;
		});

		const server = await testServer(
			{
				plugins: [stagedPluginDir, TEST_MODEL_PROVIDER],
				leaveOut: ["chrome", "runner"],
				facets: [{ name: "test.mock-runner", facet: mockRunnerFacet }],
			},
			BACKGROUND_CONTEXT,
		);

		try {
			// Enable box.settle-notify (ships with default: "off").
			const runtime = await server.host.registry(ServerRuntime, BACKGROUND_CONTEXT);
			const switched = await runtime.value.plugins.change(
				{ kind: "switch", request: { plugins: [settleNotifyPlugin.name], on: true } },
				BACKGROUND_CONTEXT,
			);
			assert.equal(switched.kind, "delivered");

			// Register faux model provider (mock only, zero network).
			const { piId, owner } = await server.host.root(async (root) => {
				const things = await root.get(Things, {});
				const people = await root.get(People, {});
				return { piId: await things.pi({}, root), owner: await people.owner({}, root) };
			}, BACKGROUND_CONTEXT);
			const providerId = await testModelProvider(
				server,
				{
					workspace: piId,
					by: { kind: "person", person: owner.person, name: owner.name },
					script: ["Hello from mock agent."],
					name: "Faux",
				},
				BACKGROUND_CONTEXT,
			);

			const basePath = "/x/box.settle-notify/ctl";

			// 1. Gate rejects browser and proxy headers even over loopback.
			const rejectedHeaders: Record<string, string>[] = [
				{ Origin: `http://127.0.0.1:${server.port}` },
				{ "Sec-Fetch-Site": "same-origin" },
				{ "Sec-Fetch-Mode": "cors" },
				{ "Tailscale-User-Login": "user@example.com" },
				{ "X-Forwarded-For": "1.2.3.4" },
				{ Forwarded: "for=1.2.3.4" },
			];
			for (const headers of rejectedHeaders) {
				const res = await rawHttp(server.port, `${basePath}/places`, { headers });
				assert.equal(res.status, 403, `expected 403 for headers ${JSON.stringify(headers)}`);
			}

			// 2. GET places initially contains Pi (Root), unwatched.
			const initialPlacesRes = await rawHttp(server.port, `${basePath}/places`);
			assert.equal(initialPlacesRes.status, 200);
			const initialPlaces = initialPlacesRes.json<{
				places: { id: string; name: string; path: string[]; kind: string; watched: boolean }[];
			}>();
			assert.equal(initialPlaces.places.length, 1);
			assert.equal(initialPlaces.places[0]?.name, "Root");
			assert.equal(initialPlaces.places[0]?.watched, false);

			// 3. POST place creates Project with auto-created default folder + Lead watch, and is idempotent.
			const createPlaceRes = await rawHttp(server.port, `${basePath}/place`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					name: "vamos v2 migration",
					watch: { label: "lead-v2", statuses: ["settled", "error"] },
				}),
			});
			assert.equal(createPlaceRes.status, 201);
			const createdPlace = createPlaceRes.json<{
				id: string;
				name: string;
				path: string[];
				created: boolean;
				watch: { id: string; label: string; statuses: string[]; created: boolean } | null;
			}>();
			assert.equal(createdPlace.name, "vamos v2 migration");
			assert.deepEqual(createdPlace.path, ["Root", "vamos v2 migration"]);
			assert.equal(createdPlace.created, true);
			assert.equal(createdPlace.watch?.created, true);
			assert.equal(createdPlace.watch?.label, "lead-v2");
			assert.deepEqual(createdPlace.watch?.statuses, ["settled", "error"]);

			// Verify default folder was created inside testServer's temporary home (never real ~).
			const expectedDir = defaultPlaceFolder(server.home, "vamos v2 migration");
			assert.equal((await stat(expectedDir)).isDirectory(), true);

			// Repeat POST place is idempotent and updates watch label without throwing oneHere.
			const repeatPlaceRes = await rawHttp(server.port, `${basePath}/place`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					name: "vamos v2 migration",
					watch: { label: "lead-v2-updated" },
				}),
			});
			assert.equal(repeatPlaceRes.status, 200);
			const repeatedPlace = repeatPlaceRes.json<typeof createdPlace>();
			assert.equal(repeatedPlace.id, createdPlace.id);
			assert.equal(repeatedPlace.created, false);
			assert.equal(repeatedPlace.watch?.id, createdPlace.watch?.id);
			assert.equal(repeatedPlace.watch?.created, false);
			assert.equal(repeatedPlace.watch?.label, "lead-v2-updated");

			// GET places now reports watched: true on the created place and false on Root.
			const placesAfter = (await rawHttp(server.port, `${basePath}/places`)).json<typeof initialPlaces>();
			const vamosRow = placesAfter.places.find((p) => p.id === createdPlace.id);
			assert.equal(vamosRow?.watched, true);
			assert.equal(placesAfter.places.find((p) => p.name === "Root")?.watched, false);

			// 4. POST session without prompt creates session without waking a worker.
			const createSessionRes = await rawHttp(server.port, `${basePath}/session`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					place: "vamos v2 migration",
					name: "Workerless Session",
					model: `${providerId}/faux-1`,
				}),
			});
			assert.equal(createSessionRes.status, 201);
			const createdSession = createSessionRes.json<{
				id: string;
				name: string;
				place: string;
				started: boolean;
			}>();
			assert.equal(createdSession.place, createdPlace.id);
			assert.equal(createdSession.started, false);

			// Listing sessions and stopping an idle session must NOT wake any worker.
			const listSessionsRes = await rawHttp(
				server.port,
				`${basePath}/sessions?place=${encodeURIComponent("vamos v2 migration")}`,
			);
			assert.equal(listSessionsRes.status, 200);
			const listedSessions = listSessionsRes.json<{
				sessions: { id: string; title: string; state: string }[];
			}>();
			assert.deepEqual(listedSessions.sessions, [
				{ id: createdSession.id, title: "Workerless Session", state: "idle" },
			]);

			const idleStopRes = await rawHttp(server.port, `${basePath}/stop`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ session: createdSession.id }),
			});
			assert.equal(idleStopRes.status, 200);
			assert.deepEqual(idleStopRes.json(), { stopped: false });
			assert.deepEqual(startedWorkerIds, []);
			assert.deepEqual(stoppedCalls, []);

			// 5. POST send + GET answer via in-process mock SessionControl, resolved by session name path.
			const sendRes = await rawHttp(server.port, `${basePath}/send`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					session: "vamos v2 migration/Workerless Session",
					text: "Say hi",
					whenBusy: "steer",
				}),
			});
			assert.equal(sendRes.status, 200);
			assert.deepEqual(sendRes.json(), { sent: true });
			assert.equal(sentCalls.length, 1);
			assert.deepEqual(sentCalls[0]?.author, {
				kind: "plugin",
				plugin: "box.settle-notify",
				name: "Lead",
			});
			assert.equal(sentCalls[0]?.whenBusy, "steer");

			// Second send so we can test GET answer limit=1 vs limit=2.
			const send2Res = await rawHttp(server.port, `${basePath}/send`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					session: createdSession.id,
					text: "Second prompt",
				}),
			});
			assert.equal(send2Res.status, 200);

			const ansLimit1 = await rawHttp(
				server.port,
				`${basePath}/answer?session=${encodeURIComponent(createdSession.id)}&entries=25&limit=1`,
			);
			assert.equal(ansLimit1.status, 200);
			assert.deepEqual(ansLimit1.json(), {
				session: createdSession.id,
				state: "idle",
				answers: ["Reply to: Second prompt"],
			});

			const ansLimit2 = await rawHttp(
				server.port,
				`${basePath}/answer?session=${encodeURIComponent(createdSession.id)}&entries=25&limit=2`,
			);
			assert.equal(ansLimit2.status, 200);
			assert.deepEqual(ansLimit2.json(), {
				session: createdSession.id,
				state: "idle",
				answers: ["Reply to: Say hi", "Reply to: Second prompt"],
			});

			// Mark session as working in World facts and verify GET sessions reports "running" + POST stop calls SessionControl.stop.
			const existingState = sessionAnswers.get(createdSession.id as SessionId);
			if (existingState) existingState.state = "working";
			await server.host.root(async (root) => {
				const things = await root.get(Things, {});
				await setRowFacts(
					things,
					SessionWorkspace,
					{
						row: createdSession.id as WorkspaceId,
						attention: "working",
						summary: { run: "busy", busy: 1, answeredAt: 0, main: "1" },
					},
					root,
				);
			}, BACKGROUND_CONTEXT);

			const runningSessionsRes = await rawHttp(
				server.port,
				`${basePath}/sessions?place=${encodeURIComponent("vamos v2 migration")}`,
			);
			assert.equal(runningSessionsRes.status, 200);
			assert.deepEqual(runningSessionsRes.json(), {
				sessions: [{ id: createdSession.id, title: "Workerless Session", state: "running" }],
			});

			const runningStopRes = await rawHttp(server.port, `${basePath}/stop`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ session: createdSession.id }),
			});
			assert.equal(runningStopRes.status, 200);
			assert.deepEqual(runningStopRes.json(), { stopped: true });
			assert.deepEqual(stoppedCalls, [createdSession.id]);

			// 6. POST session with first prompt starts session immediately.
			const promptedSessionRes = await rawHttp(server.port, `${basePath}/session`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					place: "vamos v2 migration",
					name: "Prompted Session",
					prompt: "Kick off",
				}),
			});
			assert.equal(promptedSessionRes.status, 201);
			const promptedSession = promptedSessionRes.json<{
				id: string;
				name: string;
				place: string;
				started: boolean;
			}>();
			assert.equal(promptedSession.started, true);
			assert.equal(
				sentCalls.some((c) => c.session === promptedSession.id && c.text === "Kick off"),
				true,
			);

			// 7. Malformed JSON returns compact JSON 400.
			const badJsonRes = await rawHttp(server.port, `${basePath}/place`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{not-json",
			});
			assert.equal(badJsonRes.status, 400);
			const badJson = badJsonRes.json<{ error?: string }>();
			assert.equal(typeof badJson.error, "string");

			// 8. bin/roamctl CLI works against PI_ROAM_PORT and prints JSON.
			const env = { ...process.env, PI_ROAM_PORT: String(server.port) };
			const cliPlaces = await execFileAsync(ROAMCTL_PATH, ["places"], { env });
			const cliPlacesJson = JSON.parse(cliPlaces.stdout) as typeof initialPlaces;
			assert.equal(
				cliPlacesJson.places.some((p) => p.id === createdPlace.id && p.watched),
				true,
			);

			const cliSessions = await execFileAsync(ROAMCTL_PATH, ["sessions", "--place", "vamos v2 migration"], { env });
			const cliSessionsJson = JSON.parse(cliSessions.stdout) as typeof listedSessions;
			assert.equal(cliSessionsJson.sessions.length, 2);

			const cliAnswer = await execFileAsync(
				ROAMCTL_PATH,
				["answer", "--session", createdSession.id, "--entries", "25", "--limit", "1"],
				{ env },
			);
			const cliAnswerJson = JSON.parse(cliAnswer.stdout) as { answers: string[] };
			assert.deepEqual(cliAnswerJson.answers, ["Reply to: Second prompt"]);

			// Non-existent place causes roamctl to exit 1.
			await assert.rejects(
				execFileAsync(ROAMCTL_PATH, ["sessions", "--place", "no-such-place"], { env }),
				(err: unknown) => {
					const e = err as { code?: number; stdout?: string };
					return e.code === 1 && typeof e.stdout === "string" && e.stdout.includes("error");
				},
			);

			// 9. A session directly under Pi (Root) archives and restores. Global "Bot" sessions live here.
			const rootSessionRes = await rawHttp(server.port, `${basePath}/session`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ place: "/", name: "Bot" }),
			});
			assert.equal(rootSessionRes.status, 201, rootSessionRes.text);
			const rootSession = rootSessionRes.json<{ id: string; place: string }>();
			assert.equal(rootSession.place, initialPlaces.places[0]?.id);

			const rootArchive = await rawHttp(server.port, `${basePath}/archive`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ session: rootSession.id }),
			});
			assert.equal(rootArchive.status, 200, rootArchive.text);
			const rootArchived = rootArchive.json<{ session: string; parent: string; archived: boolean }>();
			assert.equal(rootArchived.session, rootSession.id);
			assert.equal(rootArchived.parent, rootSession.place);
			assert.equal(rootArchived.archived, true);

			const rootListed = (await rawHttp(server.port, `${basePath}/sessions?place=${encodeURIComponent("/")}`)).json<
				typeof listedSessions
			>();
			assert.equal(
				rootListed.sessions.some((row) => row.id === rootSession.id),
				false,
			);

			const rootRestore = await rawHttp(server.port, `${basePath}/archive`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ session: rootSession.id, restore: true }),
			});
			assert.equal(rootRestore.status, 200, rootRestore.text);
			assert.equal(rootRestore.json<{ archived: boolean }>().archived, false);

			// Archive then restore a session under a project. Unknown sessions are 404; a non-session workspace is refused.
			const gatedArchive = await rawHttp(server.port, `${basePath}/archive`, {
				method: "POST",
				headers: { "content-type": "application/json", Origin: `http://127.0.0.1:${server.port}` },
				body: JSON.stringify({ session: createdSession.id }),
			});
			assert.equal(gatedArchive.status, 403);

			const archiveRes = await rawHttp(server.port, `${basePath}/archive`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ session: createdSession.id }),
			});
			assert.equal(archiveRes.status, 200, archiveRes.text);
			const archivedBody = archiveRes.json<{ session: string; parent: string; archived: boolean }>();
			assert.equal(archivedBody.session, createdSession.id);
			assert.equal(archivedBody.parent, createdPlace.id);
			assert.equal(archivedBody.archived, true);

			const archivedFlag = await server.host.root(async (root) => {
				const things = await root.get(Things, {});
				const rows = await things.archivedOf({ workspaces: [createdSession.id as WorkspaceId] }, root);
				return rows[0]?.archived;
			}, BACKGROUND_CONTEXT);
			assert.equal(archivedFlag, true);

			const listedArchived = (
				await rawHttp(server.port, `${basePath}/sessions?place=${encodeURIComponent("vamos v2 migration")}`)
			).json<typeof listedSessions>();
			assert.equal(
				listedArchived.sessions.some((row) => row.id === createdSession.id),
				false,
			);

			const unknownArchive = await rawHttp(server.port, `${basePath}/archive`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ session: "no-such-session" }),
			});
			assert.equal(unknownArchive.status, 404);
			assert.match(unknownArchive.json<{ error: string }>().error, /not found/);

			const placeArchive = await rawHttp(server.port, `${basePath}/archive`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ session: createdPlace.id }),
			});
			assert.equal(placeArchive.status, 400, placeArchive.text);
			assert.match(placeArchive.json<{ error: string }>().error, /not a session/);

			const restoreRes = await rawHttp(server.port, `${basePath}/archive`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ session: createdSession.id, restore: true }),
			});
			assert.equal(restoreRes.status, 200, restoreRes.text);
			const restoredBody = restoreRes.json<{ session: string; parent: string; archived: boolean }>();
			assert.equal(restoredBody.session, createdSession.id);
			assert.equal(restoredBody.parent, createdPlace.id);
			assert.equal(restoredBody.archived, false);

			const restoredFlag = await server.host.root(async (root) => {
				const things = await root.get(Things, {});
				const rows = await things.archivedOf({ workspaces: [createdSession.id as WorkspaceId] }, root);
				return rows[0]?.archived;
			}, BACKGROUND_CONTEXT);
			assert.equal(restoredFlag, false);

			const listedRestored = (
				await rawHttp(server.port, `${basePath}/sessions?place=${encodeURIComponent("vamos v2 migration")}`)
			).json<typeof listedSessions>();
			assert.equal(
				listedRestored.sessions.some((row) => row.id === createdSession.id),
				true,
			);

			const cliArchive = await execFileAsync(ROAMCTL_PATH, ["archive", "--session", createdSession.id], { env });
			assert.equal(JSON.parse(cliArchive.stdout).archived, true);
			const cliRestore = await execFileAsync(
				ROAMCTL_PATH,
				["archive", "--session", createdSession.id, "--restore"],
				{ env },
			);
			assert.equal(JSON.parse(cliRestore.stdout).archived, false);
		} finally {
			for (const wh of workerHosts.values()) {
				await wh.close(BACKGROUND_CONTEXT).catch(() => {});
			}
			await server.close(BACKGROUND_CONTEXT);
			await rm(stagedPluginDir, { recursive: true, force: true });
		}
	});
});
