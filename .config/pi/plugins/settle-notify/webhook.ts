import type { SettleWebhookPayload } from "./payload.ts";

export const WEBHOOK_TIMEOUT_MS = 3000;

export interface PostResult {
	readonly ok: boolean;
	readonly status: number | null;
}

export interface PostOptions {
	readonly fetchImpl?: typeof fetch;
	readonly timeoutMs?: number;
	readonly debug?: boolean;
	readonly stderr?: { write(chunk: string): void };
}

function safeWrite(stderr: { write(chunk: string): void } | undefined, line: string): void {
	if (!stderr) return;
	try {
		const stream = stderr as {
			write(chunk: string): void;
			once?: (event: string, fn: () => void) => void;
			off?: (event: string, fn: () => void) => void;
		};
		const onError = () => {};
		stream.once?.("error", onError);
		stream.write(line);
		stream.off?.("error", onError);
	} catch {
		// A closed stderr pipe must never crash the worker.
	}
}

/**
 * Posts the settle payload as JSON with Authorization header.
 * Never follows redirects, enforces a 3 s timeout, and never logs URLs, keys, or raw errors.
 */
export async function postSettleWebhook(
	url: string,
	payload: SettleWebhookPayload,
	authHeader: string,
	options: PostOptions = {},
): Promise<PostResult> {
	const fetchImpl = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? WEBHOOK_TIMEOUT_MS;
	try {
		if (typeof fetchImpl !== "function") return { ok: false, status: null };
		const headers: Record<string, string> = {
			"content-type": "application/json",
			connection: "close",
		};
		if (authHeader) headers.authorization = authHeader;
		const response = await fetchImpl(url, {
			method: "POST",
			headers,
			body: JSON.stringify(payload),
			redirect: "manual",
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (options.debug) {
			safeWrite(options.stderr, `settle-notify: POST status=${response.status}\n`);
		}
		try {
			await response.body?.cancel();
		} catch {
			// Ignore a closed body.
		}
		return { ok: response.ok, status: response.status };
	} catch {
		if (options.debug) {
			safeWrite(options.stderr, "settle-notify: POST failed\n");
		}
		return { ok: false, status: null };
	}
}
