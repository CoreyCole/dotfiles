// Texts people read for `box.settle-notify`.

import { settleNotifyPlugin } from "./plugin.ts";

/** The settle-notify plugin's texts, by key. */
export const messages = settleNotifyPlugin.messages({
	en: {
		kindTitle: "Lead watch",
		hiddenLine: "Lead is not notified for sessions here",
		tickRead: "See watch label and statuses",
		tickEdit: "Edit watch label and statuses",
		watchNote:
			"Notifies Lead when sessions here or below settle, wait on a question or approval, or error. Requires webhook environment variables on the server.",
		labelField: "Label",
		labelPlaceholder: "Optional label (sent as watchLabel)",
		labelEmpty: "Uses watch name",
		labelSave: "Save",
		statusesHeading: "Notify on",
		statusSettled: "Settled",
		statusSettledDescription: "When a run finishes or is aborted.",
		statusQuestion: "Question or approval",
		statusQuestionDescription: "When an agent asks a question, waits on an approval, or ends with a question mark.",
		statusError: "Error",
		statusErrorDescription: "When a run fails or hits a limit.",
		statusesEmptyNote: "No statuses are enabled; sessions under this watch will not notify.",
	},
});
