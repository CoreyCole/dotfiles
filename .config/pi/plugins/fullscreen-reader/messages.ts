// The plugin's texts people read: fullscreen button labels and command title.

import { fullscreenPlugin } from "./plugin.ts";

export const messages = fullscreenPlugin.messages({
	en: {
		enterFullscreen: "Fullscreen reading",
		exitFullscreen: "Exit fullscreen",
		toggleCommand: "Toggle fullscreen reading",
	},
	de: {
		enterFullscreen: "Vollbild-Lesemodus",
		exitFullscreen: "Vollbild beenden",
		toggleCommand: "Vollbild-Lesemodus umschalten",
	},
});
