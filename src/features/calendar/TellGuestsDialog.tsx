import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";

type TellGuestsDialogProps = {
	title: string;
	/** True to mail the guests, false to delete and say nothing. */
	onAnswer: (tell: boolean) => void;
	onClose: () => void;
};

/** Asked before an event with invited guests is deleted. Mailing them is never automatic. */
export function TellGuestsDialog({ title, onAnswer, onClose }: TellGuestsDialogProps) {
	return (
		<Dialog title="Tell the guests?" width="narrow" onClose={onClose}>
			<p className="mt-3 text-dense text-[var(--ink-muted)]">
				The guests of "{title}" were invited. Juno can mail them that it changed.
			</p>
			<div className="mt-6 flex justify-end gap-2">
				<Button onClick={() => onAnswer(false)}>Delete only</Button>
				<Button variant="primary" onClick={() => onAnswer(true)}>
					Delete and tell them
				</Button>
			</div>
		</Dialog>
	);
}
