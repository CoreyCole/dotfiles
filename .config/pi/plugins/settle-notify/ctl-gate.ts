// Loopback-only request gate and compact JSON response helpers for `/x/box.settle-notify/ctl/*`.

import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type { HttpRequest, HttpResponse } from "@earendil-works/pi-roam/v1/server";

const IPV4_LOOPBACK = /^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

/**
 * Returns true strictly for IPv4 loopback (`127.0.0.0/8`), IPv6 loopback (`::1`), or
 * IPv4-mapped IPv6 loopback (`::ffff:127.0.0.0/8`).
 */
export function isLoopbackAddress(address: string | undefined): boolean {
	if (typeof address !== "string" || address.length === 0) return false;
	const lower = address.trim().toLowerCase();
	if (lower === "::1" || lower === "0:0:0:0:0:0:0:1") return true;
	if (IPV4_LOOPBACK.test(lower)) return true;
	if (lower.startsWith("::ffff:")) {
		return IPV4_LOOPBACK.test(lower.slice("::ffff:".length));
	}
	return false;
}

export type GateResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/**
 * Enforces the loopback-only gate for local Lead control routes:
 * - `provenance.kind === "local"` (Chord's admission confirmed loopback Host + loopback socket + no Forwarded)
 * - `remoteAddress` is a loopback address
 * - no `forwarded`, `x-forwarded-*`, or `tailscale-*` headers
 * - no `origin` or `sec-fetch-*` headers (blocks browser cross-site GET and same-origin tab requests)
 */
export function checkLoopbackRequest(
	request: Pick<HttpRequest, "provenance" | "remoteAddress" | "headers">,
): GateResult {
	if (request.provenance.kind !== "local") {
		return { ok: false, reason: "non-local provenance" };
	}
	if (!isLoopbackAddress(request.remoteAddress)) {
		return { ok: false, reason: "non-loopback remote address" };
	}
	for (const rawName of request.headers.keys()) {
		const name = rawName.toLowerCase();
		if (name === "forwarded" || name.startsWith("x-forwarded-")) {
			return { ok: false, reason: "forwarded header rejected" };
		}
		if (name.startsWith("tailscale-")) {
			return { ok: false, reason: "tailscale header rejected" };
		}
		if (name === "origin" || name.startsWith("sec-fetch-")) {
			return { ok: false, reason: "browser header rejected" };
		}
	}
	return { ok: true };
}

/** Compact JSON response (`application/json`). */
export function jsonResponse(value: JsonValue, status = 200): HttpResponse {
	return { kind: "json", status, value };
}

/** Compact JSON error response `{ error, ...extra }`. */
export function jsonError(status: number, message: string, extra?: Readonly<Record<string, JsonValue>>): HttpResponse {
	return {
		kind: "json",
		status,
		value: extra === undefined ? { error: message } : { error: message, ...extra },
	};
}
