import { useCallback, useState } from "react";
import type { MailLineSpacing } from "@shared/types";
import { CardSkeleton } from "../../components/CardSkeleton";
import { Icon } from "../../components/Icon";
import { messageOf } from "../../lib/errors";
import { useLoaded } from "../../lib/use-loaded";
import { Section, SectionError } from "./Section";

type Option = { id: MailLineSpacing; label: string; hint: string };

const OPTIONS: Option[] = [
	{ id: "spaced", label: "Spaced", hint: "Enter leaves an empty line between paragraphs" },
	{ id: "close", label: "Close", hint: "Enter goes to the next line, with no gap" },
];

type WritingSectionProps = {
	onSaved: (message: string) => void;
};

/**
 * What Enter does in the composer. Shift and Enter is always the next line, so
 * either choice can still write the other when a line needs it.
 */
export function WritingSection({ onSaved }: WritingSectionProps) {
	const load = useCallback(() => window.juno.mail.writing.get(), []);
	const loaded = useLoaded(load);
	const [chosen, setChosen] = useState<MailLineSpacing | null>(null);
	const [error, setError] = useState<string | null>(null);

	const current = chosen ?? (loaded.status === "ready" ? loaded.value.lineSpacing : null);

	async function choose(next: MailLineSpacing) {
		if (next === current) return;
		const before = current;
		setChosen(next);
		setError(null);
		try {
			await window.juno.mail.writing.update({ lineSpacing: next });
			onSaved(next === "spaced" ? "Paragraphs are spaced." : "Lines are close together.");
		} catch (cause: unknown) {
			setChosen(before);
			setError(messageOf(cause));
		}
	}

	return (
		<Section
			title="Line spacing"
			anchor="mail-writing"
			description="What Enter does when you write a mail. Shift and Enter always goes to the next line, with no gap."
		>
			{loaded.status === "error" ? (
				<SectionError message={loaded.message} />
			) : current === null ? (
				<CardSkeleton lines={3} framed={false} />
			) : (
				<div role="radiogroup" aria-label="Line spacing" className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-5 p-0.5">
					{OPTIONS.map((option) => (
						<SpacingCard
							key={option.id}
							option={option}
							selected={option.id === current}
							onSelect={() => void choose(option.id)}
						/>
					))}
				</div>
			)}
			<SectionError message={error} />
		</Section>
	);
}

type SpacingCardProps = {
	option: Option;
	selected: boolean;
	onSelect: () => void;
};

function SpacingCard({ option, selected, onSelect }: SpacingCardProps) {
	return (
		<button
			type="button"
			role="radio"
			aria-checked={selected}
			onClick={onSelect}
			className="group flex w-full min-w-0 flex-col items-start gap-2 rounded-[var(--radius-md)] text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--focus)]"
		>
			<span
				aria-hidden
				className={[
					"block w-full overflow-hidden rounded-[var(--radius-lg)] bg-[var(--surface)] transition-shadow duration-[var(--duration-fast)] ease-[var(--ease)]",
					selected
						? "shadow-[0_0_0_2px_var(--accent)]"
						: "shadow-[0_0_0_1px_var(--line-strong)] group-hover:shadow-[0_0_0_1px_var(--ink-faint)]",
				].join(" ")}
			>
				<Preview spacing={option.id} />
			</span>

			<span className="flex flex-col gap-0.5 px-0.5">
				<span className="flex items-center gap-1.5">
					{selected ? <Icon name="check" size={14} className="flex-none text-[var(--accent)]" /> : null}
					<span
						className={[
							"text-dense",
							selected ? "font-[var(--weight-medium)] text-[var(--accent)]" : "text-[var(--ink)]",
						].join(" ")}
					>
						{option.label}
					</span>
				</span>
				<span className="text-sm text-[var(--ink-muted)]">{option.hint}</span>
			</span>
		</button>
	);
}

/**
 * A mail in miniature: a greeting, two paragraphs and a sign-off, drawn as
 * bars. The only difference between the two is the room between paragraphs,
 * which is the whole of the choice.
 */
const PARAGRAPHS = [[38], [92, 84, 56], [88, 70], [44, 30]];

function Preview({ spacing }: { spacing: MailLineSpacing }) {
	return (
		<span
			className={`flex aspect-[180/96] w-full flex-col justify-center px-5 ${spacing === "spaced" ? "gap-[9px]" : "gap-[4px]"}`}
		>
			{PARAGRAPHS.map((lines, index) => (
				<span key={index} className="flex flex-col gap-[4px]">
					{lines.map((width, line) => (
						<span
							key={line}
							className="block h-[4px] rounded-[var(--radius-full)] bg-[var(--line-strong)]"
							style={{ width: `${width}%` }}
						/>
					))}
				</span>
			))}
		</span>
	);
}
