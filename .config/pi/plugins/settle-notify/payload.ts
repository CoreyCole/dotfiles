import { randomUUID } from "node:crypto";
import type { AssistantMessage, RunEnd, Usage } from "@earendil-works/pi-roam/v1/worker";
import type { WatchStatus } from "./contract.ts";
import { redactText } from "./redaction.ts";

export const EXCERPT_MAX = 800;
export const SUMMARY_MAX = 160;
export const TOKEN_HANDOFF_THRESHOLD = 200_000;

export type SettleStatus = WatchStatus;
export type PromptKind = "ask" | "approval" | "question";

export interface SettleWebhookPayload {
	// settled-webhook.ts compatible fields
	readonly source: "pi-settled-webhook";
	readonly platform: "pi-roam";
	readonly plugin: "box.settle-notify";
	readonly eventId: string;
	readonly timestamp: string;
	readonly status: SettleStatus;
	readonly aborted: boolean;
	readonly cwd: string;
	readonly sessionId: string;
	readonly excerpt: string;

	// lead-subscribe.ts compatible fields
	readonly ts: string;
	readonly kind: "agent_settled";
	readonly session: string;
	readonly summary: string;
	readonly snippet: string;
	readonly tokens: number | null;
	readonly contextWindow: number | null;
	readonly percent: number | null;
	readonly tokensOver200k: boolean;
	readonly handoffSuggested: boolean;

	// Pi Roam-specific fields
	readonly sessionTitle: string | null;
	readonly sessionPath: readonly string[];
	readonly watchLabel?: string;
	readonly watchThing?: string;
	readonly conversationId: string;
	readonly model: string | null;
	readonly provider: string | null;
	readonly modelId: string | null;
	readonly reason?: string;
	readonly requestId?: string;
	readonly promptKind?: PromptKind;
}

export interface UsageSnapshot {
	readonly tokens: number | null;
	readonly contextWindow: number | null;
	readonly percent: number | null;
}

export interface PayloadInput {
	readonly status: SettleStatus;
	readonly aborted: boolean;
	readonly sessionId: string;
	readonly sessionTitle: string | null;
	readonly sessionPath?: readonly string[];
	readonly watchLabel?: string;
	readonly watchThing?: string;
	readonly conversationId: string;
	readonly cwd: string;
	readonly provider: string | null;
	readonly modelId: string | null;
	readonly text: string;
	readonly usage?: UsageSnapshot;
	readonly reason?: string;
	readonly requestId?: string;
	readonly promptKind?: PromptKind;
	readonly secrets?: readonly string[];
	readonly timestamp?: string;
	readonly eventId?: string;
}

export function truncateText(text: string, max: number): string {
	if (text.length <= max) return text;
	return `${text.slice(0, Math.max(0, max - 1))}…`;
}

export function firstLine(text: string, max = SUMMARY_MAX): string {
	const line = text.split("\n").find((candidate) => candidate.trim().length > 0) ?? "";
	return truncateText(line.trim(), max);
}

export function extractAssistantText(content: AssistantMessage["content"] | unknown): string {
	if (typeof content === "string") return content.trim();
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		const record = block as { readonly type?: unknown; readonly text?: unknown };
		if (record.type === "text" && typeof record.text === "string" && record.text.trim().length > 0) {
			parts.push(record.text);
		}
	}
	return parts.join("\n").trim();
}

export function contextTokensFromUsage(usage: Usage | undefined): number | null {
	if (!usage) return null;
	const measured = usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
	if (typeof measured !== "number" || !Number.isFinite(measured) || measured <= 0) return null;
	return measured;
}

export function buildUsageSnapshot(tokens: number | null, contextWindow: number | null = null): UsageSnapshot {
	const validWindow =
		typeof contextWindow === "number" && Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : null;
	const percent = tokens !== null && validWindow !== null ? Math.round((tokens / validWindow) * 1000) / 10 : null;
	return { tokens, contextWindow: validWindow, percent };
}

export function usageFlags(usage: UsageSnapshot | undefined): {
	readonly tokens: number | null;
	readonly contextWindow: number | null;
	readonly percent: number | null;
	readonly tokensOver200k: boolean;
	readonly handoffSuggested: boolean;
} {
	const tokens = usage?.tokens ?? null;
	const contextWindow = usage?.contextWindow ?? null;
	const percent = usage?.percent ?? null;
	const over = typeof tokens === "number" && tokens > TOKEN_HANDOFF_THRESHOLD;
	return {
		tokens,
		contextWindow,
		percent,
		tokensOver200k: over,
		handoffSuggested: over,
	};
}

