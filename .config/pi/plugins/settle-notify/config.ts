import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface WebhookEnv {
	readonly PI_SETTLED_WEBHOOK_URL?: string;
	readonly PI_SETTLED_WEBHOOK_KEY?: string;
	readonly PI_SETTLED_WEBHOOK_AUTH?: string;
	readonly PI_SETTLED_WEBHOOK_DEBUG?: string;
}

export interface WebhookConfigOptions {
	/** Test-only injection flag allowing `http:` URLs strictly on loopback hosts (127.0.0.1, ::1, localhost). */
	readonly allowLoopbackHttp?: boolean;
}

export type ResolvedWebhookConfig =
	| { readonly ok: false }
	| {
			readonly ok: true;
			readonly url: string;
			readonly authHeader: string;
			readonly debug: boolean;
			readonly secrets: readonly string[];
	  };

function isLoopbackHost(hostname: string): boolean {
	const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
	return normalized === "127.0.0.1" || normalized === "::1" || normalized === "localhost";
}

export function resolveWebhookUrl(raw: string | undefined, options: WebhookConfigOptions = {}): string | undefined {
	const trimmed = raw?.trim() ?? "";
	if (!trimmed) return undefined;
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return undefined;
	}
	if (parsed.protocol === "https:") return parsed.toString();
	if (options.allowLoopbackHttp === true && parsed.protocol === "http:" && isLoopbackHost(parsed.hostname)) {
		return parsed.toString();
	}
	return undefined;
}

export function resolveAuthHeader(auth: string | undefined, key: string | undefined): string {
	const explicit = auth?.trim() ?? "";
	if (explicit) return explicit;
	const trimmedKey = key?.trim() ?? "";
	if (!trimmedKey) return "";
	return `Bearer ${trimmedKey}`;
}

/**
 * Resolves the webhook startup gate from environment variables.
 * Complete no-op (`ok: false`) if either PI_SETTLED_WEBHOOK_URL or PI_SETTLED_WEBHOOK_KEY is missing or blank.
 */
export function resolveWebhookConfig(
	env: WebhookEnv = process.env,
	options: WebhookConfigOptions = {},
): ResolvedWebhookConfig {
	const rawUrl = env.PI_SETTLED_WEBHOOK_URL?.trim() ?? "";
	const key = env.PI_SETTLED_WEBHOOK_KEY?.trim() ?? "";
	if (!rawUrl || !key) return { ok: false };
	const url = resolveWebhookUrl(rawUrl, options);
	if (!url) return { ok: false };
	const authHeader = resolveAuthHeader(env.PI_SETTLED_WEBHOOK_AUTH, key);
	const secrets = Array.from(new Set([url, rawUrl, key, authHeader].filter((item) => item.length > 0)));
	return {
		ok: true,
		url,
		authHeader,
		debug: env.PI_SETTLED_WEBHOOK_DEBUG?.trim() === "1",
		secrets,
	};
}

/** Optional private override file (KEY=VALUE lines, outside dotfiles): lets the webhook target change without a Roam restart. */
export function settleNotifyEnvFile(env: NodeJS.ProcessEnv = process.env): string {
	const base = env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
	return join(base, "pi-roam-settle-notify.env");
}

/** process.env with the override file's PI_SETTLED_WEBHOOK_* values on top (file wins); env alone if the file is absent. */
export function runtimeWebhookEnv(env: NodeJS.ProcessEnv = process.env): WebhookEnv {
	let text: string;
	try {
		text = readFileSync(settleNotifyEnvFile(env), "utf8");
	} catch {
		return env;
	}
	const merged: Record<string, string | undefined> = { ...env };
	for (const line of text.split("\n")) {
		const m = /^\s*(PI_SETTLED_WEBHOOK_(?:URL|KEY|AUTH|DEBUG))\s*=\s*(.*?)\s*$/.exec(line);
		if (m) merged[m[1] as string] = (m[2] as string).replace(/^["']|["']$/g, "");
	}
	return merged as WebhookEnv;
}
