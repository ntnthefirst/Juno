type MeetingJoinProps = {
	url: string;
};

/** Join, and the link itself under it. It opens in the browser the way every outside link does. */
export function MeetingJoin({ url }: MeetingJoinProps) {
	return (
		<div className="py-2">
			<a
				href={url}
				target="_blank"
				rel="noopener noreferrer"
				className="inline-flex h-[32px] items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent)] px-4 text-dense font-[var(--weight-medium)] text-[var(--accent-ink)] transition-[background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:scale-[0.97]"
			>
				Join
			</a>
			<span data-selectable className="mt-1.5 block break-all text-sm text-[var(--ink-muted)]">
				{url}
			</span>
		</div>
	);
}
