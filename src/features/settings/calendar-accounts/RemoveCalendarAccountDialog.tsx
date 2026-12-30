import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";

type RemoveCalendarAccountDialogProps = {
	host: string;
	onClose: () => void;
	onRemove: (keepEvents: boolean) => void;
};

export function RemoveCalendarAccountDialog({ host, onClose, onRemove }: RemoveCalendarAccountDialogProps) {
	return (
		<Dialog title="Remove calendar account" onClose={onClose} width="narrow">
			<p className="mt-4 text-[var(--ink-muted)]">
				Juno forgets the password for {host}. Keep its events here as your own, or remove them from Juno. Nothing
				changes on the server.
			</p>
			<div className="mt-6 flex flex-wrap justify-end gap-2">
				<Button onClick={onClose}>Cancel</Button>
				<Button onClick={() => onRemove(true)}>Keep events</Button>
				<Button variant="danger" onClick={() => onRemove(false)}>
					Remove events
				</Button>
			</div>
		</Dialog>
	);
}
