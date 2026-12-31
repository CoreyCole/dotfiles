import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { KindName, LocateAnswer, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { EntryId, RunEnd, TaskId } from "@earendil-works/pi-roam/v1/worker";
import type { HeldThing, Holding } from "@earendil-works/pi-roam/v1/worker/harness";
import { resolveWebhookConfig } from "../config.ts";
import { LeadWatchKind, normalizeWatchStatuses, WATCH_STATUSES, type WatchStatus } from "../contract.ts";
import { createNotifyController } from "../controller.ts";
import { messages } from "../messages.ts";
import {
	buildSettlePayload,
	buildUsageSnapshot,
	classifyRunEnd,
	contextTokensFromUsage,
	EXCERPT_MAX,
	TOKEN_HANDOFF_THRESHOLD,
} from "../payload.ts";
import { redactDiagnostic, redactText } from "../redaction.ts";
import {
	buildSessionPath,
	resolveWatchLabel,
	selectNearestWatch,
	selectNearestWatchFromHolding,
	sessionTitleFromLocate,
	watchAllowsStatus,
} from "../watch.ts";
import { postSettleWebhook } from "../webhook.ts";

interface CapturedRequest {
	readonly method: string | undefined;
	readonly url: string | undefined;
	readonly authorization: string | undefined;
	readonly contentType: string | undefined;
	readonly body: string;
	readonly json: Record<string, unknown> | null;
}

async function startMockServer(
	handler?: (req: IncomingMessage, res: ServerResponse, body: string) => void | Promise<void>,
): Promise<{
	readonly url: string;
	readonly requests: CapturedRequest[];
	close(): Promise<void>;
}> {
	const requests: CapturedRequest[] = [];
	const server = createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			const body = Buffer.concat(chunks).toString("utf8");
			let json: Record<string, unknown> | null = null;
			try {
				json = JSON.parse(body) as Record<string, unknown>;
			} catch {
				json = null;
			}
			requests.push({
				method: req.method,
				url: req.url,
				authorization: req.headers.authorization,
				contentType: req.headers["content-type"],
				body,
				json,
			});
			if (handler) {
				void Promise.resolve(handler(req, res, body));
			} else {
				res.writeHead(200, { "content-type": "application/json" });
				res.end('{"ok":true}');
			}
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
	const address = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${address.port}/webhook`,
		requests,
		close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
	};
}

function makeFakeHeldWatch(input: {
	readonly thing: string;
	readonly name?: string;
	readonly label?: string;
	readonly statuses?: readonly WatchStatus[];
	readonly stateKind?: "live" | "loading" | "failed" | "ended";
	readonly granted?: readonly string[];
}): HeldThing {
	const granted = new Set(input.granted ?? ["read"]);
	return {
		thing: input.thing as ThingId,
		workspace: "ws_1" as WorkspaceId,
		depth: 0,
		kind: LeadWatchKind.name,
		implements: "" as KindName,
		granted,
		ref: {
			state: { value: { kind: input.stateKind ?? "live" } },
			granted,
			name: { value: input.name ?? "Lead watch" },
			label: { value: input.label ?? "" },
			statuses: { value: [...(input.statuses ?? WATCH_STATUSES)] },
		},
	} as unknown as HeldThing;
}

describe("resolveWebhookConfig", () => {
	it("is a complete no-op when either required env var is missing or blank", () => {
		assert.deepEqual(resolveWebhookConfig({}), { ok: false });
		assert.deepEqual(resolveWebhookConfig({ PI_SETTLED_WEBHOOK_URL: "https://hooks.example.test/x" }), {
			ok: false,
		});
		assert.deepEqual(resolveWebhookConfig({ PI_SETTLED_WEBHOOK_KEY: "fake-key-123" }), { ok: false });
		assert.deepEqual(
			resolveWebhookConfig({
				PI_SETTLED_WEBHOOK_URL: "   ",
				PI_SETTLED_WEBHOOK_KEY: "fake-key-123",
			}),
			{ ok: false },
		);
		assert.deepEqual(
			resolveWebhookConfig({
				PI_SETTLED_WEBHOOK_URL: "https://hooks.example.test/x",
				PI_SETTLED_WEBHOOK_KEY: "  ",
			}),
			{ ok: false },
		);
	});

	it("enables on HTTPS URL + key without requiring PI_SETTLED_WEBHOOK=1", () => {
		const gate = resolveWebhookConfig({
			PI_SETTLED_WEBHOOK_URL: "https://hooks.example.test/roam",
			PI_SETTLED_WEBHOOK_KEY: "fake-secret-key",
		});
		assert.equal(gate.ok, true);
		if (!gate.ok) return;
		assert.equal(gate.url, "https://hooks.example.test/roam");
		assert.equal(gate.authHeader, "Bearer fake-secret-key");
		assert.equal(gate.debug, false);
	});

	it("uses optional PI_SETTLED_WEBHOOK_AUTH over Bearer + key", () => {
		const gate = resolveWebhookConfig({
			PI_SETTLED_WEBHOOK_URL: "https://hooks.example.test/roam",
			PI_SETTLED_WEBHOOK_KEY: "fake-secret-key",
			PI_SETTLED_WEBHOOK_AUTH: "Token custom-auth-value",
			PI_SETTLED_WEBHOOK_DEBUG: "1",
		});
		assert.equal(gate.ok, true);
		if (!gate.ok) return;
		assert.equal(gate.authHeader, "Token custom-auth-value");
		assert.equal(gate.debug, true);
	});

	it("enforces HTTPS by default and allows http loopback only with explicit test injection", () => {
		const prodHttpLoopback = resolveWebhookConfig({
			PI_SETTLED_WEBHOOK_URL: "http://127.0.0.1:9999/hook",
			PI_SETTLED_WEBHOOK_KEY: "fake-key",
		});
		assert.equal(prodHttpLoopback.ok, false);

		const testHttpLoopback = resolveWebhookConfig(
			{
				PI_SETTLED_WEBHOOK_URL: "http://127.0.0.1:9999/hook",
				PI_SETTLED_WEBHOOK_KEY: "fake-key",
			},
			{ allowLoopbackHttp: true },
		);
		assert.equal(testHttpLoopback.ok, true);

		const testHttpRemote = resolveWebhookConfig(
			{
				PI_SETTLED_WEBHOOK_URL: "http://example.test/hook",
				PI_SETTLED_WEBHOOK_KEY: "fake-key",
			},
			{ allowLoopbackHttp: true },
		);
		assert.equal(testHttpRemote.ok, false);
	});
});

describe("Lead watch contract and pure helpers", () => {
	it("declares box.settle-notify.watch with override: true, no appliesOnlyBelow, and normal Roam roles", () => {
		assert.equal(LeadWatchKind.name, "box.settle-notify.watch");
		assert.equal(LeadWatchKind.info.override, true);
		assert.equal(LeadWatchKind.info.appliesOnlyBelow, false);
		assert.equal(LeadWatchKind.info.placeAtLeast, undefined);
		assert.deepEqual(LeadWatchKind.info.make, {
			atLeast: { people: "editor", agents: "editor" },
			for: "all",
		});
		assert.equal(LeadWatchKind.info.for.read, "all");
		assert.equal(LeadWatchKind.info.for.edit, "all");

		const en = messages.in(undefined);
		assert.equal(en.render(messages.message("kindTitle")), "Lead watch");
		assert.equal(en.render(messages.message("hiddenLine")), "Lead is not notified for sessions here");
		assert.ok(en.render(messages.message("tickRead")).length > 0);
		assert.ok(en.render(messages.message("tickEdit")).length > 0);
	});

	it("selects the nearest watch (list.at(-1)) and falls back to watch name when label is empty", () => {
		assert.equal(selectNearestWatch(undefined), undefined);
		assert.equal(selectNearestWatch([]), undefined);

		const farWatch = makeFakeHeldWatch({
			thing: "th_far",
			name: "Global watch",
			label: "pi-root",
			statuses: ["settled", "question", "error"],
		});
		const nearWatch = makeFakeHeldWatch({
			thing: "th_near",
			name: "Project watch",
			label: "",
			statuses: ["question", "error"],
		});

		const picked = selectNearestWatch([farWatch, nearWatch]);
		assert.deepEqual(picked, {
			thing: "th_near",
			label: "Project watch",
			statuses: ["question", "error"],
		});

		const holding = {
			things: new Map<string, readonly HeldThing[]>([[LeadWatchKind.name, [farWatch, nearWatch]]]),
		} as unknown as Holding;
		assert.deepEqual(selectNearestWatchFromHolding(holding), picked);
		assert.equal(selectNearestWatchFromHolding(undefined), undefined);
		assert.equal(selectNearestWatchFromHolding(null), undefined);

		// Non-live reference or missing read tick is treated as unavailable.
		assert.equal(selectNearestWatch([makeFakeHeldWatch({ thing: "th_dead", stateKind: "failed" })]), undefined);
		assert.equal(selectNearestWatch([makeFakeHeldWatch({ thing: "th_noread", granted: [] })]), undefined);

		// resolveWatchLabel prefers non-empty label over thing name.
		assert.equal(resolveWatchLabel("  ops  ", "Fallback"), "ops");
		assert.equal(resolveWatchLabel("   ", "Fallback"), "Fallback");
		assert.equal(resolveWatchLabel("", "   "), undefined);
	});

	it("filters statuses cleanly, including empty statuses notifying on nothing", () => {
		assert.deepEqual(normalizeWatchStatuses(["error", "settled", "error"]), ["settled", "error"]);
		assert.deepEqual(normalizeWatchStatuses([]), []);

		const allWatch = { statuses: [...WATCH_STATUSES] };
		assert.equal(watchAllowsStatus(allWatch, "settled"), true);
		assert.equal(watchAllowsStatus(allWatch, "question"), true);
		assert.equal(watchAllowsStatus(allWatch, "error"), true);

		const subsetWatch = { statuses: ["question", "error"] as const };
		assert.equal(watchAllowsStatus(subsetWatch, "settled"), false);
		assert.equal(watchAllowsStatus(subsetWatch, "question"), true);
		assert.equal(watchAllowsStatus(subsetWatch, "error"), true);

		const emptyWatch = { statuses: [] as const };
		assert.equal(watchAllowsStatus(emptyWatch, "settled"), false);
		assert.equal(watchAllowsStatus(emptyWatch, "question"), false);
		assert.equal(watchAllowsStatus(emptyWatch, "error"), false);

		assert.equal(watchAllowsStatus(undefined, "settled"), false);
	});

	it("builds sessionPath from Locate keeping Pi's root name and falling back to [] when unavailable", () => {
		assert.deepEqual(buildSessionPath(undefined), []);
		assert.deepEqual(buildSessionPath(null), []);
		assert.deepEqual(buildSessionPath({ kind: "denied" }), []);
		assert.equal(sessionTitleFromLocate({ kind: "denied" }), null);

		const located = {
			kind: "ready",
			placement: "workspace",
			path: [
				{
					workspace: "ws_root" as WorkspaceId,
					kind: "pi.root" as KindName,
					name: "Root",
					present: false,
					opensWith: null,
				},
				{
					workspace: "ws_proj" as WorkspaceId,
					kind: "pi.project" as KindName,
					name: "Payments",
					present: true,
					opensWith: null,
				},
				{
					workspace: "ws_ses" as WorkspaceId,
					kind: "pi.session" as KindName,
					name: "Fix webhook",
					present: true,
					opensWith: null,
				},
			],
			row: {
				workspace: "ws_ses" as WorkspaceId,
				kind: "pi.session" as KindName,
				name: "Fix webhook",
				present: true,
				opensWith: null,
			},
		} satisfies LocateAnswer;

		assert.deepEqual(buildSessionPath(located), ["Root", "Payments", "Fix webhook"]);
		assert.equal(sessionTitleFromLocate(located), "Fix webhook");
	});
});

describe("redaction and payload building", () => {
	it("redacts configured secrets and credential patterns BEFORE truncating and redacts sessionPath & watchLabel", () => {
		const fakeUrl = "https://hooks.secret.example/v1/ingest/abc123456";
		const fakeKey = "whk_super_secret_fake_key_9999";
		const pad = "a".repeat(EXCERPT_MAX - 10);
		// Put a secret straddling the 800-char boundary.
		const straddling = `${pad} sk-ant-api03-SECRETTOKEN1234567890abcdef`;
		const payload = buildSettlePayload({
			status: "settled",
			aborted: false,
			sessionId: "ses_1",
			sessionTitle: `Test ${fakeKey}`,
			sessionPath: ["Root", `Project ${fakeKey}`, "https://example.test/sign-in?token=abc123"],
			watchLabel: `Ops ${fakeKey}`,
			watchThing: "th_watch_1",
			conversationId: "1",
			cwd: "/workspace/app",
			provider: "anthropic",
			modelId: "claude-sonnet-4-5",
			text: straddling,
			secrets: [fakeUrl, fakeKey],
		});
		assert.ok(!payload.excerpt.includes("sk-ant-"));
		assert.ok(!payload.excerpt.includes("SECRETTOKEN"));
		assert.ok(payload.excerpt.length <= EXCERPT_MAX);
		assert.ok(!payload.sessionTitle?.includes(fakeKey));
		assert.ok(!payload.watchLabel?.includes(fakeKey));
		assert.equal(payload.sessionPath.length, 3);
		assert.equal(payload.sessionPath[0], "Root");
		assert.ok(!payload.sessionPath[1]?.includes(fakeKey));
		assert.ok(!payload.sessionPath[2]?.includes("abc123"));

		const rich = [
			`Webhook: ${fakeUrl}`,
			`Key: ${fakeKey}`,
			"Auth: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123456",
			"OpenAI: sk-proj-abcdefghijklmnop123456",
			"GitHub: ghp_1234567890abcdefghijklmnop",
			"AWS: AKIAIOSFODNN7EXAMPLE",
			"SignIn: https://pi.example.test/sign-in?token=supersecret999",
			"Device: https://auth.example.test/oauth/device?user_code=ABCD-EFGH",
			"Normal: https://github.com/org/repo/pull/42",
			"-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA1234567890\n-----END RSA PRIVATE KEY-----",
		].join("\n");
		const cleaned = redactText(rich, [fakeUrl, fakeKey]);
		assert.ok(!cleaned.includes(fakeUrl));
		assert.ok(!cleaned.includes(fakeKey));
		assert.ok(!cleaned.includes("eyJhbGciOiJIUzI1NiJ9"));
		assert.ok(!cleaned.includes("sk-proj-"));
		assert.ok(!cleaned.includes("ghp_1234567890"));
		assert.ok(!cleaned.includes("AKIAIOSFODNN7EXAMPLE"));
		assert.ok(!cleaned.includes("supersecret999"));
		assert.ok(!cleaned.includes("ABCD-EFGH"));
		assert.ok(!cleaned.includes("MIIEpAIBAAKCAQEA1234567890"));
		assert.ok(!cleaned.includes("https://github.com/org/repo/pull/42"));

		const diag = redactDiagnostic("Error posting to https://example.test/path", []);
		assert.ok(!diag.includes("https://example.test/path"));
	});

	it("builds settled payload with sessionPath, watchLabel, watchThing, and enforces >200k threshold", () => {
		const at200k = buildSettlePayload({
			status: "settled",
			aborted: false,
			sessionId: "ses_abc",
			sessionTitle: "Refactor parser",
			sessionPath: ["Root", "Core", "Refactor parser"],
			watchLabel: "core-lead",
			watchThing: "th_w1",
			conversationId: "1",
			cwd: "/workspace/repo",
			provider: "anthropic",
			modelId: "claude-opus-4-5",
			text: "Finished refactoring.\nAll tests pass.",
			usage: buildUsageSnapshot(TOKEN_HANDOFF_THRESHOLD, 1_000_000),
			reason: "answer",
			timestamp: "2026-12-28T20:00:00.000Z",
			eventId: "evt-1",
		});
		assert.equal(at200k.source, "pi-settled-webhook");
		assert.equal(at200k.platform, "pi-roam");
		assert.equal(at200k.plugin, "box.settle-notify");
		assert.equal(at200k.kind, "agent_settled");
		assert.equal(at200k.status, "settled");
		assert.equal(at200k.aborted, false);
		assert.equal(at200k.sessionId, "ses_abc");
		assert.equal(at200k.session, "ses_abc");
		assert.equal(at200k.sessionTitle, "Refactor parser");
		assert.deepEqual(at200k.sessionPath, ["Root", "Core", "Refactor parser"]);
		assert.equal(at200k.watchLabel, "core-lead");
		assert.equal(at200k.watchThing, "th_w1");
		assert.equal(at200k.model, "anthropic/claude-opus-4-5");
		assert.equal(at200k.tokens, 200_000);
		assert.equal(at200k.tokensOver200k, false);
		assert.equal(at200k.handoffSuggested, false);
		assert.equal(at200k.summary, "Finished refactoring.");
		assert.equal(at200k.excerpt, "Finished refactoring.\nAll tests pass.");
		assert.equal(at200k.snippet, at200k.excerpt);

		// Empty text default summaries reflect settled / aborted.
		const emptySettled = buildSettlePayload({
			status: "settled",
			aborted: false,
			sessionId: "ses_abc",
			sessionTitle: null,
			conversationId: "1",
			cwd: "",
			provider: null,
			modelId: null,
			text: "",
		});
		assert.equal(emptySettled.summary, "Session settled");
		assert.deepEqual(emptySettled.sessionPath, []);
		assert.equal("watchLabel" in emptySettled, false);
		assert.equal("watchThing" in emptySettled, false);

		const emptyAborted = buildSettlePayload({
			status: "settled",
			aborted: true,
			sessionId: "ses_abc",
			sessionTitle: null,
			conversationId: "1",
			cwd: "",
			provider: null,
			modelId: null,
			text: "",
		});
		assert.equal(emptyAborted.status, "settled");
		assert.equal(emptyAborted.aborted, true);
		assert.equal(emptyAborted.summary, "Session aborted");

		const over200k = buildSettlePayload({
			status: "settled",
			aborted: false,
			sessionId: "ses_abc",
			sessionTitle: "Refactor parser",
			conversationId: "1",
			cwd: "/workspace/repo",
			provider: "anthropic",
			modelId: "claude-opus-4-5",
			text: "Finished refactoring.",
			usage: buildUsageSnapshot(TOKEN_HANDOFF_THRESHOLD + 1, 1_000_000),
		});
		assert.equal(over200k.tokensOver200k, true);
		assert.equal(over200k.handoffSuggested, true);
		assert.ok(over200k.summary.startsWith("HANDOFF SUGGESTED (>200000 tokens): "));
	});

	it("classifies RunEnd outcomes accurately into settled, question, error, and aborted", () => {
		const taskId = 1 as TaskId;
		const entryId = 10 as EntryId;
		const answered: RunEnd = {
			kind: "answered",
			reason: "answer",
			first: entryId,
			answer: entryId,
			last: entryId,
			taskId,
		};

		assert.deepEqual(classifyRunEnd({ end: answered, text: "All done." }), {
			status: "settled",
			aborted: false,
			reason: "answer",
		});
		assert.deepEqual(classifyRunEnd({ end: answered, text: "Should I deploy now?" }), {
			status: "question",
			aborted: false,
			reason: "question_text",
			promptKind: "question",
		});
		assert.deepEqual(classifyRunEnd({ end: { ...answered, cut: "faulted" }, text: "Done." }), {
			status: "error",
			aborted: false,
			reason: "faulted",
		});
		assert.deepEqual(classifyRunEnd({ end: { ...answered, cut: "aborted" }, text: "Partial" }), {
			status: "settled",
			aborted: true,
			reason: "aborted",
		});
		assert.deepEqual(classifyRunEnd({ end: { kind: "unanswered", reason: "model_error", taskId }, text: "" }), {
			status: "error",
			aborted: false,
			reason: "model_error",
		});
		assert.deepEqual(classifyRunEnd({ end: { kind: "unanswered", reason: "aborted", taskId }, text: "" }), {
			status: "settled",
			aborted: true,
			reason: "aborted",
		});
		assert.equal(
			contextTokensFromUsage({
				input: 100,
				output: 50,
				cacheRead: 200,
				cacheWrite: 25,
				totalTokens: 375,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			}),
			375,
		);
	});
});

describe("webhook HTTP delivery on local 127.0.0.1 mock server", () => {
	it("posts JSON with Authorization header and never follows redirects", async () => {
		const redirectTarget = await startMockServer();
		const primary = await startMockServer((req, res) => {
			if (req.url === "/redirect") {
				res.writeHead(302, { location: redirectTarget.url });
				res.end();
				return;
			}
			res.writeHead(200, { "content-type": "application/json" });
			res.end('{"received":true}');
		});

		try {
			const payload = buildSettlePayload({
				status: "settled",
				aborted: false,
				sessionId: "ses_http",
				sessionTitle: "HTTP Test",
				sessionPath: ["Root", "HTTP Test"],
				watchLabel: "ci",
				watchThing: "th_ci",
				conversationId: "1",
				cwd: "/workspace/test",
				provider: "openai",
				modelId: "gpt-5",
				text: "Done.",
			});

			const logs: string[] = [];
			const stderr = { write: (chunk: string) => logs.push(chunk) };

			const okResult = await postSettleWebhook(primary.url, payload, "Bearer fake-token-123", {
				debug: true,
				stderr,
			});
			assert.equal(okResult.ok, true);
			assert.equal(okResult.status, 200);
			assert.equal(primary.requests.length, 1);
			assert.equal(primary.requests[0]?.method, "POST");
			assert.equal(primary.requests[0]?.authorization, "Bearer fake-token-123");
			assert.equal(primary.requests[0]?.json?.sessionId, "ses_http");
			assert.equal(primary.requests[0]?.json?.status, "settled");
			assert.deepEqual(primary.requests[0]?.json?.sessionPath, ["Root", "HTTP Test"]);
			assert.equal(primary.requests[0]?.json?.watchLabel, "ci");
			assert.equal(primary.requests[0]?.json?.watchThing, "th_ci");
			assert.equal(primary.requests[0]?.json?.platform, "pi-roam");
			assert.deepEqual(logs, ["settle-notify: POST status=200\n"]);

			const redirectUrl = primary.url.replace("/webhook", "/redirect");
			const redirectResult = await postSettleWebhook(redirectUrl, payload, "Bearer fake-token-123", {
				debug: true,
				stderr,
			});
			assert.equal(redirectResult.ok, false);
			assert.equal(redirectResult.status, 302);
			// Redirect target MUST NOT be contacted.
			assert.equal(redirectTarget.requests.length, 0);
			// Debug logs must never leak URLs or tokens.
			const joinedLogs = logs.join("");
			assert.ok(!joinedLogs.includes("127.0.0.1"));
			assert.ok(!joinedLogs.includes("fake-token-123"));
		} finally {
			await primary.close();
			await redirectTarget.close();
		}
	});

	it("handles timeouts without throwing and keeps logs free of secrets", async () => {
		const slow = await startMockServer((_req, _res) => {
			// Intentionally hang past timeout.
		});
		try {
			const payload = buildSettlePayload({
				status: "error",
				aborted: false,
				sessionId: "ses_timeout",
				sessionTitle: null,
				conversationId: "1",
				cwd: "",
				provider: null,
				modelId: null,
				text: "model failed",
			});
			const logs: string[] = [];
			const result = await postSettleWebhook(slow.url, payload, "Bearer fake-secret-xyz", {
				timeoutMs: 80,
				debug: true,
				stderr: { write: (chunk) => logs.push(chunk) },
			});
			assert.equal(result.ok, false);
			assert.equal(result.status, null);
			assert.deepEqual(logs, ["settle-notify: POST failed\n"]);
		} finally {
			await slow.close();
		}
	});

	it("controller cancels pending settled on cancelPendingSettled but preserves error and question", async () => {
		const sent: string[] = [];
		const timers = new Map<number, () => void>();
		let nextTimer = 1;
		const controller = createNotifyController({
			debounceMs: 500,
			setTimer: (cb) => {
				const id = nextTimer++;
				timers.set(id, cb);
				return id;
			},
			clearTimer: (id) => {
				timers.delete(id as number);
			},
			post: async (payload) => {
				sent.push(`${payload.status}:${payload.excerpt}`);
			},
		});

		const base = {
			aborted: false,
			sessionId: "ses_1",
			sessionTitle: null,
			conversationId: "1",
			cwd: "",
			provider: null,
			modelId: null,
		};

		controller.schedule({
			conversationId: "1",
			dedupeKey: "run:1:1",
			payload: buildSettlePayload({ ...base, status: "settled", text: "first" }),
		});
		assert.equal(controller.cancelPendingSettled("1"), true);
		assert.equal(timers.size, 0);

		controller.schedule({
			conversationId: "1",
			dedupeKey: "run:1:2",
			payload: buildSettlePayload({ ...base, status: "error", text: "boom" }),
		});
		// Must NOT cancel errors.
		assert.equal(controller.cancelPendingSettled("1"), false);
		await controller.flush();
		assert.deepEqual(sent, ["error:boom"]);
	});

	it("controller does not fire onDispatched when post returns false (suppressed at dispatch time)", async () => {
		let dispatched = 0;
		const controller = createNotifyController({
			debounceMs: 10,
			post: async () => false,
		});
		controller.schedule({
			conversationId: "1",
			dedupeKey: "q:1",
			payload: buildSettlePayload({
				status: "question",
				aborted: false,
				sessionId: "ses_1",
				sessionTitle: null,
				conversationId: "1",
				cwd: "",
				provider: null,
				modelId: null,
				text: "Continue?",
			}),
			onDispatched: () => {
				dispatched += 1;
			},
		});
		await controller.flush();
		assert.equal(dispatched, 0);
	});
});
