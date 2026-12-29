import { Icon, type IconName } from "../../components/Icon";

type FollowupLineProps = {
	icon: IconName;
	text: string;
	action: string;
	onAction: () => void;
};

/** One quiet line under a conversation's subject: what it is waiting for, and the way to stop. */
export function FollowupLine({ icon, text, action, onAction }: FollowupLineProps) {
	return (
		<div className="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-[var(--ink-muted)]">
			<Icon name={icon} size={14} className="flex-none" />
			<span className="tabular min-w-0 truncate">{text}</span>
			<button
				type="button"
				onClick={onAction}
				className="h-8 shrink-0 rounded-[var(--radius-md)] px-2 text-[var(--accent)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--accent-soft)]"
			>
				{action}
			</button>
		</div>
	);
}
