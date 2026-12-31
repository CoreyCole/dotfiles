import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import {
	agentTool,
	BACKGROUND_CONTEXT,
	type Context,
	type FacetHost,
	type KindName,
	Locate,
	type LocateAnswer,
	type PiRoamPrincipal,
	type SessionId,
	type ThingId,
	Workspace,
	type WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	type AssistantMessage,
	type ConversationId,
	type EntryId,
	type EntryRecord,
	type Extension,
	GenerationTask,
	type HookApi,
	type Models,
	RequestSettled,
	type RunEnd,
	type RunEndApi,
	type TaskGraph,
	type TaskId,
	type ToolExecutionResult,
	type ToolHookCall,
	ToolTask,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type HeldThing,
	HeldThings,
	type Holding,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	type SessionSettings as SessionSettingsValue,
	type ThingHarness,
	ThingHarnessParts,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { LeadWatchKind, WATCH_STATUSES, type WatchStatus } from "../contract.ts";
import type { SettleWebhookPayload } from "../payload.ts";
import { registerSettleNotifyFacet, type SettleNotifyRuntimeOptions } from "../worker.ts";

interface MockWebhookServer {
	readonly url: string;
	readonly received: { readonly authorization: string | undefined; readonly payload: SettleWebhookPayload }[];
	waitForCount(count: number, timeoutMs?: number): Promise<void>;
	close(): Promise<void>;
}

async function startMockWebhook(): Promise<MockWebhookServer> {
	const received: { readonly authorization: string | undefined; readonly payload: SettleWebhookPayload }[] = [];
	const waiters: (() => void)[] = [];
	const server = createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as SettleWebhookPayload;
			received.push({ authorization: req.headers.authorization, payload });
			for (const notify of waiters.splice(0)) notify();
			res.writeHead(200, { "content-type": "application/json" });
			res.end('{"ok":true}');
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
	const address = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${address.port}/webhook`,
		received,
		async waitForCount(count, timeoutMs = 2000) {
			const deadline = Date.now() + timeoutMs;
			while (received.length < count) {
				const remaining = deadline - Date.now();
				if (remaining <= 0) {
					throw new Error(`Timed out waiting for ${count} webhook posts (got ${received.length})`);
				}
				await new Promise<void>((resolve) => {
					const timer = setTimeout(resolve, Math.min(remaining, 50));
					waiters.push(() => {
						clearTimeout(timer);
						resolve();
					});
				});
			}
		},
		close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
	};
}

interface FakeWatchHandle<T> {
	value: T;
	stopped: boolean;
	start(fn: (call: { readonly kind: "value"; readonly value: T }) => Promise<void> | void): void;
	stop(): Promise<void>;
	emit(next: T): Promise<void>;
}

function createFakeWatch<T>(initial: T): FakeWatchHandle<T> {
	let listener: ((call: { readonly kind: "value"; readonly value: T }) => Promise<void> | void) | undefined;
	const handle: FakeWatchHandle<T> = {
		value: initial,
		stopped: false,
		start(fn) {
			listener = fn;
		},
		async stop() {
			handle.stopped = true;
			listener = undefined;
		},
		async emit(next) {
			handle.value = next;
			if (listener && !handle.stopped) {
				await listener({ kind: "value", value: next });
			}
		},
	};
	return handle;
}

interface FakeWatchSpec {
	readonly thing: string;
	readonly name?: string;
	readonly label?: string;
	readonly statuses?: readonly WatchStatus[];
	readonly stateKind?: "live" | "loading" | "failed" | "ended";
	readonly granted?: readonly string[];
}

function makeHeldWatch(spec: FakeWatchSpec): HeldThing {
	const granted = new Set(spec.granted ?? ["read"]);
	return {
		thing: spec.thing as ThingId,
		workspace: "ws_1" as WorkspaceId,
		depth: 0,
		kind: LeadWatchKind.name,
		implements: "" as KindName,
		granted,
		ref: {
			state: { value: { kind: spec.stateKind ?? "live" } },
			granted,
			name: { value: spec.name ?? "Lead watch" },
			label: { value: spec.label ?? "" },
			statuses: { value: [...(spec.statuses ?? WATCH_STATUSES)] },
		},
	} as unknown as HeldThing;
}

function makeHolding(watches: readonly FakeWatchSpec[]): Holding {
	const things = new Map<string, readonly HeldThing[]>();
	if (watches.length > 0) {
		things.set(
			LeadWatchKind.name,
			watches.map((spec) => makeHeldWatch(spec)),
		);
	}
	return { things } as unknown as Holding;
}

function makeLocateReady(names: readonly string[]): LocateAnswer {
	const path = names.map((name, idx) => ({
		workspace: `ws_${idx}` as WorkspaceId,
		kind: (idx === 0 ? "pi.root" : idx === names.length - 1 ? "pi.session" : "pi.project") as KindName,
		name,
		present: idx > 0,
		opensWith: null,
	}));
	const row = path.at(-1) ?? {
		workspace: "ws_0" as WorkspaceId,
		kind: "pi.session" as KindName,
		name: "",
		present: true,
		opensWith: null,
	};
	return { kind: "ready", placement: "workspace", path, row };
}

interface FakeFacetHarness {
	readonly contributedExtensions: readonly Extension[];
	readonly contributedParts: readonly ThingHarness[];
	readonly busyValues: number[];
	readonly atEndSteps: ((ctx: Context) => Promise<void>)[];
	readonly taskGraphWatch: FakeWatchHandle<TaskGraph>;
	readonly harnessWatch: FakeWatchHandle<OpenHarness | undefined>;
	readonly locateReleased: () => boolean;
	readonly genHooks: {
		beforeRequest: (
			request: { readonly messages: readonly unknown[] },
			api: HookApi,
			ctx: Context,
		) => Promise<unknown>;
		afterResponse: (message: AssistantMessage, api: HookApi, ctx: Context) => void;
		onRunEnd: (end: RunEnd, api: RunEndApi, ctx: Context) => Promise<void>;
	};
	readonly toolHooks: {
		afterTool: (
			call: ToolHookCall,
			result: ToolExecutionResult,
			api: HookApi,
			ctx: Context,
		) => Promise<ToolExecutionResult | undefined>;
	};
	setTitle(title: string): void;
	setLocate(answer: LocateAnswer | undefined): void;
	setHolding(next: Holding | undefined | null): Promise<void>;
	setWatches(watches: readonly FakeWatchSpec[]): Promise<void>;
	setSettings(next: SessionSettingsValue): void;
	stopLive(): Promise<void>;
	runAtEnd(): Promise<void>;
}

async function mountFakeFacet(input: {
	readonly sessionId: string;
	readonly title?: string;
	readonly path?: readonly string[];
	readonly locateAvailable?: boolean;
	readonly watches?: readonly FakeWatchSpec[];
	readonly initialHolding?: Holding | undefined | null;
	readonly cwd?: string;
	readonly settings?: SessionSettingsValue;
	readonly options: SettleNotifyRuntimeOptions;
}): Promise<FakeFacetHarness> {
	let sessionTitle = input.title ?? "Lead Worker Session";
	let currentLocate: LocateAnswer | undefined =
		input.locateAvailable === false ? undefined : makeLocateReady(input.path ?? ["Root", "Project", sessionTitle]);
	let locateWasReleased = false;
	let currentSettings: SessionSettingsValue = input.settings ?? {
		known: true,
		ended: false,
		main: "1" as ConversationKey,
		model: { provider: "anthropic" as never, model: "claude-sonnet-4-5" as never, thinking: "off" },
		location: input.cwd ? { machine: "m_1" as never, folder: input.cwd as never } : null,
		conversations: new Map(),
	};

	const initialHolding = "initialHolding" in input ? input.initialHolding : makeHolding(input.watches ?? []);
	const heldListeners = new Set<
		(call: { readonly kind: "value"; readonly value: Holding | undefined | null }) => void
	>();
	let currentHolding: Holding | undefined | null = initialHolding;

	const heldWatchable = {
		get value() {
			return currentHolding;
		},
		async watch(ctx?: Context) {
			let listener:
				| ((call: { readonly kind: "value"; readonly value: Holding | undefined | null }) => void)
				| undefined;
			let resolveClosed!: (end: { readonly kind: "stopped" | "aborted" }) => void;
			const closed = new Promise<{ readonly kind: "stopped" | "aborted" }>((resolve) => {
				resolveClosed = resolve;
			});
			const onAbort = () => {
				if (listener) heldListeners.delete(listener);
				listener = undefined;
				resolveClosed({ kind: "aborted" });
			};
			ctx?.abortSignal?.addEventListener("abort", onAbort, { once: true });
			return {
				get value() {
					return currentHolding;
				},
				closed,
				start(fn: (call: { readonly kind: "value"; readonly value: Holding | undefined | null }) => void) {
					listener = fn;
					heldListeners.add(fn);
				},
				async stop() {
					ctx?.abortSignal?.removeEventListener("abort", onAbort);
					if (listener) heldListeners.delete(listener);
					listener = undefined;
					resolveClosed({ kind: "stopped" });
				},
			};
		},
	};

	const taskGraphWatch = createFakeWatch<TaskGraph>({ tasks: {} });
	const openHarness = {
		closing: false,
		objects: {
			here: {
				info: {
					get value() {
						return { name: sessionTitle };
					},
				},
			},
		},
		locations: {
			get value() {
				const folder = currentSettings.known ? currentSettings.location?.folder : undefined;
				return folder ? { ["1" as ConversationKey]: { machine: "m_1" as never, folder } } : {};
			},
		},
		durable: {
			watchTaskGraph: async () => taskGraphWatch,
			commit: async (fn: (tx: { conversation(id: ConversationId): { owner?: unknown } }) => unknown) =>
				fn({
					conversation(id: ConversationId) {
						const key = String(id) as ConversationKey;
						const isSubagent =
							currentSettings.known && currentSettings.conversations.get(key)?.name !== undefined;
						return isSubagent ? { owner: { conversationId: 1 as ConversationId } } : {};
					},
				}),
		},
	} as unknown as OpenHarness;

	const harnessWatch = createFakeWatch<OpenHarness | undefined>(openHarness);
	const contributedExtensions: Extension[] = [];
	const contributedParts: ThingHarness[] = [];
	const busyValues: number[] = [];
	const atEndSteps: ((ctx: Context) => Promise<void>)[] = [];
	const openCleanups: (() => void)[] = [];
	let onLiveFn: ((ctx: Context) => Promise<void>) | undefined;

	const runtimeValue = {
		session: input.sessionId as SessionId,
		dir: "/tmp/unused",
		ending: false,
		host: {
			async hold(contract: unknown) {
				if (contract !== Locate) throw new Error("Unexpected hold contract");
				if (input.locateAvailable === false) {
					throw new Error("Locate unavailable");
				}
				return {
					state: {
						get value() {
							return { kind: currentLocate === undefined ? "failed" : "live" };
						},
					},
					located: {
						get value() {
							return currentLocate ?? { kind: "denied" };
						},
					},
					release() {
						locateWasReleased = true;
					},
				};
			},
		},
		atEnd(step: (ctx: Context) => Promise<void>) {
			atEndSteps.push(step);
			return () => {
				const idx = atEndSteps.indexOf(step);
				if (idx >= 0) atEndSteps.splice(idx, 1);
			};
		},
	};

	const openPromises: Promise<void>[] = [];
	const fakeSelf = {
		registry(reg: unknown) {
			if (reg === WorkerRuntime) return { value: runtimeValue };
			if (reg === SessionSettings) {
				return {
					get value() {
						return currentSettings;
					},
				};
			}
			if (reg === SessionHarness) {
				return {
					get value() {
						return harnessWatch.value;
					},
					watch: async () => harnessWatch,
				};
			}
			if (reg === HeldThings) {
				return heldWatchable;
			}
			throw new Error("Unexpected registry");
		},
		open(openFn: (ctx: Context) => Promise<unknown>, closeFn: (value: unknown) => void) {
			const box: { value: unknown } = { value: undefined };
			openPromises.push(
				openFn(BACKGROUND_CONTEXT).then((val) => {
					box.value = val;
					openCleanups.push(() => closeFn(val));
				}),
			);
			return box;
		},
		writable(initial: number) {
			let current = initial;
			return {
				get value() {
					return current;
				},
				set(next: number) {
					current = next;
					busyValues.push(next);
				},
			};
		},
		contribute(reg: unknown, value: unknown) {
			if (reg === HarnessPlugins && Array.isArray(value)) {
				contributedExtensions.push(...(value as Extension[]));
			}
			if (reg === ThingHarnessParts && Array.isArray(value)) {
				contributedParts.push(...(value as ThingHarness[]));
			}
			if (reg === WorkerBusy) {
				// Recorded via writable.
			}
		},
		onLive(fn: (ctx: Context) => Promise<void>) {
			onLiveFn = fn;
		},
	};

	const fakeHost = {
		serve(_contract: unknown, factory: (params: unknown, self: unknown) => unknown) {
			factory({}, fakeSelf);
		},
	} as unknown as FacetHost<PiRoamPrincipal>;

	registerSettleNotifyFacet(fakeHost, input.options);
	await Promise.all(openPromises);

	const { context: liveCtx, cancel: cancelLive } = withCancel(BACKGROUND_CONTEXT);
	const livePromise = onLiveFn ? onLiveFn(liveCtx) : Promise.resolve();
	// Let onLive attach its watches.
	await new Promise((resolve) => setTimeout(resolve, 10));

	const ext = contributedExtensions[0];
	const genHookEntry = ext?.hooks?.find((h) => h.task === GenerationTask.definition.name);
	const toolHookEntry = ext?.hooks?.find((h) => h.task === ToolTask.definition.name);

	return {
		contributedExtensions,
		contributedParts,
		busyValues,
		atEndSteps,
		taskGraphWatch,
		harnessWatch,
		locateReleased: () => locateWasReleased,
		genHooks: (genHookEntry?.handlers ?? {}) as FakeFacetHarness["genHooks"],
		toolHooks: (toolHookEntry?.handlers ?? {}) as FakeFacetHarness["toolHooks"],
		setTitle(title) {
			sessionTitle = title;
			if (currentLocate?.kind === "ready") {
				const names = currentLocate.path.map((row) => row.name);
				if (names.length > 0) names[names.length - 1] = title;
				currentLocate = makeLocateReady(names);
			}
		},
		setLocate(answer) {
			currentLocate = answer;
		},
		async setHolding(next) {
			currentHolding = next;
			for (const listener of [...heldListeners]) {
				listener({ kind: "value", value: next });
			}
		},
		async setWatches(watches) {
			const next = makeHolding(watches);
			currentHolding = next;
			for (const listener of [...heldListeners]) {
				listener({ kind: "value", value: next });
			}
		},
		setSettings(next) {
			currentSettings = next;
		},
		async stopLive() {
			cancelLive(new Error("reload"));
			await livePromise;
			for (const cleanup of openCleanups.splice(0)) cleanup();
		},
		async runAtEnd() {
			for (const step of [...atEndSteps]) {
				await step(BACKGROUND_CONTEXT);
			}
		},
	};
}

function makeUserEntry(
	id: number,
	conversationId: number,
	text: string,
	authorKind: "person" | "agent" | "plugin" = "person",
): EntryRecord {
	const author =
		authorKind === "person"
			? { kind: "person" as const, person: "p_1" as never, name: "Corey" }
			: authorKind === "agent"
				? { kind: "agent" as const, session: "ses_lead" as SessionId, name: "Lead" }
				: { kind: "plugin" as const, plugin: "box.other" as never, name: "Plugin" };
	const draft = inputDraft(author, text, []);
	return {
		id: id as EntryId,
		conversationId: conversationId as ConversationId,
		kind: draft.entry.kind,
		data: draft.entry.data,
		model: [{ role: "user", content: draft.content, timestamp: Date.now() }],
	} as unknown as EntryRecord;
}

function makeAssistantMessage(input: {
	readonly text: string;
	readonly provider?: string;
	readonly model?: string;
	readonly tokens?: number;
	readonly stopReason?: AssistantMessage["stopReason"];
	readonly errorMessage?: string;
}): AssistantMessage {
	const tokens = input.tokens ?? 1500;
	return {
		role: "assistant",
		content: input.text ? [{ type: "text", text: input.text }] : [],
		api: "anthropic-messages",
		provider: input.provider ?? "anthropic",
		model: input.model ?? "claude-sonnet-4-5",
		usage: {
			input: tokens,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: tokens,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: input.stopReason ?? "stop",
		...(input.errorMessage ? { errorMessage: input.errorMessage } : {}),
		timestamp: Date.now(),
	};
}

function makeAssistantEntry(id: number, conversationId: number, msg: AssistantMessage): EntryRecord {
	return {
		id: id as EntryId,
		conversationId: conversationId as ConversationId,
		kind: "pi.assistant",
		model: [msg],
	} as unknown as EntryRecord;
}

function makeFakeApi(input: {
	readonly conversationId: number;
	readonly taskId?: number;
	readonly entries: EntryRecord[];
	readonly contextWindow?: number;
}): HookApi & RunEndApi {
	const models = {
		getModel: () => ({ contextWindow: input.contextWindow ?? 200_000 }),
	} as unknown as Models;
	return {
		conversationId: input.conversationId as ConversationId,
		taskId: (input.taskId ?? 1) as TaskId,
		models,
		now: () => Date.now(),
		entry: async (id: EntryId) => input.entries.find((e) => e.id === id),
		entries: async (_query: unknown, limit: number) => ({
			items: [...input.entries].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, limit),
			next: undefined,
		}),
	} as unknown as HookApi & RunEndApi;
}

describe("worker facet adapter", () => {
	it("is a complete no-op when webhook env vars are missing or blank", async () => {
		const mounted = await mountFakeFacet({
			sessionId: "ses_noop",
			options: { env: {}, allowLoopbackHttp: true },
		});
		assert.equal(mounted.contributedExtensions.length, 0);
		assert.equal(mounted.contributedParts.length, 0);
		assert.equal(mounted.atEndSteps.length, 0);
		assert.equal(mounted.busyValues.length, 0);
	});

	it("registers LeadWatchKind via thingHarness, uses nearest watch, sends settled/aborted/question/error with path & watch metadata, and releases Locate", async () => {
		const mock = await startMockWebhook();
		try {
			const options: SettleNotifyRuntimeOptions = {
				env: {
					PI_SETTLED_WEBHOOK_URL: mock.url,
					PI_SETTLED_WEBHOOK_KEY: "fake-worker-key-42",
				},
				allowLoopbackHttp: true,
				debounceMs: 30,
			};

			const mounted = await mountFakeFacet({
				sessionId: "ses_alpha",
				title: "Build Adapter",
				path: ["Root", "Engineering", "Build Adapter"],
				cwd: "/workspace/roam-settle-notify",
				watches: [],
				options,
			});
			assert.equal(mounted.contributedExtensions.length, 1);
			assert.equal(mounted.atEndSteps.length, 1);
			assert.equal(mounted.contributedParts.length, 1);
			assert.equal(mounted.contributedParts[0]?.kind, LeadWatchKind.name);
			assert.equal(typeof mounted.contributedParts[0]?.part, "function");
			assert.deepEqual(mounted.contributedParts[0]?.part?.([], {} as never), {});

			// 1. With no watch held, onRunEnd sends nothing.
			const entries: EntryRecord[] = [
				makeUserEntry(1, 1, "hello there"),
				makeAssistantEntry(2, 1, makeAssistantMessage({ text: "Hi!" })),
			];
			const api1 = makeFakeApi({ conversationId: 1, taskId: 101, entries });
			await mounted.genHooks.beforeRequest({ messages: [] }, api1, BACKGROUND_CONTEXT);
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 1 as EntryId,
					answer: 2 as EntryId,
					last: 2 as EntryId,
					taskId: 101 as TaskId,
				},
				api1,
				BACKGROUND_CONTEXT,
			);
			await new Promise((r) => setTimeout(r, 80));
			assert.equal(mock.received.length, 0);

			// 2. Place two watches (far + near): nearest watch wins at dispatch time.
			await mounted.setWatches([
				{ thing: "th_far", name: "Root watch", label: "global" },
				{ thing: "th_near", name: "Eng watch", label: "eng-lead" },
			]);

			entries.push(makeUserEntry(3, 1, "implement change", "person"));
			const msg4 = makeAssistantMessage({ text: "Implemented the change.", tokens: 250_000 });
			entries.push(makeAssistantEntry(4, 1, msg4));
			const api2 = makeFakeApi({ conversationId: 1, taskId: 102, entries, contextWindow: 1_000_000 });
			await mounted.genHooks.beforeRequest({ messages: [] }, api2, BACKGROUND_CONTEXT);
			mounted.genHooks.afterResponse(msg4, api2, BACKGROUND_CONTEXT);

			const runEnd2: RunEnd = {
				kind: "answered",
				reason: "answer",
				first: 3 as EntryId,
				answer: 4 as EntryId,
				last: 4 as EntryId,
				taskId: 102 as TaskId,
			};
			await mounted.genHooks.onRunEnd(runEnd2, api2, BACKGROUND_CONTEXT);
			// Repeated callback for the exact same taskId must not send twice.
			await mounted.genHooks.onRunEnd(runEnd2, api2, BACKGROUND_CONTEXT);

			await mock.waitForCount(1);
			await new Promise((r) => setTimeout(r, 60));
			assert.equal(mock.received.length, 1);
			assert.equal(mock.received[0]?.authorization, "Bearer fake-worker-key-42");
			assert.equal(mock.received[0]?.payload.status, "settled");
			assert.equal(mock.received[0]?.payload.aborted, false);
			assert.equal(mock.received[0]?.payload.sessionId, "ses_alpha");
			assert.equal(mock.received[0]?.payload.sessionTitle, "Build Adapter");
			assert.deepEqual(mock.received[0]?.payload.sessionPath, ["Root", "Engineering", "Build Adapter"]);
			assert.equal(mock.received[0]?.payload.watchLabel, "eng-lead");
			assert.equal(mock.received[0]?.payload.watchThing, "th_near");
			assert.equal(mock.received[0]?.payload.model, "anthropic/claude-sonnet-4-5");
			assert.equal(mock.received[0]?.payload.cwd, "/workspace/roam-settle-notify");
			assert.equal(mock.received[0]?.payload.tokens, 250_000);
			assert.equal(mock.received[0]?.payload.tokensOver200k, true);
			assert.equal(mock.received[0]?.payload.handoffSuggested, true);

			// 3. Watch with empty label falls back to thing name; identical text on later turn still notifies.
			await mounted.setWatches([{ thing: "th_named", name: "Named Watch", label: "" }]);
			entries.push(makeUserEntry(5, 1, "run again", "agent"));
			const msg6 = makeAssistantMessage({ text: "Implemented the change.", tokens: 10_000 });
			entries.push(makeAssistantEntry(6, 1, msg6));
			const api3 = makeFakeApi({ conversationId: 1, taskId: 103, entries });
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 5 as EntryId,
					answer: 6 as EntryId,
					last: 6 as EntryId,
					taskId: 103 as TaskId,
				},
				api3,
				BACKGROUND_CONTEXT,
			);
			await mock.waitForCount(2);
			assert.equal(mock.received[1]?.payload.status, "settled");
			assert.equal(mock.received[1]?.payload.watchLabel, "Named Watch");
			assert.equal(mock.received[1]?.payload.watchThing, "th_named");
			assert.equal(mock.received[1]?.payload.excerpt, "Implemented the change.");

			// 4. Aborted run -> status "settled", aborted: true.
			const apiAbort = makeFakeApi({ conversationId: 1, taskId: 104, entries });
			await mounted.genHooks.onRunEnd(
				{ kind: "unanswered", reason: "aborted", taskId: 104 as TaskId },
				apiAbort,
				BACKGROUND_CONTEXT,
			);
			await mock.waitForCount(3);
			assert.equal(mock.received[2]?.payload.status, "settled");
			assert.equal(mock.received[2]?.payload.aborted, true);
			assert.equal(mock.received[2]?.payload.reason, "aborted");

			// 5. Unanswered model_error -> status "error".
			const apiErr = makeFakeApi({ conversationId: 1, taskId: 105, entries });
			await mounted.genHooks.onRunEnd(
				{ kind: "unanswered", reason: "model_error", detail: "rate limit 429", taskId: 105 as TaskId },
				apiErr,
				BACKGROUND_CONTEXT,
			);
			await mock.waitForCount(4);
			assert.equal(mock.received[3]?.payload.status, "error");
			assert.equal(mock.received[3]?.payload.reason, "model_error");

			// 6. Assistant ending with "?" -> status "question".
			entries.push(makeAssistantEntry(7, 1, makeAssistantMessage({ text: "Should I push this tag?" })));
			const apiQ = makeFakeApi({ conversationId: 1, taskId: 106, entries });
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 7 as EntryId,
					answer: 7 as EntryId,
					last: 7 as EntryId,
					taskId: 106 as TaskId,
				},
				apiQ,
				BACKGROUND_CONTEXT,
			);
			await mock.waitForCount(5);
			assert.equal(mock.received[4]?.payload.status, "question");
			assert.equal(mock.received[4]?.payload.promptKind, "question");

			await mounted.stopLive();
			assert.equal(mounted.taskGraphWatch.stopped, true);
			assert.equal(mounted.harnessWatch.stopped, true);
			assert.equal(mounted.locateReleased(), true);
		} finally {
			await mock.close();
		}
	});

	it("evaluates watch at dispatch time (placed, edited, or disabled mid-debounce) and enforces statuses filter", async () => {
		const mock = await startMockWebhook();
		try {
			const mounted = await mountFakeFacet({
				sessionId: "ses_dynamic",
				title: "Dynamic Watch",
				watches: [],
				options: {
					env: {
						PI_SETTLED_WEBHOOK_URL: mock.url,
						PI_SETTLED_WEBHOOK_KEY: "fake-key-dynamic",
					},
					allowLoopbackHttp: true,
					debounceMs: 60,
				},
			});

			const entries: EntryRecord[] = [
				makeUserEntry(1, 1, "start"),
				makeAssistantEntry(2, 1, makeAssistantMessage({ text: "Done 1." })),
			];

			// 1. Watch placed MID-DEBOUNCE counts at dispatch time!
			const api1 = makeFakeApi({ conversationId: 1, taskId: 501, entries });
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 1 as EntryId,
					answer: 2 as EntryId,
					last: 2 as EntryId,
					taskId: 501 as TaskId,
				},
				api1,
				BACKGROUND_CONTEXT,
			);
			await new Promise((r) => setTimeout(r, 15));
			await mounted.setWatches([{ thing: "th_added", label: "late-watch" }]);
			await mock.waitForCount(1);
			assert.equal(mock.received[0]?.payload.status, "settled");
			assert.equal(mock.received[0]?.payload.watchLabel, "late-watch");
			assert.equal(mock.received[0]?.payload.watchThing, "th_added");

			// 2. Watch disabled MID-DEBOUNCE suppresses dispatch!
			entries.push(makeAssistantEntry(3, 1, makeAssistantMessage({ text: "Done 2." })));
			const api2 = makeFakeApi({ conversationId: 1, taskId: 502, entries });
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 3 as EntryId,
					answer: 3 as EntryId,
					last: 3 as EntryId,
					taskId: 502 as TaskId,
				},
				api2,
				BACKGROUND_CONTEXT,
			);
			await new Promise((r) => setTimeout(r, 15));
			await mounted.setWatches([]);
			await new Promise((r) => setTimeout(r, 100));
			assert.equal(mock.received.length, 1);

			// 3. Watch edited MID-DEBOUNCE reflects updated label at dispatch time!
			await mounted.setWatches([{ thing: "th_edit", label: "before-edit" }]);
			entries.push(makeAssistantEntry(4, 1, makeAssistantMessage({ text: "Done 3." })));
			const api3 = makeFakeApi({ conversationId: 1, taskId: 503, entries });
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 4 as EntryId,
					answer: 4 as EntryId,
					last: 4 as EntryId,
					taskId: 503 as TaskId,
				},
				api3,
				BACKGROUND_CONTEXT,
			);
			await new Promise((r) => setTimeout(r, 15));
			await mounted.setWatches([{ thing: "th_edit", label: "after-edit" }]);
			await mock.waitForCount(2);
			assert.equal(mock.received[1]?.payload.watchLabel, "after-edit");

			// 4. Statuses filter: ["question", "error"] skips "settled" but delivers "error".
			await mounted.setWatches([{ thing: "th_subset", label: "errors-only", statuses: ["question", "error"] }]);
			entries.push(makeAssistantEntry(5, 1, makeAssistantMessage({ text: "Quietly settled." })));
			const api4 = makeFakeApi({ conversationId: 1, taskId: 504, entries });
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 5 as EntryId,
					answer: 5 as EntryId,
					last: 5 as EntryId,
					taskId: 504 as TaskId,
				},
				api4,
				BACKGROUND_CONTEXT,
			);
			await new Promise((r) => setTimeout(r, 100));
			assert.equal(mock.received.length, 2);

			const api5 = makeFakeApi({ conversationId: 1, taskId: 505, entries });
			await mounted.genHooks.onRunEnd(
				{ kind: "unanswered", reason: "model_error", detail: "503", taskId: 505 as TaskId },
				api5,
				BACKGROUND_CONTEXT,
			);
			await mock.waitForCount(3);
			assert.equal(mock.received[2]?.payload.status, "error");

			// 5. Statuses filter: ["settled"] still notifies settled even if an ask tool ran in the same turn.
			await mounted.setWatches([{ thing: "th_settled", label: "settled-only", statuses: ["settled"] }]);
			const api6 = makeFakeApi({ conversationId: 1, taskId: 506, entries });
			await mounted.toolHooks.afterTool(
				{
					type: "toolCall",
					id: "call_ask_filtered",
					name: agentTool(Workspace.name, "ask"),
					arguments: { question: "Proceed?" },
				},
				{ structuredOutput: { request: "req_filtered", status: "open" } },
				api6,
				BACKGROUND_CONTEXT,
			);
			entries.push(makeAssistantEntry(6, 1, makeAssistantMessage({ text: "Finished turn." })));
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 6 as EntryId,
					answer: 6 as EntryId,
					last: 6 as EntryId,
					taskId: 506 as TaskId,
				},
				api6,
				BACKGROUND_CONTEXT,
			);
			await mock.waitForCount(4);
			assert.equal(mock.received[3]?.payload.status, "settled");
			assert.equal(mock.received[3]?.payload.excerpt, "Finished turn.");

			// 6. Statuses filter: [] notifies on nothing.
			await mounted.setWatches([{ thing: "th_empty", label: "muted", statuses: [] }]);
			const api7 = makeFakeApi({ conversationId: 1, taskId: 507, entries });
			await mounted.genHooks.onRunEnd(
				{ kind: "unanswered", reason: "model_error", detail: "ignored", taskId: 507 as TaskId },
				api7,
				BACKGROUND_CONTEXT,
			);
			await new Promise((r) => setTimeout(r, 100));
			assert.equal(mock.received.length, 4);

			await mounted.stopLive();
		} finally {
			await mock.close();
		}
	});

	it("waits briefly for HeldThings on cold start for parked approvals and drops if still unknown", async () => {
		const mock = await startMockWebhook();
		try {
			// Case 1: HeldThings starts undefined and becomes populated within heldWaitMs.
			const cold = await mountFakeFacet({
				sessionId: "ses_cold_ok",
				title: "Cold Approval",
				locateAvailable: false,
				initialHolding: undefined,
				options: {
					env: {
						PI_SETTLED_WEBHOOK_URL: mock.url,
						PI_SETTLED_WEBHOOK_KEY: "fake-key-cold",
					},
					allowLoopbackHttp: true,
					debounceMs: 20,
					heldWaitMs: 500,
				},
			});

			await cold.taskGraphWatch.emit({
				tasks: {
					"90": {
						id: 90 as TaskId,
						kind: "pi.tool",
						conversationId: 1 as ConversationId,
						background: false,
						abortRequested: false,
						conversations: [],
						state: {
							status: "sleeping",
							phase: "call",
							signals: [{ signal: RequestSettled.name, key: "req_cold_1" }],
						},
					},
				},
			});

			// Populate HeldThings after debounce has already fired and post is waiting.
			await new Promise((r) => setTimeout(r, 50));
			await cold.setWatches([{ thing: "th_cold", label: "cold-watch" }]);

			await mock.waitForCount(1);
			assert.equal(mock.received[0]?.payload.status, "question");
			assert.equal(mock.received[0]?.payload.promptKind, "approval");
			assert.equal(mock.received[0]?.payload.requestId, "req_cold_1");
			assert.equal(mock.received[0]?.payload.watchLabel, "cold-watch");
			assert.equal(mock.received[0]?.payload.watchThing, "th_cold");
			// Locate unavailable -> sessionPath is [].
			assert.deepEqual(mock.received[0]?.payload.sessionPath, []);
			await cold.stopLive();

			// Case 2: HeldThings stays undefined past heldWaitMs -> does not notify.
			const stuck = await mountFakeFacet({
				sessionId: "ses_cold_timeout",
				title: "Stuck Cold",
				initialHolding: undefined,
				options: {
					env: {
						PI_SETTLED_WEBHOOK_URL: mock.url,
						PI_SETTLED_WEBHOOK_KEY: "fake-key-cold",
					},
					allowLoopbackHttp: true,
					debounceMs: 10,
					heldWaitMs: 50,
				},
			});
			await stuck.taskGraphWatch.emit({
				tasks: {
					"91": {
						id: 91 as TaskId,
						kind: "pi.tool",
						conversationId: 1 as ConversationId,
						background: false,
						abortRequested: false,
						conversations: [],
						state: {
							status: "sleeping",
							phase: "call",
							signals: [{ signal: RequestSettled.name, key: "req_cold_2" }],
						},
					},
				},
			});
			await new Promise((r) => setTimeout(r, 120));
			assert.equal(mock.received.length, 1);
			await stuck.stopLive();
		} finally {
			await mock.close();
		}
	});

	it("coalesces ask tool + same-turn onRunEnd, cancels settled on follow-up, preserves questions, and filters subagents", async () => {
		const mock = await startMockWebhook();
		try {
			const settings: SessionSettingsValue = {
				known: true,
				ended: false,
				main: "1" as ConversationKey,
				model: { provider: "xai" as never, model: "grok-4" as never, thinking: "off" },
				location: { machine: "m_1" as never, folder: "/workspace/project" as never },
				conversations: new Map([["2" as ConversationKey, { name: "scout" }]]),
			};

			const mounted = await mountFakeFacet({
				sessionId: "ses_beta",
				title: "Lead Task",
				watches: [{ thing: "th_beta", label: "beta" }],
				settings,
				options: {
					env: {
						PI_SETTLED_WEBHOOK_URL: mock.url,
						PI_SETTLED_WEBHOOK_KEY: "fake-key-beta",
					},
					allowLoopbackHttp: true,
					debounceMs: 60,
				},
			});

			// 1. Subagent conversation (id 2, named "scout") must NOT notify!
			const subEntries = [makeAssistantEntry(1, 2, makeAssistantMessage({ text: "Subagent finished." }))];
			const subApi = makeFakeApi({ conversationId: 2, taskId: 201, entries: subEntries });
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 1 as EntryId,
					answer: 1 as EntryId,
					last: 1 as EntryId,
					taskId: 201 as TaskId,
				},
				subApi,
				BACKGROUND_CONTEXT,
			);
			await new Promise((r) => setTimeout(r, 100));
			assert.equal(mock.received.length, 0);

			// 2. Queued follow-up: onRunEnd (settled) followed by beforeRequest within debounce cancels settled!
			const mainEntries: EntryRecord[] = [
				makeUserEntry(1, 1, "step 1"),
				makeAssistantEntry(2, 1, makeAssistantMessage({ text: "Step 1 done." })),
			];
			const apiSettled = makeFakeApi({ conversationId: 1, taskId: 301, entries: mainEntries });
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 1 as EntryId,
					answer: 2 as EntryId,
					last: 2 as EntryId,
					taskId: 301 as TaskId,
				},
				apiSettled,
				BACKGROUND_CONTEXT,
			);
			await new Promise((r) => setTimeout(r, 10));
			await mounted.genHooks.beforeRequest({ messages: [] }, apiSettled, BACKGROUND_CONTEXT);
			await new Promise((r) => setTimeout(r, 100));
			assert.equal(mock.received.length, 0);

			// 3. Built-in ask tool followed by model's closing request + onRunEnd coalesces into ONE question POST!
			const askCall: ToolHookCall = {
				type: "toolCall",
				id: "call_ask_1",
				name: agentTool(Workspace.name, "ask"),
				arguments: { question: "Approve migration to v2?", choices: ["Yes", "No"] },
			};
			const askResult: ToolExecutionResult = {
				structuredOutput: { request: "req_abc", status: "open" },
			};
			const apiAsk = makeFakeApi({ conversationId: 1, taskId: 302, entries: mainEntries });
			const hookReturn = await mounted.toolHooks.afterTool(askCall, askResult, apiAsk, BACKGROUND_CONTEXT);
			assert.equal(hookReturn, undefined);

			// Model immediately makes a follow-up request to write its closing sentence: MUST NOT cancel pending question!
			await mounted.genHooks.beforeRequest({ messages: [] }, apiAsk, BACKGROUND_CONTEXT);

			mainEntries.push(
				makeAssistantEntry(
					3,
					1,
					makeAssistantMessage({ text: "I asked for migration approval.", tokens: 210_000 }),
				),
			);
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 1 as EntryId,
					answer: 3 as EntryId,
					last: 3 as EntryId,
					taskId: 302 as TaskId,
				},
				apiAsk,
				BACKGROUND_CONTEXT,
			);

			await mock.waitForCount(1);
			await new Promise((r) => setTimeout(r, 100));
			assert.equal(mock.received.length, 1);
			assert.equal(mock.received[0]?.payload.status, "question");
			assert.equal(mock.received[0]?.payload.promptKind, "ask");
			assert.equal(mock.received[0]?.payload.requestId, "req_abc");
			assert.ok(mock.received[0]?.payload.excerpt.includes("Approve migration to v2?"));
			assert.equal(mock.received[0]?.payload.tokens, 210_000);
			assert.equal(mock.received[0]?.payload.handoffSuggested, true);

			// 4. Approval gate via watchTaskGraph sleeping on pi.things.request-settled.
			await mounted.taskGraphWatch.emit({
				tasks: {
					"50": {
						id: 50 as TaskId,
						kind: "pi.tool",
						conversationId: 1 as ConversationId,
						background: false,
						abortRequested: false,
						conversations: [],
						state: {
							status: "sleeping",
							phase: "call",
							signals: [{ signal: RequestSettled.name, key: "req_approval_9" }],
						},
					},
				},
			});
			// Repeated graph update with same sleeping task does NOT duplicate.
			await mounted.taskGraphWatch.emit({
				tasks: {
					"50": {
						id: 50 as TaskId,
						kind: "pi.tool",
						conversationId: 1 as ConversationId,
						background: false,
						abortRequested: false,
						conversations: [],
						state: {
							status: "sleeping",
							phase: "call",
							signals: [{ signal: RequestSettled.name, key: "req_approval_9" }],
						},
					},
				},
			});
			await mock.waitForCount(2);
			assert.equal(mock.received[1]?.payload.status, "question");
			assert.equal(mock.received[1]?.payload.promptKind, "approval");
			assert.equal(mock.received[1]?.payload.requestId, "req_approval_9");

			// 5. Approval task waking BEFORE debounce cancels pending approval notification.
			await mounted.taskGraphWatch.emit({
				tasks: {
					"51": {
						id: 51 as TaskId,
						kind: "pi.tool",
						conversationId: 1 as ConversationId,
						background: false,
						abortRequested: false,
						conversations: [],
						state: {
							status: "sleeping",
							phase: "call",
							signals: [{ signal: RequestSettled.name, key: "req_quick_approve" }],
						},
					},
				},
			});
			await mounted.taskGraphWatch.emit({ tasks: {} });
			await new Promise((r) => setTimeout(r, 100));
			assert.equal(mock.received.length, 2);

			// 6. Post-debounce ask + closing onRunEnd suppresses duplicate settled, while a reply entry lets the next turn notify settled.
			const askCall2: ToolHookCall = {
				type: "toolCall",
				id: "call_ask_2",
				name: agentTool(Workspace.name, "ask"),
				arguments: { question: "Ready to cut release?" },
			};
			const apiAsk2 = makeFakeApi({ conversationId: 1, taskId: 304, entries: mainEntries });
			await mounted.toolHooks.afterTool(
				askCall2,
				{ structuredOutput: { request: "req_post_debounce", status: "open" } },
				apiAsk2,
				BACKGROUND_CONTEXT,
			);
			await mock.waitForCount(3);
			assert.equal(mock.received[2]?.payload.status, "question");
			assert.equal(mock.received[2]?.payload.requestId, "req_post_debounce");

			mainEntries.push(makeAssistantEntry(6, 1, makeAssistantMessage({ text: "Waiting for your answer." })));
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 1 as EntryId,
					answer: 6 as EntryId,
					last: 6 as EntryId,
					taskId: 304 as TaskId,
				},
				apiAsk2,
				BACKGROUND_CONTEXT,
			);
			await new Promise((r) => setTimeout(r, 100));
			assert.equal(mock.received.length, 3);

			// User reply arrives, next turn runs and finishes -> notifies settled!
			mainEntries.push({
				id: 7 as EntryId,
				conversationId: 1 as ConversationId,
				kind: "pi.things.reply",
				model: [
					{ role: "user", content: 'Question status update (JSON): {"status":"resolved"}', timestamp: Date.now() },
				],
			} as unknown as EntryRecord);
			mainEntries.push(makeAssistantEntry(8, 1, makeAssistantMessage({ text: "Release cut complete." })));
			const apiAfterReply = makeFakeApi({ conversationId: 1, taskId: 305, entries: mainEntries });
			await mounted.genHooks.beforeRequest({ messages: [] }, apiAfterReply, BACKGROUND_CONTEXT);
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 7 as EntryId,
					answer: 8 as EntryId,
					last: 8 as EntryId,
					taskId: 305 as TaskId,
				},
				apiAfterReply,
				BACKGROUND_CONTEXT,
			);
			await mock.waitForCount(4);
			assert.equal(mock.received[3]?.payload.status, "settled");
			assert.equal(mock.received[3]?.payload.excerpt, "Release cut complete.");

			await mounted.stopLive();
		} finally {
			await mock.close();
		}
	});

	it("flushes pending notifications on WorkerRuntime.atEnd and never throws when APIs fail", async () => {
		const mock = await startMockWebhook();
		try {
			const mounted = await mountFakeFacet({
				sessionId: "ses_flush",
				title: "Urgent: Deploy",
				watches: [{ thing: "th_flush", label: "deploy" }],
				options: {
					env: {
						PI_SETTLED_WEBHOOK_URL: mock.url,
						PI_SETTLED_WEBHOOK_KEY: "fake-key-flush",
					},
					allowLoopbackHttp: true,
					debounceMs: 5000,
				},
			});

			const throwingApi = {
				conversationId: 1 as ConversationId,
				taskId: 400 as TaskId,
				models: {
					getModel: () => {
						throw new Error("boom");
					},
				},
				now: () => Date.now(),
				entry: async () => {
					throw new Error("entry failed");
				},
				entries: async () => {
					throw new Error("entries failed");
				},
			} as unknown as HookApi & RunEndApi;

			await assert.doesNotReject(() =>
				mounted.genHooks.beforeRequest({ messages: [] }, throwingApi, BACKGROUND_CONTEXT),
			);
			await assert.doesNotReject(() =>
				mounted.genHooks.onRunEnd(
					{ kind: "unanswered", reason: "turn_limit", detail: "10 turns", taskId: 400 as TaskId },
					throwingApi,
					BACKGROUND_CONTEXT,
				),
			);

			assert.equal(mock.received.length, 0);
			await mounted.runAtEnd();
			assert.equal(mock.received.length, 1);
			assert.equal(mock.received[0]?.payload.status, "error");
			assert.equal(mock.received[0]?.payload.reason, "turn_limit");

			await mounted.stopLive();
		} finally {
			await mock.close();
		}
	});

	it("notifies final completion after an approval resolves and redacts every payload field including sessionPath and watchLabel", async () => {
		const mock = await startMockWebhook();
		try {
			const secret = "fake-secret-approval-99";
			const mounted = await mountFakeFacet({
				sessionId: "ses_approval",
				title: `Task ${secret}`,
				path: ["Root", `Proj ${secret}`, `Task ${secret}`],
				watches: [{ thing: "th_app", label: `Label ${secret}` }],
				options: {
					env: {
						PI_SETTLED_WEBHOOK_URL: mock.url,
						PI_SETTLED_WEBHOOK_KEY: secret,
					},
					allowLoopbackHttp: true,
					debounceMs: 20,
				},
			});
			const entries: EntryRecord[] = [makeUserEntry(1, 1, "start", "person")];
			const api = makeFakeApi({ conversationId: 1, taskId: 401, entries });
			await mounted.genHooks.beforeRequest({ messages: [] }, api, BACKGROUND_CONTEXT);
			await mounted.taskGraphWatch.emit({
				tasks: {
					"50": {
						id: 50 as TaskId,
						kind: "pi.tool",
						conversationId: 1 as ConversationId,
						background: false,
						abortRequested: false,
						conversations: [],
						state: {
							status: "sleeping",
							phase: "call",
							signals: [{ signal: RequestSettled.name, key: "req_1" }],
						},
					},
				},
			});
			await mock.waitForCount(1);
			assert.equal(mock.received[0]?.payload.status, "question");
			await mounted.taskGraphWatch.emit({ tasks: {} });

			await mounted.genHooks.beforeRequest({ messages: [] }, api, BACKGROUND_CONTEXT);
			entries.push(
				makeAssistantEntry(
					2,
					1,
					makeAssistantMessage({ text: `Finished. https://example.invalid/one-time/abc ${secret}` }),
				),
			);
			await mounted.genHooks.onRunEnd(
				{
					kind: "answered",
					reason: "answer",
					first: 1 as EntryId,
					answer: 2 as EntryId,
					last: 2 as EntryId,
					taskId: 401 as TaskId,
				},
				api,
				BACKGROUND_CONTEXT,
			);
			await mock.waitForCount(2);
			assert.equal(mock.received[1]?.payload.status, "settled");
			const serialized = JSON.stringify(mock.received.map((r) => r.payload));
			assert.equal(serialized.includes(secret), false);
			assert.equal(serialized.includes("one-time"), false);

			const failApi = makeFakeApi({
				conversationId: 1,
				taskId: 402,
				entries: [...entries, makeUserEntry(3, 1, "again")],
			});
			await mounted.genHooks.beforeRequest({ messages: [] }, failApi, BACKGROUND_CONTEXT);
			await mounted.genHooks.onRunEnd(
				{
					kind: "unanswered",
					reason: "model_error",
					detail: "provider unavailable",
					first: 3 as EntryId,
					last: 3 as EntryId,
					taskId: 402 as TaskId,
				},
				failApi,
				BACKGROUND_CONTEXT,
			);
			await mock.waitForCount(3);
			assert.equal(mock.received[2]?.payload.status, "error");
			assert.equal(mock.received[2]?.payload.excerpt, "provider unavailable");
			await mounted.stopLive();
		} finally {
			await mock.close();
		}
	});
});
