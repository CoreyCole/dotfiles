// Fullscreen reading mode on the page: adds a fullscreen button to the title bar,
// a floating exit button while fullscreen is active, and a command menu entry.

import { IconButton } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	type Command,
	Components,
	command,
	componentOf,
	pageHold,
	useCommand,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarView, type TitleBarViewProps } from "@earendil-works/pi-roam/v1/web/chrome";
import { useEffect, useSyncExternalStore } from "react";
import "./fullscreen.css";
import styles from "./fullscreen.module.css";
import { isFullscreen, setFullscreen, subscribeFullscreen, toggleFullscreen } from "./fullscreen-state.ts";
import { messages } from "./messages.ts";
import { fullscreenPlugin } from "./plugin.ts";

const ToggleFullscreen: Command = {
	id: fullscreenPlugin.id("toggle"),
	title: messages.message("toggleCommand"),
	icon: EnterFullscreenIcon,
};

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(TitleBarView, FullscreenTitleBar, { replaces: true })]);
	pageHold(self, FullscreenHold);
	command(self, ToggleFullscreen);
	self.contribute(Translations, messages.translations);
});

/** Places the fullscreen reading button next to the account control in the title bar. */
function FullscreenTitleBar(model: TitleBarViewProps) {
	const { BuiltIn } = model;
	return (
		<BuiltIn
			{...model}
			account={
				<div className={styles.endGroup}>
					<EnterFullscreenButton />
					{model.account}
				</div>
			}
		/>
	);
}

/** Button in the title bar that enters fullscreen reading mode. */
function EnterFullscreenButton() {
	const { t } = useMessages(messages);
	const label = t("enterFullscreen");
	return (
		<IconButton aria-label={label} data-box-fullscreen-enter="" onClick={() => setFullscreen(true)} title={label}>
			<EnterFullscreenIcon />
		</IconButton>
	);
}

/** Page-lifetime hold: handles the toggle command and shows a floating exit button in fullscreen mode. */
function FullscreenHold() {
	const active = useSyncExternalStore(subscribeFullscreen, isFullscreen, () => false);
	const { t } = useMessages(messages);
	useCommand(ToggleFullscreen, toggleFullscreen);
	// Clean up fullscreen attribute if the plugin is unloaded or disabled while active.
	useEffect(() => () => setFullscreen(false), []);
	if (!active) return null;
	const label = t("exitFullscreen");
	return (
		<div className={styles.exitWrap}>
			<IconButton
				aria-label={label}
				className={styles.exitButton}
				data-box-fullscreen-exit=""
				onClick={() => setFullscreen(false)}
				title={label}
			>
				<ExitFullscreenIcon />
			</IconButton>
		</div>
	);
}

function EnterFullscreenIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="18"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.75"
			viewBox="0 0 24 24"
			width="18"
		>
			<path d="M8 3H5a2 2 0 0 0-2 2v3" />
			<path d="M21 8V5a2 2 0 0 0-2-2h-3" />
			<path d="M3 16v3a2 2 0 0 0 2 2h3" />
			<path d="M16 21h3a2 2 0 0 0 2-2v-3" />
		</svg>
	);
}

function ExitFullscreenIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="18"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.75"
			viewBox="0 0 24 24"
			width="18"
		>
			<path d="M8 3v3a2 2 0 0 1-2 2H3" />
			<path d="M21 8h-3a2 2 0 0 1-2-2V3" />
			<path d="M3 16h3a2 2 0 0 1 2 2v3" />
			<path d="M16 21v-3a2 2 0 0 1 2-2h3" />
		</svg>
	);
}
