import type { StatusTone } from "./StatusItem";

type StatusDotProps = {
	tone: StatusTone;
	/** Pulses while something is under way, such as a sync. */
	busy?: boolean;
};

const DOT: Record<StatusTone, string> = {
	muted: "bg-[var(--ink-faint)]",
	ink: "bg-[var(--ink)]",
	accent: "bg-[var(--accent)]",
	ok: "bg-[var(--ok)]",
	risk: "bg-[var(--risk)]",
};

/** The 6px dot that says how something is doing: in the status bar, and beside each account in its panel. */
export function StatusDot({ tone, busy = false }: StatusDotProps) {
	return <span aria-hidden className={["h-1.5 w-1.5 flex-none rounded-[var(--radius-full)]", DOT[tone], busy ? "animate-skeleton" : ""].join(" ")} />;
}
