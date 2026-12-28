// Shared fullscreen reading state for the page: toggles `data-box-fullscreen` on `<html>`,
// requests/exits native browser fullscreen when available, and syncs on `fullscreenchange` or Escape.

const ATTR = "data-box-fullscreen";

let active = false;
let enteredNative = false;
let listening = false;
const listeners = new Set<() => void>();

function notify() {
	for (const listener of listeners) listener();
}

function applyAttribute(on: boolean) {
	if (typeof document === "undefined") return;
	if (on) document.documentElement.setAttribute(ATTR, "");
	else document.documentElement.removeAttribute(ATTR);
}

function ensureListeners() {
	if (listening || typeof document === "undefined") return;
	listening = true;
	document.addEventListener("fullscreenchange", () => {
		if (enteredNative && document.fullscreenElement === null) {
			enteredNative = false;
			if (active) {
				active = false;
				applyAttribute(false);
				notify();
			}
		}
	});
	window.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && active) {
			setFullscreen(false);
		}
	});
}

/** Subscribe to fullscreen reading state changes (`useSyncExternalStore`). */
export function subscribeFullscreen(listener: () => void): () => void {
	ensureListeners();
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Whether fullscreen reading mode is currently active. */
export function isFullscreen(): boolean {
	return active;
}

/** Turn fullscreen reading mode on or off. */
export function setFullscreen(on: boolean): void {
	ensureListeners();
	if (active === on) return;
	active = on;
	applyAttribute(on);
	if (typeof document !== "undefined") {
		if (on) {
			if (document.fullscreenElement === null && typeof document.documentElement.requestFullscreen === "function") {
				document.documentElement
					.requestFullscreen()
					.then(() => {
						enteredNative = true;
					})
					.catch(() => {
						enteredNative = false;
					});
			}
		} else {
			enteredNative = false;
			if (document.fullscreenElement !== null && typeof document.exitFullscreen === "function") {
				document.exitFullscreen().catch(() => {});
			}
		}
	}
	notify();
}

/** Toggle fullscreen reading mode. */
export function toggleFullscreen(): void {
	setFullscreen(!active);
}