export function endsWithQuestion(text: string): boolean {
	const lastLine = text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		.at(-1);
	return lastLine?.endsWith("?") === true;
}

export function formatModelName(provider: string | null, modelId: string | null): string | null {
	const p = provider?.trim() ?? "";
	const m = modelId?.trim() ?? "";
	if (p && m) return `${p}/${m}`;
	if (m) return m;
	return null;
}

export function classifyRunEnd(input: {
	readonly end: RunEnd;
	readonly stopReason?: string;
	readonly errorMessage?: string;
	readonly text: string;
}): {
	readonly status: SettleStatus;
	readonly aborted: boolean;
	readonly reason?: string;
	readonly promptKind?: PromptKind;
} {
	const { end } = input;
	if (end.kind === "unanswered") {
		if (end.reason === "aborted") {
			return { status: "settled", aborted: true, reason: "aborted" };
		}
		if (end.reason === "reset" || end.reason === "nothing_to_answer") {
			return { status: "settled", aborted: false, reason: end.reason };
		}
		return { status: "error", aborted: false, reason: end.reason };
	}

	if (end.cut === "aborted") {
		return { status: "settled", aborted: true, reason: "aborted" };
	}
	if (end.cut !== undefined) {
		return { status: "error", aborted: false, reason: end.cut };
	}
	if (input.stopReason === "error" || (input.errorMessage?.trim() ?? "") !== "") {
		return { status: "error", aborted: false, reason: "model_error" };
	}
	if (endsWithQuestion(input.text)) {
		return { status: "question", aborted: false, reason: "question_text", promptKind: "question" };
	}
	return { status: "settled", aborted: false, reason: end.reason };
}

function defaultSummaryFor(status: SettleStatus, aborted: boolean, promptKind?: PromptKind): string {
	if (status === "error") return "Session errored";
	if (status === "question") {
		if (promptKind === "approval") return "Waiting on approval";
		return "Waiting on question";
	}
	if (aborted) return "Session aborted";
	return "Session settled";
}

/**
 * Builds the webhook JSON payload from explicit fields only.
 * Redacts secrets BEFORE truncating excerpt/snippet/summary and redacts every `sessionPath` element.
 */
export function buildSettlePayload(input: PayloadInput): SettleWebhookPayload {
	const ts = input.timestamp ?? new Date().toISOString();
	const secrets = input.secrets ?? [];
	const redactedText = redactText(input.text.trim(), secrets);
	const excerpt = truncateText(redactedText, EXCERPT_MAX);
	const flags = usageFlags(input.usage);
	const provider = input.provider?.trim() || null;
	const modelId = input.modelId?.trim() || null;
	const rawTitle = input.sessionTitle?.trim() || null;
	const sessionTitle = rawTitle === null ? null : redactText(rawTitle, secrets);
	const sessionPath = (input.sessionPath ?? []).map((segment) => redactText(segment, secrets));
	const rawWatchLabel = input.watchLabel?.trim() ?? "";
	const watchLabel = rawWatchLabel.length > 0 ? redactText(rawWatchLabel, secrets) : undefined;
	const watchThing = input.watchThing?.trim() || undefined;
	const baseSummary = firstLine(redactedText) || defaultSummaryFor(input.status, input.aborted, input.promptKind);
	const summary = flags.handoffSuggested
		? truncateText(`HANDOFF SUGGESTED (>${TOKEN_HANDOFF_THRESHOLD} tokens): ${baseSummary}`, SUMMARY_MAX)
		: baseSummary;

	return {
		source: "pi-settled-webhook",
		platform: "pi-roam",
		plugin: "box.settle-notify",
		eventId: input.eventId ?? randomUUID(),
		timestamp: ts,
		status: input.status,
		aborted: input.aborted,
		cwd: input.cwd,
		sessionId: input.sessionId,
		excerpt,

		ts,
		kind: "agent_settled",
		session: input.sessionId,
		summary,
		snippet: excerpt,
		tokens: flags.tokens,
		contextWindow: flags.contextWindow,
		percent: flags.percent,
		tokensOver200k: flags.tokensOver200k,
		handoffSuggested: flags.handoffSuggested,

		sessionTitle,
		sessionPath,
		...(watchLabel !== undefined ? { watchLabel } : {}),
		...(watchThing !== undefined ? { watchThing } : {}),
		conversationId: input.conversationId,
		model: formatModelName(provider, modelId),
		provider,
		modelId,
		...(input.reason ? { reason: input.reason } : {}),
		...(input.requestId ? { requestId: input.requestId } : {}),
		...(input.promptKind ? { promptKind: input.promptKind } : {}),
	};
}
