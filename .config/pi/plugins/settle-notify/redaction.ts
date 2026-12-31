const REDACTED = "[redacted]";

const PEM_PRIVATE_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;

const AUTH_SCHEME_RE = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi;

const TOKEN_PATTERNS: readonly RegExp[] = [
	/\bsk-ant-[A-Za-z0-9_-]{10,}\b/g,
	/\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g,
	/\bxai-[A-Za-z0-9_-]{16,}\b/g,
	/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
	/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
	/\bAIza[0-9A-Za-z_-]{20,}\b/g,
	/\bAKIA[0-9A-Z]{16}\b/g,
	/\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
	/\b(?:rk|pk|sk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g,
	/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];

const KEY_VALUE_SECRET_RE =
	/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|webhook[_-]?key|auth[_-]?token|secret[_-]?key|password|passwd|[A-Z0-9]+_(?:KEY|TOKEN|SECRET))["']?\s*[:=]\s*["']?)[^\s,"'}]+/gi;

const URL_USERINFO_RE = /\bhttps?:\/\/[^\s/@]+:[^\s/@]+@[^\s"'<>)]+/gi;

const SENSITIVE_URL_RE =
	/\bhttps?:\/\/[^\s"'<>)]*(?:(?:\/|_)(?:sign-?in|login|logout|oauth|authorize|callback|device|verify|invite|magic-?link|redeem|activate|session-?token)\b|[?&](?:token|key|secret|code|sig|signature|auth|access_token|id_token|refresh_token|api_key|apikey|password|session|device_code|user_code)=)[^\s"'<>)]*/gi;

const ANY_URL_RE = /https?:\/\/\S+/gi;

function expandConfiguredSecrets(secrets: readonly string[]): readonly string[] {
	const expanded = new Set<string>();
	for (const raw of secrets) {
		const trimmed = raw.trim();
		if (!trimmed) continue;
		expanded.add(trimmed);
		// Also strip trailing slash for URLs so both forms are caught.
		if (trimmed.endsWith("/") && trimmed.length > 8) {
			expanded.add(trimmed.slice(0, -1));
		}
		// If it's a Bearer/auth header, also include the raw credential token part.
		const parts = trimmed.split(/\s+/);
		if (parts.length === 2 && parts[1] && parts[1].length >= 6) {
			expanded.add(parts[1]);
		}
	}
	// Replace longest secrets first so substrings do not interfere with full matches.
	return [...expanded].sort((a, b) => b.length - a.length);
}

/**
 * Redacts configured webhook URL/key values and common credential patterns.
 * Always call this BEFORE truncating text so partial secret prefixes cannot leak.
 */
export function redactText(text: string, configuredSecrets: readonly string[] = []): string {
	if (!text) return "";
	let out = text;

	for (const secret of expandConfiguredSecrets(configuredSecrets)) {
		out = out.split(secret).join(REDACTED);
	}

	out = out.replace(PEM_PRIVATE_KEY_RE, REDACTED);
	out = out.replace(URL_USERINFO_RE, REDACTED);
	out = out.replace(SENSITIVE_URL_RE, REDACTED);
	out = out.replace(AUTH_SCHEME_RE, (_match, scheme: string) => `${scheme} ${REDACTED}`);

	for (const pattern of TOKEN_PATTERNS) {
		out = out.replace(pattern, REDACTED);
	}

	out = out.replace(KEY_VALUE_SECRET_RE, (_match, prefix: string) => prefix + REDACTED);
	// As in settled-webhook.ts, omit URLs: they can carry one-time sign-in or device credentials.
	out = out.replace(ANY_URL_RE, REDACTED);

	return out;
}

/** Stricter redaction for debug diagnostics: strips all URLs in addition to secrets. */
export function redactDiagnostic(text: string, configuredSecrets: readonly string[] = []): string {
	return redactText(text, configuredSecrets).replace(ANY_URL_RE, REDACTED);
}
