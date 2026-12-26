import { FileTypeIcon } from "./FileTypeIcon";

type NoCanvasProps = {
	/** The file's name, for its icon. */
	name: string;
	reason: string;
};

/** Stands where a model or a drawing would be when this computer cannot draw it, as a file with no preview does. */
export function NoCanvas({ name, reason }: NoCanvasProps) {
	return (
		<div className="animate-fade flex h-full flex-col items-center justify-center gap-3 bg-[var(--sunken)] p-8 text-center">
			<span className="flex h-16 w-16 items-center justify-center rounded-[var(--radius-lg)] bg-[var(--surface)]">
				<FileTypeIcon filename={name} size={28} />
			</span>
			<p className="text-base font-[var(--weight-medium)]">No preview for this file</p>
			<p className="max-w-[52ch] text-sm text-[var(--ink-muted)]">{reason}</p>
		</div>
	);
}
