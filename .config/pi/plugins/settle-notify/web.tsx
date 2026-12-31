// Web facet for `box.settle-notify`: registers the Lead watch configuration thing page,
// make form (with Override here prefill via useOverriddenStart), Settings part, and translations.

import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, type InputOf, type ThingId, Translations } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ErrorLine,
	InputRow,
	type MakeProps,
	type OverriddenStart,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	ValueRow,
	VisibilityIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import {
	DEFAULT_WATCH_VALUE,
	LeadWatchKind,
	type LeadWatchValue,
	normalizeWatchStatuses,
	WATCH_LABEL_MAX,
	WATCH_STATUSES,
	type WatchStatus,
} from "./contract.ts";
import { messages } from "./messages.ts";

const READ = ["label", "statuses"] as const;

const FIRST: LeadWatchValue = {
	label: DEFAULT_WATCH_VALUE.label,
	statuses: [...DEFAULT_WATCH_VALUE.statuses],
};

const STATUS_LABELS = {
	settled: { label: "statusSettled", description: "statusSettledDescription" },
	question: { label: "statusQuestion", description: "statusQuestionDescription" },
	error: { label: "statusError", description: "statusErrorDescription" },
} as const satisfies Record<WatchStatus, { readonly label: string; readonly description: string }>;

type LeadWatchMakeProps = MakeProps<InputOf<typeof LeadWatchKind>>;

function toggledStatuses(current: readonly WatchStatus[], status: WatchStatus, on: boolean): WatchStatus[] {
	return normalizeWatchStatuses(on ? [...current, status] : current.filter((candidate) => candidate !== status));
}

function StatusRows({
	statuses,
	onToggle,
	row: Row = SwitchRow,
}: {
	readonly statuses: readonly WatchStatus[];
	readonly onToggle: ((status: WatchStatus, on: boolean) => void) | undefined;
	readonly row?: typeof CheckRow | typeof SwitchRow;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<RowHeading>{t("statusesHeading")}</RowHeading>
			<RowList data={{ "data-lead-watch-statuses": "" }}>
				{WATCH_STATUSES.map((status) => (
					<Row
						checked={statuses.includes(status)}
						data={{ "data-lead-watch-status": status }}
						description={t(STATUS_LABELS[status].description)}
						key={status}
						label={t(STATUS_LABELS[status].label)}
						onChange={onToggle === undefined ? undefined : (on) => onToggle(status, on)}
					/>
				))}
			</RowList>
			{statuses.length === 0 ? <RowNote>{t("statusesEmptyNote")}</RowNote> : null}
		</>
	);
}

function LeadWatchMake({ overrides, ...props }: LeadWatchMakeProps) {
	return overrides === undefined ? <MakeForm {...props} start={FIRST} /> : <FromThing {...props} thing={overrides} />;
}

function FromThing({ thing, ...props }: LeadWatchMakeProps & { readonly thing: ThingId }) {
	const { start, source } = useOverriddenStart(
		LeadWatchKind,
		props.workspace,
		thing,
		READ,
		(data): LeadWatchValue => ({
			label: data.label,
			statuses: normalizeWatchStatuses(data.statuses),
		}),
		FIRST,
	);
	return start === undefined ? null : <MakeForm {...props} source={source} start={start} />;
}

function MakeForm({
	blocked,
	onState,
	prefill,
	start,
	source,
}: LeadWatchMakeProps & {
	readonly start: LeadWatchValue;
	readonly source?: OverriddenStart<unknown>["source"];
}) {
	const { t } = useMessages(messages);
	const [fields, setFields] = useState<LeadWatchValue>(() =>
		prefill === undefined
			? start
			: {
					label: prefill.label ?? start.label,
					statuses: prefill.statuses === undefined ? start.statuses : normalizeWatchStatuses(prefill.statuses),
				},
	);

	useMakeState(
		onState,
		() => ({
			kind: "ready",
			input: {
				label: fields.label.trim(),
				statuses: [...fields.statuses],
			},
		}),
		[fields],
	);

	return (
		<div data-lead-watch-override-source={source}>
			<RowNote>{t("watchNote")}</RowNote>
			<RowList data={{ "data-lead-watch-label-list": "" }}>
				<InputRow
					data={{ "data-lead-watch-label": "" }}
					label={t("labelField")}
					onChange={(value) => {
						if (!blocked) setFields({ ...fields, label: value.slice(0, WATCH_LABEL_MAX) });
					}}
					placeholder={t("labelPlaceholder")}
					value={fields.label}
				/>
			</RowList>
			<StatusRows
				onToggle={
					blocked
						? undefined
						: (status, on) => setFields({ ...fields, statuses: toggledStatuses(fields.statuses, status, on) })
				}
				row={CheckRow}
				statuses={fields.statuses}
			/>
		</div>
	);
}

function LeadWatchSettings({ held, readOnly }: ThingSettingsProps<typeof LeadWatchKind, typeof READ>) {
	const { label, statuses } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const labelAction = useAction(held);
	const statusAction = useAction(held);
	const { t } = useMessages(messages);

	const [draft, setDraft] = useState(label);
	const [syncedLabel, setSyncedLabel] = useState(label);
	if (label !== syncedLabel) {
		setSyncedLabel(label);
		setDraft(label);
	}

	const normalizedDraft = draft.trim();
	const saveLabel = () => {
		if (edit === undefined || labelAction.pending || normalizedDraft === label) return;
		void labelAction.run((ctx) => edit.setLabel({ label: normalizedDraft }, ctx));
	};

	const statusEditing = edit === undefined || statusAction.pending ? undefined : edit;

	return (
		<Stack aria-busy={labelAction.pending || statusAction.pending} data-lead-watch-settings gap="xxSmall">
			<RowNote>{t("watchNote")}</RowNote>
			<RowList data={{ "data-lead-watch-label-list": "" }}>
				{edit === undefined ? (
					<ValueRow
						data={{ "data-lead-watch-label": "" }}
						label={t("labelField")}
						value={label || t("labelEmpty")}
					/>
				) : (
					<InputRow
						data={{ "data-lead-watch-label": "" }}
						end={
							<Button
								disabled={normalizedDraft === label || labelAction.pending}
								hierarchy="secondary"
								onClick={saveLabel}
								pending={labelAction.pending}
							>
								{t("labelSave")}
							</Button>
						}
						label={t("labelField")}
						onChange={(value) => setDraft(value.slice(0, WATCH_LABEL_MAX))}
						onSubmit={saveLabel}
						placeholder={t("labelPlaceholder")}
						value={draft}
					/>
				)}
			</RowList>
			<ErrorLine text={labelAction.error} />
			<StatusRows
				onToggle={
					statusEditing === undefined
						? undefined
						: (status, on) => void statusAction.run((ctx) => statusEditing.setStatus({ status, on }, ctx))
				}
				statuses={statuses}
			/>
			<ErrorLine text={statusAction.error} />
		</Stack>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, LeadWatchKind, {
		title: messages.message("kindTitle"),
		icon: VisibilityIcon,
		views: [],
		configuration: true,
		make: { component: LeadWatchMake },
		settings: { read: READ, component: LeadWatchSettings },
		hiddenLine: messages.message("hiddenLine"),
	});
	self.contribute(Translations, messages.translations);
});
