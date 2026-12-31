import type { SettleWebhookPayload } from "./payload.ts";

export const DEBOUNCE_MS = 500;
export const SHUTDOWN_FLUSH_MS = 4000;
const MAX_DEDUPE_KEYS = 512;

type TimerHandle = ReturnType<typeof setTimeout>;

export interface ScheduleInput {
	readonly conversationId: string;
	readonly dedupeKey: string;
	readonly payload: SettleWebhookPayload;
	readonly onDispatched?: () => void;
}

export interface CoalesceMetadata {
	readonly sessionTitle?: string | null;
	readonly sessionPath?: readonly string[];
	readonly cwd?: string;
	readonly model?: string | null;
	readonly provider?: string | null;
	readonly modelId?: string | null;
	readonly tokens?: number | null;
	readonly contextWindow?: number | null;
	readonly percent?: number | null;
	readonly tokensOver200k?: boolean;
	readonly handoffSuggested?: boolean;
	readonly summary?: string;
}

export interface NotifyControllerOptions {
	/**
	 * Dispatches a pending payload. Return `false` if suppressed at dispatch time (e.g. unwatched or
	 * filtered status) so `onDispatched` is not fired; call `onSent()` immediately before performing
	 * the network request when dispatching so concurrent turn-end hooks know the question was sent.
	 */
	readonly post: (payload: SettleWebhookPayload, onSent: () => void) => Promise<boolean | undefined> | Promise<void>;
	readonly debounceMs?: number;
	readonly setTimer?: (callback: () => void, ms: number) => unknown;
	readonly clearTimer?: (handle: unknown) => void;
	readonly onBusyChange?: (busy: boolean) => void;
}

interface PendingSlot {
	readonly dedupeKey: string;
	payload: SettleWebhookPayload;
	timer: unknown;
	readonly onDispatched?: () => void;
}

export interface NotifyController {
	hasSeen(dedupeKey: string): boolean;
	markSeen(dedupeKey: string): void;
	schedule(input: ScheduleInput): boolean;
	coalescePendingQuestion(conversationId: string, meta: CoalesceMetadata): boolean;
	cancelPendingSettled(conversationId: string): boolean;
	cancelPendingRequest(conversationId: string, requestId: string): boolean;
	cancelConversation(conversationId: string): void;
	cancelAll(): void;
	flush(timeoutMs?: number): Promise<void>;
	dispose(): void;
}

