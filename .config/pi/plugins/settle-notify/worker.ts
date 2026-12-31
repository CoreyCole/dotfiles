// Worker facet for `box.settle-notify`.
// Holds `box.settle-notify.watch` via `thingHarness` and decides whether a session is watched from
// `HeldThings` at dispatch time (waiting briefly if `HeldThings` is still `undefined` on cold start).
// Holds `Locate` via `self.open` to include `sessionPath` (released on cleanup).
// Event-driven: hooks into Durable GenerationTask / ToolTask and watches the task graph for
// RequestSettled approval sleeps. Never polls, never throws into Roam hooks, and becomes a
// complete no-op if PI_SETTLED_WEBHOOK_URL or PI_SETTLED_WEBHOOK_KEY is missing or blank.

import {
	agentTool,
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	type FacetHost,
	Locate,
	type LocateAnswer,
	NOT_ASKED,
	type PiRoamPrincipal,
	until,
	untilAborted,
	Workspace,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationKey,
	INPUT_ENTRY,
	inputAuthor,
	type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness";
import {
	type AssistantMessage,
	type ConversationId,
	defineExtension,
	type EntryRecord,
	type Extension,
	GenerationTask,
	type HookApi,
	hook,
	type Models,
	RequestSettled,
	type RunEnd,
	type RunEndApi,
	type TaskGraph,
	type TaskGraphWatch,
	type ToolExecutionResult,
	type ToolHookCall,
	ToolTask,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	HeldThings,
	type Holding,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	type SessionSettings as SessionSettingsValue,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { resolveWebhookConfig, runtimeWebhookEnv, type WebhookEnv } from "./config.ts";
import { LeadWatchKind } from "./contract.ts";
import { createNotifyController, DEBOUNCE_MS, SHUTDOWN_FLUSH_MS } from "./controller.ts";
import type { SettleWebhookPayload } from "./payload.ts";
import {
	buildSettlePayload,
	buildUsageSnapshot,
	classifyRunEnd,
	contextTokensFromUsage,
	extractAssistantText,
	firstLine,
	formatModelName,
	SUMMARY_MAX,
	TOKEN_HANDOFF_THRESHOLD,
	truncateText,
	type UsageSnapshot,
	usageFlags,
} from "./payload.ts";
import { settleNotifyPlugin } from "./plugin.ts";
import { redactDiagnostic, redactText } from "./redaction.ts";
import {
	buildSessionPath,
	resolveNearestWatchFromHolding,
	selectNearestWatchFromHolding,
	sessionTitleFromLocate,
	watchAllowsStatus,
} from "./watch.ts";
import { postSettleWebhook, WEBHOOK_TIMEOUT_MS } from "./webhook.ts";

const ASK_TOOL_NAME = agentTool(Workspace.name, "ask");
const ASK_ELEVATION_TOOL_NAME = agentTool(Workspace.name, "ask-elevation");
const REQUEST_TOOL_NAME = agentTool(Workspace.name, "request");

const ENTRY_SCAN_LIMIT = 25;
const INITIAL_ENTRY_SCAN_LIMIT = 50;
export const DEFAULT_HELD_WAIT_MS = 3000;

interface CachedAssistant {
	readonly message: AssistantMessage;
	readonly taskId: string;
}

interface TurnQuestion {
	readonly requestId: string | undefined;
	readonly dedupeKey: string;
	readonly afterEntryId: number;
	sent: boolean;
}

export interface SettleNotifyRuntimeOptions {
	readonly env?: WebhookEnv;
	readonly allowLoopbackHttp?: boolean;
	readonly fetchImpl?: typeof fetch;
	readonly debounceMs?: number;
	readonly timeoutMs?: number;
	readonly shutdownFlushMs?: number;
	readonly heldWaitMs?: number;
	readonly setTimer?: (callback: () => void, ms: number) => unknown;
	readonly clearTimer?: (handle: unknown) => void;
	readonly now?: () => number;
	readonly randomId?: () => string;
	readonly stderr?: { write(chunk: string): void };
}

export interface SettleNotifyWorkerDeps extends SettleNotifyRuntimeOptions {
	readonly sessionId: string;
	readonly getSessionTitle: () => string | null;
	readonly getSessionPath: () => readonly string[];
	readonly getHeldThings: () => Holding | undefined | null;
	readonly waitForHeldThings?: (context: Context) => Promise<Holding | undefined | null>;
	readonly getSettings: () => SessionSettingsValue | undefined | null;
	readonly getHarness: () => OpenHarness | undefined;
	readonly onBusyChange?: (busy: boolean) => void;
}

export interface SettleNotifyWorkerHandle {
	readonly enabled: boolean;
	readonly extension: Extension | undefined;
	handleTaskGraph(graph: TaskGraph, context?: Context): Promise<void>;
	flush(timeoutMs?: number): Promise<void>;
	dispose(): void;
}

function safeSessionTitle(getSessionTitle: () => string | null): string | null {
	try {
		const raw = getSessionTitle();
		const trimmed = raw?.trim() ?? "";
		return trimmed.length > 0 ? trimmed : null;
	} catch {
		return null;
	}
}

function safeSessionPath(getSessionPath: () => readonly string[]): readonly string[] {
	try {
		const path = getSessionPath();
		return Array.isArray(path) ? path : [];
	} catch {
		return [];
	}
}

function sanitizePayload(payload: SettleWebhookPayload, secrets: readonly string[]): SettleWebhookPayload {
	return Object.fromEntries(
		Object.entries(payload).map(([key, value]) => {
			if (typeof value === "string") {
				return [key, redactDiagnostic(value, secrets)];
			}
			if (Array.isArray(value)) {
				return [key, value.map((item) => (typeof item === "string" ? redactDiagnostic(item, secrets) : item))];
			}
			return [key, value];
		}),
	) as unknown as SettleWebhookPayload;
}

function isUserOrReplyEntry(entry: EntryRecord): boolean {
	if (entry.kind === INPUT_ENTRY) return true;
	if (entry.kind === "pi.things.reply" || entry.kind === "pi.things.request-status") return true;
	if (entry.kind === "pi.user") return true;
	return inputAuthor(entry) !== undefined;
}

function lastAssistantMessage(entry: EntryRecord | undefined): AssistantMessage | undefined {
	const messages = entry?.model;
	if (!Array.isArray(messages)) return undefined;
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const msg = messages[i];
		if (msg && typeof msg === "object" && msg.role === "assistant") {
			return msg;
		}
	}
	return undefined;
}

function settingsModelFor(
	settings: SessionSettingsValue | undefined | null,
	convKey: ConversationKey,
): ModelChoice | null {
	if (!settings || !settings.known) return null;
	const own = settings.conversations.get(convKey)?.model;
	if (own !== undefined) return own;
	return settings.model;
}

function lookupContextWindow(
	models: Models | undefined,
	provider: string | null,
	modelId: string | null,
	fallbackChoice: ModelChoice | null,
): number | null {
	if (!models) return null;
	try {
		if (provider && modelId) {
			const direct = models.getModel(provider, modelId);
			if (typeof direct?.contextWindow === "number" && direct.contextWindow > 0) {
				return direct.contextWindow;
			}
		}
		if (fallbackChoice) {
			const fromChoice = models.getModel(fallbackChoice.provider, fallbackChoice.model);
			if (typeof fromChoice?.contextWindow === "number" && fromChoice.contextWindow > 0) {
				return fromChoice.contextWindow;
			}
		}
	} catch {
		// Ignore model lookup failures.
	}
	return null;
}

function extractRequestReceipt(result: ToolExecutionResult): {
	readonly requestId?: string;
	readonly status?: string;
} {
	const output = result.structuredOutput;
	if (!output || typeof output !== "object" || Array.isArray(output)) return {};
	const record = output as Record<string, unknown>;
	const requestId = typeof record.request === "string" && record.request.trim() ? record.request.trim() : undefined;
	const status = typeof record.status === "string" ? record.status : undefined;
	return { requestId, status };
}

function questionTextFromToolCall(call: ToolHookCall): {
	readonly text: string;
	readonly reason: string;
} {
	const args = call.arguments as Record<string, unknown>;
	if (call.name === ASK_TOOL_NAME) {
		const question = typeof args.question === "string" ? args.question.trim() : "";
		const why = typeof args.why === "string" ? args.why.trim() : "";
		const choices = Array.isArray(args.choices)
			? args.choices
					.map((item) => {
						if (typeof item === "string") return item.trim();
						if (item && typeof item === "object" && typeof (item as { label?: unknown }).label === "string") {
							return (item as { label: string }).label.trim();
						}
						return "";
					})
					.filter((item) => item.length > 0)
			: [];
		const base = question || why || "Waiting on a question.";
		const withChoices = choices.length > 0 ? `${base}\nChoices: ${choices.join(", ")}` : base;
		return { text: withChoices, reason: "ask" };
	}
	if (call.name === ASK_ELEVATION_TOOL_NAME) {
		const why = typeof args.why === "string" ? args.why.trim() : "";
		return {
			text: why ? `Elevation requested: ${why}` : "Elevation requested.",
			reason: "ask_elevation",
		};
	}
	const kind = typeof args.kind === "string" ? args.kind.trim() : "";
	const why = typeof args.why === "string" ? args.why.trim() : "";
	const prefix = kind ? `Request (${kind})` : "Request";
	return {
		text: why ? `${prefix}: ${why}` : `${prefix} submitted.`,
		reason: "request",
	};
}

/**
 * Builds the worker hooks and task-graph watcher for one session.
 * Returns `{ enabled: false, extension: undefined }` when required webhook env vars are absent.
 */
export function createSettleNotifyWorker(deps: SettleNotifyWorkerDeps): SettleNotifyWorkerHandle {
	const env = deps.env ?? runtimeWebhookEnv();
	const gate = resolveWebhookConfig(env, { allowLoopbackHttp: deps.allowLoopbackHttp });
	if (!gate.ok) {
		return {
			enabled: false,
			extension: undefined,
			handleTaskGraph: async () => {},
			flush: async () => {},
			dispose: () => {},
		};
	}
	const webhook = gate;

	const stderr = deps.stderr ?? process.stderr;
	const nowFn = deps.now ?? Date.now;
	const heldWaitMs = deps.heldWaitMs ?? DEFAULT_HELD_WAIT_MS;
	const disposeController = new AbortController();
	const lastScannedEntryByConv = new Map<ConversationKey, number>();
	const lastAssistantByConv = new Map<ConversationKey, CachedAssistant>();
	const lastKnownUsageByConv = new Map<ConversationKey, UsageSnapshot>();
	const pendingQuestionInTurn = new Map<ConversationKey, TurnQuestion>();
	const requestEpoch = new Map<ConversationKey, number>();
	const activeApprovals = new Map<string, { readonly convKey: ConversationKey; readonly requestId: string }>();

	async function resolveHoldingForDispatch(context: Context): Promise<Holding | undefined | null> {
		const current = deps.getHeldThings();
		if (current !== undefined) return current;
		if (!deps.waitForHeldThings) return undefined;
		try {
			return await deps.waitForHeldThings(context);
		} catch {
			return deps.getHeldThings();
		}
	}

	const controller = createNotifyController({
		debounceMs: deps.debounceMs ?? DEBOUNCE_MS,
		setTimer: deps.setTimer,
		clearTimer: deps.clearTimer,
		onBusyChange: deps.onBusyChange,
		post: async (payload, onSent) => {
			if (disposeController.signal.aborted) return false;
			const waitSignal = AbortSignal.any([disposeController.signal, AbortSignal.timeout(heldWaitMs)]);
			const waitCtx = withAbortSignal(waitSignal, BACKGROUND_CONTEXT);
			const holding = await resolveHoldingForDispatch(waitCtx);
			if (holding === undefined || holding === null) return false;

			const watch = await resolveNearestWatchFromHolding(holding, waitCtx);
			if (!watchAllowsStatus(watch, payload.status) || watch === undefined) return false;

			const latestTitle = safeSessionTitle(deps.getSessionTitle);
			const latestPath = safeSessionPath(deps.getSessionPath);
			const enriched: SettleWebhookPayload = {
				...payload,
				sessionTitle: latestTitle ?? payload.sessionTitle,
				sessionPath: latestPath.length > 0 ? latestPath : payload.sessionPath,
				...(watch.label !== undefined ? { watchLabel: watch.label } : {}),
				watchThing: watch.thing,
			};
			const sanitized = sanitizePayload(enriched, webhook.secrets);
			onSent();
			await postSettleWebhook(webhook.url, sanitized, webhook.authHeader, {
				fetchImpl: deps.fetchImpl,
				timeoutMs: deps.timeoutMs ?? WEBHOOK_TIMEOUT_MS,
				debug: webhook.debug,
				stderr,
			});
			return true;
		},
	});

	async function isTopLevel(convId: ConversationId, context?: Context): Promise<boolean> {
		const key = conversationKey(convId);
		const settings = deps.getSettings();
		if (settings?.known === true) {
			if (key === settings.main) return true;
			const own = settings.conversations.get(key);
			if (own?.name !== undefined) return false;
		}
		const open = deps.getHarness();
		if (open && !open.closing && context) {
			try {
				const record = await open.durable.commit((tx) => tx.conversation(convId), context);
				if (record !== undefined) return record.owner === undefined;
			} catch {
				// Fall back to settings check if commit fails or harness is closing.
			}
		}
		if (settings?.known === true) {
			return settings.conversations.get(key)?.name === undefined;
		}
		return true;
	}

	function resolveCwd(convKey: ConversationKey): string {
		try {
			const fromLocations = deps.getHarness()?.locations.value[convKey]?.folder;
			if (typeof fromLocations === "string" && fromLocations.length > 0) return fromLocations;
		} catch {
			// Ignore locations lookup errors.
		}
		const settings = deps.getSettings();
		if (settings?.known === true) {
			const ownLoc = settings.conversations.get(convKey)?.location?.folder;
			if (typeof ownLoc === "string" && ownLoc.length > 0) return ownLoc;
			const sessionLoc = settings.location?.folder;
			if (typeof sessionLoc === "string" && sessionLoc.length > 0) return sessionLoc;
		}
		return "";
	}

	async function scanConversationEntries(
		api: Pick<RunEndApi, "conversationId" | "entries">,
		context: Context,
	): Promise<readonly EntryRecord[]> {
		const convKey = conversationKey(api.conversationId);
		const prevScanned = lastScannedEntryByConv.get(convKey);
		const limit = prevScanned === undefined ? INITIAL_ENTRY_SCAN_LIMIT : ENTRY_SCAN_LIMIT;
		let items: readonly EntryRecord[] = [];
		try {
			let page = await api.entries({ order: "descending" }, limit, undefined, context);
			items = page.items;
			if (prevScanned !== undefined) {
				const collected = [...items];
				while (
					page.next !== undefined &&
					page.items.length > 0 &&
					Number(page.items[page.items.length - 1]?.id) > prevScanned
				) {
					page = await api.entries({ order: "descending" }, limit, page.next, context);
					collected.push(...page.items);
				}
				items = collected;
			}
		} catch {
			return [];
		}
		if (items.length === 0) return items;

		const baseline = prevScanned ?? 0;
		const unseen = items.filter((entry) => Number(entry.id) > baseline).sort((a, b) => Number(a.id) - Number(b.id));

		let maxId = baseline;
		for (const entry of items) {
			const numericId = Number(entry.id);
			if (numericId > maxId) maxId = numericId;
		}
		lastScannedEntryByConv.set(convKey, maxId);

		const activeTurnQuestion = pendingQuestionInTurn.get(convKey);
		for (const entry of unseen) {
			const numericId = Number(entry.id);
			if (activeTurnQuestion && numericId > activeTurnQuestion.afterEntryId && isUserOrReplyEntry(entry)) {
				pendingQuestionInTurn.delete(convKey);
			}
		}

		return items.slice(0, limit);
	}

	function resolveModelAndUsage(
		convKey: ConversationKey,
		assistant: AssistantMessage | undefined,
		recentEntries: readonly EntryRecord[],
		models: Models | undefined,
	): {
		readonly provider: string | null;
		readonly modelId: string | null;
		readonly usage: UsageSnapshot;
	} {
		const choice = settingsModelFor(deps.getSettings(), convKey);
		const provider = assistant?.provider?.trim() || choice?.provider || null;
		const modelId = assistant?.model?.trim() || choice?.model || null;
		const contextWindow = lookupContextWindow(models, provider, modelId, choice);

		let tokens = contextTokensFromUsage(assistant?.usage);
		if (tokens === null) {
			for (const entry of recentEntries) {
				const candidate = lastAssistantMessage(entry);
				const measured = contextTokensFromUsage(candidate?.usage);
				if (measured !== null) {
					tokens = measured;
					break;
				}
			}
		}

		const usage =
			tokens !== null
				? buildUsageSnapshot(tokens, contextWindow)
				: (lastKnownUsageByConv.get(convKey) ?? buildUsageSnapshot(null, contextWindow));
		if (usage.tokens !== null) {
			lastKnownUsageByConv.set(convKey, usage);
		}
		return { provider, modelId, usage };
	}

	const generationHooks = hook(GenerationTask, {
		beforeRequest: async (_request, api: HookApi, context: Context) => {
			try {
				const convKey = conversationKey(api.conversationId);
				requestEpoch.set(convKey, (requestEpoch.get(convKey) ?? 0) + 1);
				// Cancel a pending settled notification on queued follow-up, but never cancel questions or errors.
				controller.cancelPendingSettled(convKey);
				if (!(await isTopLevel(api.conversationId, context))) return undefined;
				await scanConversationEntries(api, context);
			} catch {
				// Never throw into Roam hooks.
			}
			return undefined;
		},

		afterResponse: (message: AssistantMessage, api: HookApi) => {
			try {
				const convKey = conversationKey(api.conversationId);
				lastAssistantByConv.set(convKey, { message, taskId: String(api.taskId) });
				const tokens = contextTokensFromUsage(message.usage);
				if (tokens !== null) {
					const choice = settingsModelFor(deps.getSettings(), convKey);
					const contextWindow = lookupContextWindow(api.models, message.provider, message.model, choice);
					lastKnownUsageByConv.set(convKey, buildUsageSnapshot(tokens, contextWindow));
				}
			} catch {
				// Never throw into Roam hooks.
			}
		},

		onRunEnd: async (end: RunEnd, api: RunEndApi, context: Context) => {
			try {
				const convKey = conversationKey(api.conversationId);
				const runDedupeKey = `run:${convKey}:${String(end.taskId)}`;
				if (controller.hasSeen(runDedupeKey)) return;
				const epoch = requestEpoch.get(convKey) ?? 0;
				if (!(await isTopLevel(api.conversationId, context))) return;

				const recentEntries = await scanConversationEntries(api, context);

				let assistant: AssistantMessage | undefined;
				if (end.kind === "answered") {
					try {
						const answerEntry = await api.entry(end.answer, context);
						assistant = lastAssistantMessage(answerEntry);
					} catch {
						// Fall back to recent entries below.
					}
				}
				if (assistant === undefined) {
					for (const entry of recentEntries) {
						// Never report a previous run's message as this run's result.
						if (end.first === undefined || Number(entry.id) < Number(end.first)) continue;
						if (end.last !== undefined && Number(entry.id) > Number(end.last)) continue;
						const candidate = lastAssistantMessage(entry);
						if (candidate !== undefined) {
							assistant = candidate;
							break;
						}
					}
				}

				const cached = lastAssistantByConv.get(convKey);
				const cachedForThisRun = cached?.taskId === String(end.taskId) ? cached.message : undefined;
				if (assistant === undefined && cachedForThisRun !== undefined) {
					assistant = cachedForThisRun;
				}
				if (cached?.taskId === String(end.taskId)) {
					lastAssistantByConv.delete(convKey);
				}

				const assistantText = extractAssistantText(assistant?.content);
				const errorMessage =
					(end.kind === "unanswered" ? end.detail : undefined) ??
					cachedForThisRun?.errorMessage ??
					assistant?.errorMessage;
				const stopReason = cachedForThisRun?.stopReason ?? assistant?.stopReason;
				let text = assistantText || (errorMessage?.trim() ?? "");

				const classified = classifyRunEnd({
					end,
					stopReason,
					errorMessage,
					text,
				});

				if (classified.status === "error") {
					text = errorMessage?.trim() || assistantText || `Session error: ${classified.reason ?? "unknown"}`;
				}

				const turnQuestion = pendingQuestionInTurn.get(convKey);
				pendingQuestionInTurn.delete(convKey);

				const { provider, modelId, usage } = resolveModelAndUsage(convKey, assistant, recentEntries, api.models);
				const sessionTitle = safeSessionTitle(deps.getSessionTitle);
				const sessionPath = safeSessionPath(deps.getSessionPath);
				const cwd = resolveCwd(convKey);

				// Coalesce an ask/approval from this same turn with the turn's non-error end into one question notice,
				// unless the active watch is known to filter out `question` notifications.
				if (classified.status !== "error" && turnQuestion !== undefined) {
					const holding = deps.getHeldThings();
					const questionAllowed =
						holding === undefined || watchAllowsStatus(selectNearestWatchFromHolding(holding), "question");
					if (questionAllowed) {
						const flags = usageFlags(usage);
						const coalescedSummary = flags.handoffSuggested
							? truncateText(
									`HANDOFF SUGGESTED (>${TOKEN_HANDOFF_THRESHOLD} tokens): ${firstLine(redactText(text, webhook.secrets)) || "Waiting on question"}`,
									SUMMARY_MAX,
								)
							: undefined;
						const coalesced = controller.coalescePendingQuestion(convKey, {
							sessionTitle,
							sessionPath,
							cwd,
							model: formatModelName(provider, modelId),
							provider,
							modelId,
							tokens: flags.tokens,
							contextWindow: flags.contextWindow,
							percent: flags.percent,
							tokensOver200k: flags.tokensOver200k,
							handoffSuggested: flags.handoffSuggested,
							summary: coalescedSummary,
						});
						if (coalesced) {
							controller.markSeen(runDedupeKey);
							return;
						}
					}
					// Question for this same turn already dispatched while the model wrote its closing sentence.
					if (turnQuestion.sent && !classified.aborted) {
						controller.markSeen(runDedupeKey);
						return;
					}
				}

				const payload = buildSettlePayload({
					status: classified.status,
					aborted: classified.aborted,
					sessionId: deps.sessionId,
					sessionTitle,
					sessionPath,
					conversationId: convKey,
					cwd,
					provider,
					modelId,
					text,
					usage,
					reason: classified.reason,
					promptKind: classified.promptKind,
					secrets: webhook.secrets,
					timestamp: new Date(nowFn()).toISOString(),
					eventId: deps.randomId?.(),
				});

				if (classified.status === "settled" && (requestEpoch.get(convKey) ?? 0) !== epoch) {
					controller.markSeen(runDedupeKey);
					return;
				}
				controller.schedule({
					conversationId: convKey,
					dedupeKey: runDedupeKey,
					payload,
				});
			} catch {
				// Never throw into Roam hooks.
			}
		},
	});

	const toolHooks = hook(ToolTask, {
		afterTool: async (call: ToolHookCall, result: ToolExecutionResult, api: HookApi, context: Context) => {
			try {
				if (
					call.name !== ASK_TOOL_NAME &&
					call.name !== ASK_ELEVATION_TOOL_NAME &&
					call.name !== REQUEST_TOOL_NAME
				) {
					return undefined;
				}
				if (result.isError === true) return undefined;
				const { requestId, status } = extractRequestReceipt(result);
				if (status !== undefined && status !== "open") return undefined;
				if (!(await isTopLevel(api.conversationId, context))) return undefined;

				const convKey = conversationKey(api.conversationId);
				const recentEntries = await scanConversationEntries(api, context);

				const dedupeKey = requestId
					? `request:${convKey}:${requestId}`
					: `tool:${convKey}:${String(api.taskId)}:${call.id}`;
				if (controller.hasSeen(dedupeKey)) return undefined;

				const { text, reason } = questionTextFromToolCall(call);
				const cachedAssistant = lastAssistantByConv.get(convKey)?.message;
				const { provider, modelId, usage } = resolveModelAndUsage(
					convKey,
					cachedAssistant,
					recentEntries,
					api.models,
				);

				const turnQuestion: TurnQuestion = {
					requestId,
					dedupeKey,
					afterEntryId: lastScannedEntryByConv.get(convKey) ?? 0,
					sent: false,
				};
				pendingQuestionInTurn.set(convKey, turnQuestion);

				const payload = buildSettlePayload({
					status: "question",
					aborted: false,
					sessionId: deps.sessionId,
					sessionTitle: safeSessionTitle(deps.getSessionTitle),
					sessionPath: safeSessionPath(deps.getSessionPath),
					conversationId: convKey,
					cwd: resolveCwd(convKey),
					provider,
					modelId,
					text,
					usage,
					reason,
					requestId,
					promptKind: "ask",
					secrets: webhook.secrets,
					timestamp: new Date(nowFn()).toISOString(),
					eventId: deps.randomId?.(),
				});

				controller.schedule({
					conversationId: convKey,
					dedupeKey,
					payload,
					onDispatched: () => {
						turnQuestion.sent = true;
					},
				});
			} catch {
				// Never throw into Roam hooks.
			}
			// Tool hooks must always return undefined so agent behavior is never altered.
			return undefined;
		},
	});

	const extension = defineExtension({
		name: settleNotifyPlugin.id("hooks"),
		hooks: [generationHooks, toolHooks],
	});

	async function handleTaskGraph(graph: TaskGraph, context?: Context): Promise<void> {
		try {
			const current = new Map<
				string,
				{
					readonly convId: ConversationId;
					readonly convKey: ConversationKey;
					readonly requestId: string;
				}
			>();

			for (const node of Object.values(graph.tasks)) {
				if (node.state.status !== "sleeping" || !Array.isArray(node.state.signals)) continue;
				for (const sig of node.state.signals) {
					if (sig.signal !== RequestSettled.name) continue;
					const convKey = conversationKey(node.conversationId);
					const key = `approval:${convKey}:${String(node.id)}:${sig.key}`;
					current.set(key, {
						convId: node.conversationId,
						convKey,
						requestId: sig.key,
					});
				}
			}

			for (const [key, prev] of [...activeApprovals.entries()]) {
				if (!current.has(key)) {
					activeApprovals.delete(key);
					controller.cancelPendingRequest(prev.convKey, prev.requestId);
					const question = pendingQuestionInTurn.get(prev.convKey);
					if (question?.dedupeKey === key) pendingQuestionInTurn.delete(prev.convKey);
				}
			}

			for (const [key, entry] of current.entries()) {
				if (activeApprovals.has(key)) continue;
				activeApprovals.set(key, { convKey: entry.convKey, requestId: entry.requestId });

				if (controller.hasSeen(key) || controller.hasSeen(`request:${entry.convKey}:${entry.requestId}`)) {
					continue;
				}
				if (!(await isTopLevel(entry.convId, context))) continue;

				const cachedAssistant = lastAssistantByConv.get(entry.convKey)?.message;
				const choice = settingsModelFor(deps.getSettings(), entry.convKey);
				const provider = cachedAssistant?.provider?.trim() || choice?.provider || null;
				const modelId = cachedAssistant?.model?.trim() || choice?.model || null;
				const usage = lastKnownUsageByConv.get(entry.convKey) ?? buildUsageSnapshot(null, null);

				const turnQuestion: TurnQuestion = {
					requestId: entry.requestId,
					dedupeKey: key,
					afterEntryId: lastScannedEntryByConv.get(entry.convKey) ?? 0,
					sent: false,
				};
				pendingQuestionInTurn.set(entry.convKey, turnQuestion);

				const payload = buildSettlePayload({
					status: "question",
					aborted: false,
					sessionId: deps.sessionId,
					sessionTitle: safeSessionTitle(deps.getSessionTitle),
					sessionPath: safeSessionPath(deps.getSessionPath),
					conversationId: entry.convKey,
					cwd: resolveCwd(entry.convKey),
					provider,
					modelId,
					text: "Waiting on approval for a parked tool call.",
					usage,
					reason: "approval",
					requestId: entry.requestId,
					promptKind: "approval",
					secrets: webhook.secrets,
					timestamp: new Date(nowFn()).toISOString(),
					eventId: deps.randomId?.(),
				});

				controller.schedule({
					conversationId: entry.convKey,
					dedupeKey: key,
					payload,
					onDispatched: () => {
						turnQuestion.sent = true;
					},
				});
			}
		} catch {
			// Task graph handling must never crash the worker.
		}
	}

	return {
		enabled: true,
		extension,
		handleTaskGraph,
		flush: (timeoutMs) => controller.flush(timeoutMs ?? deps.shutdownFlushMs ?? SHUTDOWN_FLUSH_MS),
		dispose: () => {
			disposeController.abort(new Error("disposed"));
			activeApprovals.clear();
			pendingQuestionInTurn.clear();
			lastAssistantByConv.clear();
			controller.dispose();
		},
	};
}

/**
 * Registers the `box.settle-notify` worker facet on `host`.
 * Exported separately so tests can exercise the real facet wiring with fake registries.
 */
export function registerSettleNotifyFacet(
	host: FacetHost<PiRoamPrincipal>,
	options: SettleNotifyRuntimeOptions = {},
): void {
	const gate = resolveWebhookConfig(options.env ?? runtimeWebhookEnv(), {
		allowLoopbackHttp: options.allowLoopbackHttp,
	});
	// Complete no-op when required environment variables are missing or blank.
	if (!gate.ok) return;

	contribute(host, settleNotifyPlugin.id("watcher"), (self) => {
		thingHarness(self, LeadWatchKind, () => ({}));

		const runtime = self.registry(WorkerRuntime);
		const settings = self.registry(SessionSettings);
		const harnesses = self.registry(SessionHarness);
		const held = self.registry(HeldThings);
		const busy = self.writable(0);
		let closed = false;

		const where = self.open(
			async (context) => {
				try {
					return await runtime.value.host.hold(
						Locate,
						{ ...NOT_ASKED, workspace: runtime.value.session },
						context,
					);
				} catch {
					return undefined;
				}
			},
			(located) => {
				try {
					located?.release();
				} catch {
					// Ignore release failures on cleanup.
				}
			},
		);

		function readLocated(): LocateAnswer | undefined {
			try {
				const ref = where.value;
				if (!ref || ref.state.value.kind !== "live") return undefined;
				return ref.located.value;
			} catch {
				return undefined;
			}
		}

		const worker = createSettleNotifyWorker({
			...options,
			sessionId: runtime.value.session,
			getSessionTitle: () =>
				sessionTitleFromLocate(readLocated()) ?? harnesses.value?.objects?.here.info.value.name ?? null,
			getSessionPath: () => buildSessionPath(readLocated()),
			getHeldThings: () => held.value,
			waitForHeldThings: async (context) => {
				if (held.value !== undefined) return held.value;
				try {
					return await until(held, (value) => value !== undefined, context);
				} catch {
					return held.value;
				}
			},
			getSettings: () => settings.value,
			getHarness: () => harnesses.value,
			onBusyChange: (isBusy) => {
				if (closed) return;
				try {
					busy.set(isBusy ? 1 : 0);
				} catch {
					// Ignore writes after object end.
				}
			},
		});

		if (!worker.enabled || worker.extension === undefined) return;

		self.contribute(WorkerBusy, busy);
		self.contribute(HarnessPlugins, [worker.extension]);

		const flushTimeout = options.shutdownFlushMs ?? SHUTDOWN_FLUSH_MS;
		let unregisterEnd: (() => void) | undefined;
		if (!runtime.value.ending) {
			unregisterEnd = runtime.value.atEnd(async () => {
				try {
					await worker.flush(flushTimeout);
				} catch {
					// Shutdown flush must never throw.
				}
			});
		}

		self.onLive(async (ctx) => {
			let activeHarness: OpenHarness | undefined;
			let taskWatch: TaskGraphWatch | undefined;

			const stopTaskWatch = async (): Promise<void> => {
				const previous = taskWatch;
				taskWatch = undefined;
				if (previous !== undefined) {
					try {
						await previous.stop();
					} catch {
						// Ignore watch stop failures.
					}
				}
			};

			const attachHarness = async (open: OpenHarness | undefined): Promise<void> => {
				if (open === activeHarness) return;
				await stopTaskWatch();
				activeHarness = open;
				if (open === undefined || open.closing) return;
				try {
					const watch = await open.durable.watchTaskGraph(ctx);
					if (activeHarness !== open || ctx.abortSignal?.aborted === true) {
						await watch.stop().catch(() => {});
						return;
					}
					taskWatch = watch;
					await worker.handleTaskGraph(watch.value, ctx);
					watch.start(async (call) => {
						if (call.kind === "value") {
							await worker.handleTaskGraph(call.value, ctx);
						}
					});
				} catch {
					// Harness closing or watch error must not crash the worker.
				}
			};

			const harnessWatch = await harnesses.watch(ctx);
			try {
				harnessWatch.start(async () => {
					await attachHarness(harnesses.value);
				});
				await attachHarness(harnesses.value);
				await untilAborted(ctx);
			} finally {
				await stopTaskWatch();
				try {
					await harnessWatch.stop();
				} catch {
					// Ignore watch stop failures.
				}
				try {
					await worker.flush(flushTimeout);
				} catch {
					// Flush on reload/end must never throw.
				}
				closed = true;
				worker.dispose();
				unregisterEnd?.();
				unregisterEnd = undefined;
			}
		});
	});
}

export default defineFacet((host) => {
	registerSettleNotifyFacet(host);
});
