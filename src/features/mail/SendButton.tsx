import { useState } from "react";
import { formatMoment, sendLaterChoices } from "@shared/mail-times";
import { SplitButton } from "../../components/SplitButton";
import { MomentDialog } from "./MomentDialog";

const OPEN_NOTE = "Juno sends it when it is open at that time, or the next time you open it.";

type SendButtonProps = {
	/** The time this message was given before it was taken back to be edited, when that is still ahead. */
	scheduled: string | null;
	sending: boolean;
	disabled: boolean;
	/** Null sends now. */
	onSend: (sendAfter: string | null) => void;
};

/** Send, with "Send later" behind the chevron. Choosing a time is the press that lets the message go. */
export function SendButton({ scheduled, sending, disabled, onSend }: SendButtonProps) {
	const [picking, setPicking] = useState(false);

	const items = [
		...(scheduled ? [{ id: "now", label: "Send now", onSelect: () => onSend(null) }] : []),
		...sendLaterChoices().map((choice) => ({
			id: choice.id,
			label: `Send later: ${choice.label.toLowerCase()}`,
			separatorBefore: scheduled !== null && choice.id === "tomorrow",
			onSelect: () => onSend(choice.at.toISOString()),
		})),
		{ id: "pick", label: "Send later: pick a date...", onSelect: () => setPicking(true) },
	];

	return (
		<div className="flex flex-col items-end" data-send-button>
			<SplitButton
				label={sending ? "Sending" : scheduled ? "Schedule" : "Send"}
				onClick={() => onSend(scheduled)}
				items={items}
				menuLabel="Send later"
				disabled={disabled}
				below
				note={OPEN_NOTE}
			/>
			{scheduled ? <span className="tabular mt-1 text-sm text-[var(--ink-muted)]">Sends {formatMoment(scheduled)}</span> : null}
			{picking ? (
				<MomentDialog
					title="Send later"
					confirmLabel="Schedule"
					note={OPEN_NOTE}
					onClose={() => setPicking(false)}
					onPick={(moment) => {
						setPicking(false);
						onSend(moment.toISOString());
					}}
				/>
			) : null}
		</div>
	);
}