export function createNotifyController(options: NotifyControllerOptions): NotifyController {
	const debounceMs = options.debounceMs ?? DEBOUNCE_MS;
	const setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
	const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as TimerHandle));

	const seenKeys = new Set<string>();
	const pendingByConv = new Map<string, PendingSlot>();
	const inflight = new Set<Promise<void>>();
	let lastBusy = false;
	let disposed = false;

	function updateBusy(): void {
		const nextBusy = !disposed && (pendingByConv.size > 0 || inflight.size > 0);
		if (nextBusy === lastBusy) return;
		lastBusy = nextBusy;
		try {
			options.onBusyChange?.(nextBusy);
		} catch {
			// Busy publication must never throw into hooks.
		}
	}

	function recordSeen(key: string): void {
		seenKeys.add(key);
		if (seenKeys.size > MAX_DEDUPE_KEYS) {
			const oldest = seenKeys.values().next().value;
			if (oldest !== undefined) seenKeys.delete(oldest);
		}
	}

	function dispatch(slot: PendingSlot): void {
		let sentMarked = false;
		const onSent = (): void => {
			if (sentMarked) return;
			sentMarked = true;
			try {
				slot.onDispatched?.();
			} catch {
				// Ignore callback errors.
			}
		};
		const run = async (): Promise<void> => {
			try {
				const sent = await options.post(slot.payload, onSent);
				if (sent !== false) onSent();
			} catch {
				// Never propagate dispatch errors.
			}
		};
		const task = run().finally(() => {
			inflight.delete(task);
			updateBusy();
		});
		inflight.add(task);
		updateBusy();
	}

	function armSlot(conversationId: string, input: ScheduleInput): void {
		const slot: PendingSlot = {
			dedupeKey: input.dedupeKey,
			payload: input.payload,
			onDispatched: input.onDispatched,
			timer: undefined,
		};
		slot.timer = setTimer(() => {
			if (pendingByConv.get(conversationId) !== slot) return;
			pendingByConv.delete(conversationId);
			slot.timer = undefined;
			dispatch(slot);
		}, debounceMs);
		pendingByConv.set(conversationId, slot);
		updateBusy();
	}

	return {
		hasSeen(dedupeKey) {
			return seenKeys.has(dedupeKey);
		},

		markSeen(dedupeKey) {
			recordSeen(dedupeKey);
		},

		schedule(input) {
			if (disposed) return false;
			if (seenKeys.has(input.dedupeKey)) return false;
			recordSeen(input.dedupeKey);

			const existing = pendingByConv.get(input.conversationId);
			if (existing !== undefined) {
				if (existing.timer !== undefined) {
					clearTimer(existing.timer);
					existing.timer = undefined;
				}
				pendingByConv.delete(input.conversationId);
				// Never drop a pending question or error when a distinct event arrives; dispatch it immediately.
				if (existing.payload.status !== "settled") {
					dispatch(existing);
				}
			}

			armSlot(input.conversationId, input);
			return true;
		},

		coalescePendingQuestion(conversationId, meta) {
			const existing = pendingByConv.get(conversationId);
			if (existing === undefined || existing.payload.status !== "question") return false;
			existing.payload = {
				...existing.payload,
				...(meta.sessionTitle !== undefined ? { sessionTitle: meta.sessionTitle } : {}),
				...(meta.sessionPath !== undefined ? { sessionPath: meta.sessionPath } : {}),
				...(meta.cwd !== undefined && meta.cwd !== "" ? { cwd: meta.cwd } : {}),
				...(meta.model !== undefined && meta.model !== null ? { model: meta.model } : {}),
				...(meta.provider !== undefined && meta.provider !== null ? { provider: meta.provider } : {}),
				...(meta.modelId !== undefined && meta.modelId !== null ? { modelId: meta.modelId } : {}),
				...(meta.tokens !== undefined && meta.tokens !== null ? { tokens: meta.tokens } : {}),
				...(meta.contextWindow !== undefined && meta.contextWindow !== null
					? { contextWindow: meta.contextWindow }
					: {}),
				...(meta.percent !== undefined && meta.percent !== null ? { percent: meta.percent } : {}),
				...(meta.tokensOver200k !== undefined ? { tokensOver200k: meta.tokensOver200k } : {}),
				...(meta.handoffSuggested !== undefined ? { handoffSuggested: meta.handoffSuggested } : {}),
				...(meta.summary !== undefined && meta.handoffSuggested ? { summary: meta.summary } : {}),
			};
			return true;
		},

		cancelPendingSettled(conversationId) {
			const existing = pendingByConv.get(conversationId);
			if (existing === undefined || existing.payload.status !== "settled") return false;
			if (existing.timer !== undefined) clearTimer(existing.timer);
			pendingByConv.delete(conversationId);
			updateBusy();
			return true;
		},

		cancelPendingRequest(conversationId, requestId) {
			const existing = pendingByConv.get(conversationId);
			if (
				existing === undefined ||
				existing.payload.status !== "question" ||
				existing.payload.requestId !== requestId
			) {
				return false;
			}
			if (existing.timer !== undefined) clearTimer(existing.timer);
			pendingByConv.delete(conversationId);
			updateBusy();
			return true;
		},

		cancelConversation(conversationId) {
			const existing = pendingByConv.get(conversationId);
			if (existing === undefined) return;
			if (existing.timer !== undefined) clearTimer(existing.timer);
			pendingByConv.delete(conversationId);
			updateBusy();
		},

		cancelAll() {
			for (const slot of pendingByConv.values()) {
				if (slot.timer !== undefined) clearTimer(slot.timer);
			}
			pendingByConv.clear();
			updateBusy();
		},

		async flush(timeoutMs = SHUTDOWN_FLUSH_MS) {
			const slots = [...pendingByConv.values()];
			pendingByConv.clear();
			for (const slot of slots) {
				if (slot.timer !== undefined) {
					clearTimer(slot.timer);
					slot.timer = undefined;
				}
				dispatch(slot);
			}
			updateBusy();
			if (inflight.size === 0) return;
			const waiting = [...inflight];
			let timeoutHandle: TimerHandle | undefined;
			await Promise.race([
				Promise.all(waiting.map((item) => item.catch(() => {}))),
				new Promise<void>((resolve) => {
					timeoutHandle = setTimeout(resolve, timeoutMs);
				}),
			]);
			if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
		},

		dispose() {
			disposed = true;
			for (const slot of pendingByConv.values()) {
				if (slot.timer !== undefined) clearTimer(slot.timer);
			}
			pendingByConv.clear();
			updateBusy();
		},
	};
}
