import { Icon, type IconName } from "./Icon";

type SwipeActionProps = {
	icon: IconName;
	label: string;
	/** Quiet for something filed away, warn for a mark, risk for a delete. */
	tone: "quiet" | "warn" | "risk";
	onClick: () => void;
};

const TONE = {
	quiet: "bg-[var(--line-strong)] text-[var(--ink)]",
	warn: "bg-[var(--warn)] text-[var(--paper)]",
	risk: "bg-[var(--risk)] text-[var(--paper)]",
};

/**
 * One of the actions a swiped row uncovers (`lib/use-swipe-reveal.ts`): a
 * pill in the action's colour with its name under it, as a phone's mail
 * draws them. It is out of the tab order, because it is only there while a
 * row is swiped open, and every action it offers has a key and a menu item.
 */
export function SwipeAction({ icon, label, tone, onClick }: SwipeActionProps) {
	return (
		<button
			type="button"
			tabIndex={-1}
			data-swipe-action
			// A press here is not a press on the row under it.
			onMouseDown={(event) => event.stopPropagation()}
			onClick={(event) => {
				event.stopPropagation();
				onClick();
			}}
			className="group/action flex w-[52px] flex-none flex-col items-center gap-0.5"
		>
			<span
				className={[
					"flex h-8 w-12 items-center justify-center rounded-[var(--radius-lg)] transition-transform duration-[var(--duration-fast)] ease-[var(--ease)] group-active/action:scale-90",
					TONE[tone],
				].join(" ")}
			>
				<Icon name={icon} size={16} />
			</span>
			<span className="max-w-full truncate text-micro text-[var(--ink-muted)]">{label}</span>
		</button>
	);
}
