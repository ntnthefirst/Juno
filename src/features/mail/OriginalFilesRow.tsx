import { Checkbox } from "../../components/Checkbox";
import { formatBytes } from "./format";

type OriginalFilesRowProps = {
	/** Whether anything of the original goes along now. */
	included: boolean;
	/** How many of the original's files go along, and how many it has. */
	count: number;
	total: number;
	/** Their size together, or null when a document is among them, whose size is not known here. */
	bytes: number | null;
	/** True while they are being put on or taken off. */
	busy: boolean;
	onChange: (include: boolean) => void;
};

/** The line above a forward's attachments that takes the original's files along, or leaves them all out. */
export function OriginalFilesRow({ included, count, total, bytes, busy, onChange }: OriginalFilesRowProps) {
	const files = total === 1 ? "1 file" : `${total} files`;
	const amount = included && count < total ? `${count} of ${files}` : files;
	return (
		<label
			className="flex cursor-pointer items-center gap-3 border-b border-[var(--line)] px-2"
			style={{ height: "var(--row-height)" }}
		>
			<Checkbox checked={included} disabled={busy} onChange={(event) => onChange(event.target.checked)} />
			<span className="min-w-0 flex-1 truncate text-dense">Include the attachments of the original message</span>
			<span className="tabular shrink-0 text-micro text-[var(--ink-muted)]">
				{bytes === null ? amount : `${amount}, ${formatBytes(bytes)}`}
			</span>
		</label>
	);
}
