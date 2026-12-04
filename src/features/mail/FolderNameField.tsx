import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";

type FolderNameFieldProps = {
	/** The name a folder being renamed has now. Empty for a new one. */
	initial: string;
	/** How deep in the tree the row sits, as the folder rows count it. */
	depth: number;
	/** Says what the field is for to a screen reader: "New folder", "Rename Offertes". */
	label: string;
	/** Makes or renames the folder on the server. Rejecting leaves the field open to try again. */
	onCommit: (name: string) => Promise<void>;
	onCancel: () => void;
};

/** A menu that closes hands the focus back to what opened it, a beat after the field has taken it. */
const SETTLE_MS = 200;

/**
 * A folder's name, typed where the folder is in the list (the way a file
 * manager names a new folder). Enter keeps it, Escape or leaving the field
 * gives it up, and an empty name is the same as giving up. While the server
 * is asked the field waits, and when the server refuses it stays open with
 * what was typed.
 */
export function FolderNameField({ initial, depth, label, onCommit, onCancel }: FolderNameFieldProps) {
	const [name, setName] = useState(initial);
	const [busy, setBusy] = useState(false);
	const field = useRef<HTMLInputElement>(null);
	const mounted = useRef(0);

	useEffect(() => {
		mounted.current = performance.now();
		const input = field.current;
		if (!input) return;
		input.focus();
		input.select();
		input.scrollIntoView({ block: "nearest" });
	}, []);

	async function commit() {
		if (busy) return;
		const typed = name.trim();
		if (typed === "" || typed === initial) return onCancel();
		setBusy(true);
		try {
			await onCommit(typed);
		} catch {
			// The screen has said why. The name is still here to change.
			setBusy(false);
			field.current?.focus();
		}
	}

	return (
		<div className="flex items-center" style={{ paddingLeft: `calc(var(--space-2) * ${depth})` }}>
			<div className="flex h-10 min-w-0 flex-1 items-center gap-3 rounded-[var(--radius-md)] bg-[var(--surface)] pr-2 pl-4 text-[var(--ink)] outline-2 -outline-offset-2 outline-[var(--focus)]">
				<Icon name={busy ? "sync" : "projects"} size={16} className={busy ? "animate-spin text-[var(--ink-muted)]" : undefined} />
				<input
					ref={field}
					value={name}
					readOnly={busy}
					aria-label={label}
					placeholder="Folder name"
					spellCheck={false}
					onChange={(event) => setName(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") {
							event.preventDefault();
							void commit();
						} else if (event.key === "Escape") {
							event.preventDefault();
							event.stopPropagation();
							if (!busy) onCancel();
						}
					}}
					onBlur={() => {
						if (busy) return;
						if (performance.now() - mounted.current < SETTLE_MS) {
							field.current?.focus();
							return;
						}
						onCancel();
					}}
					className="min-w-0 flex-1 bg-transparent text-base text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)]"
				/>
			</div>
		</div>
	);
}
