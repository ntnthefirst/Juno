import type { Ref } from "react";
import { Icon, type IconName } from "../components/Icon";

export type StatusTone = "muted" | "ink" | "accent" | "ok" | "risk";

type StatusItemProps = {
	/** A stable hook for the smoke run and the walkthrough, which cannot match on a label that changes. */
	navId?: string;
	/** A glyph before the label, or a coloured dot when `dot` is set instead. */
	icon?: IconName;
	dot?: StatusTone;
	/** The dot pulses while something is under way, such as a sync. */
	busy?: boolean;
	label: string;
	/** The second, quieter half: "synced 2 min ago", "5 waiting". */
	detail?: string | null;
	detailTone?: StatusTone;
	/** Left out when the window is too narrow for it; the accessible name still has it. */
	showDetail?: boolean;
	/** Left out when the window is tiny: only the glyph or the dot, and a count if the detail is one. */
	showLabel?: boolean;
	ariaLabel: string;
	expanded?: boolean;
	onClick: () => void;
	buttonRef?: Ref<HTMLButtonElement>;
	/** The detail is a number that ticks, such as a clock. */
	tabular?: boolean;
};

const TONE: Record<StatusTone, string> = {
	muted: "text-[var(--ink-muted)]",
	ink: "text-[var(--ink)]",
	accent: "text-[var(--accent)]",
	ok: "text-[var(--ok)]",
	risk: "text-[var(--risk)]",
};

const DOT: Record<StatusTone, string> = {
	muted: "bg-[var(--ink-faint)]",
	ink: "bg-[var(--ink)]",
	accent: "bg-[var(--accent)]",
	ok: "bg-[var(--ok)]",
	risk: "bg-[var(--risk)]",
};

/**
 * One thing the status bar says (decision 92): a glyph or a dot, a name and a
 * quieter detail. Every item is a button, and what it opens rises above it.
 */
export function StatusItem({
	navId,
	icon,
	dot,
	busy = false,
	label,
	detail,
	detailTone = "muted",
	showDetail = true,
	showLabel = true,
	ariaLabel,
	expanded,
	onClick,
	buttonRef,
	tabular = false,
}: StatusItemProps) {
	return (
		<button
			ref={buttonRef}
			type="button"
			data-nav={navId}
			onClick={onClick}
			aria-label={ariaLabel}
			aria-haspopup={expanded === undefined ? undefined : "dialog"}
			aria-expanded={expanded}
			className={[
				"flex h-[22px] min-w-0 flex-none items-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-sm whitespace-nowrap text-[var(--ink-muted)]",
				"transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] hover:text-[var(--ink)] active:scale-[0.97]",
				expanded ? "bg-[var(--hover)] text-[var(--ink)]" : "",
			].join(" ")}
		>
			{dot ? (
				<span aria-hidden className={["h-1.5 w-1.5 flex-none rounded-[var(--radius-full)]", DOT[dot], busy ? "animate-skeleton" : ""].join(" ")} />
			) : icon ? (
				<Icon name={icon} size={14} className="flex-none" />
			) : null}
			{showLabel ? <span className="min-w-0 truncate">{label}</span> : null}
			{detail && showDetail ? (
				<span className={["flex-none", TONE[detailTone], tabular ? "tabular" : ""].join(" ")}>{detail}</span>
			) : null}
		</button>
	);
}
