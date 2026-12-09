import type { AgentGrantOptions, AgentGrantScope } from "@shared/types";
import { minutesPhrase } from "@shared/agent-grants";
import { Icon } from "../../components/Icon";

type GrantChoiceProps = {
	offered: AgentGrantOptions;
	scope: AgentGrantScope;
	onScope: (scope: AgentGrantScope) => void;
	ceiling: number;
	onCeiling: (ceiling: number) => void;
	minutes: number;
	onMinutes: (minutes: number) => void;
	disabled?: boolean;
};

const COUNTS = [5, 10, 20, 50, 100];
const TIMES = [15, 30, 60, 120, 240];

/** The steps offered, with the one in use added where it is not a step, and none past the most allowed. */
function steps(list: number[], current: number, max: number): number[] {
	return [...new Set([...list, current])].filter((value) => value <= max).sort((a, b) => a - b);
}

const CHIP =
	"h-[32px] cursor-pointer appearance-none rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--surface)] px-2 text-dense text-[var(--ink)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:border-[var(--line-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] disabled:cursor-default disabled:opacity-50";

/**
 * What a yes covers, chosen on the request itself (decision 96): this one
 * only, the rest of the batch, or anything like it in this conversation, with
 * the count and the time as the line's own controls. The words come from the
 * service, which asks again when either changes.
 */
export function GrantChoice({ offered, scope, onScope, ceiling, onCeiling, minutes, onMinutes, disabled = false }: GrantChoiceProps) {
	return (
		<div role="radiogroup" aria-label="What your yes covers" className="flex flex-col gap-1">
			<p className="pb-1 text-overline uppercase text-[var(--ink-muted)]">What your yes covers</p>
			{offered.options.map((option) => {
				const chosen = option.scope === scope;
				return (
					<div
						key={option.scope}
						className={`rounded-[var(--radius-lg)] border px-3 py-2.5 transition-[border-color,background-color,box-shadow] duration-[var(--duration-base)] ease-[var(--ease-smooth)] ${
							chosen ? "border-[var(--accent)] bg-[var(--surface)] shadow-[var(--shadow-pill)]" : "border-transparent hover:bg-[var(--surface)]/60"
						}`}
					>
						<button
							type="button"
							role="radio"
							aria-checked={chosen}
							disabled={disabled}
							onClick={() => onScope(option.scope)}
							className="flex w-full items-center gap-3 rounded-[var(--radius-sm)] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] disabled:opacity-50"
						>
							<span
								aria-hidden
								className={`flex h-6 w-6 flex-none items-center justify-center rounded-[var(--radius-full)] border-[1.5px] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] ${
									chosen
										? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
										: "border-[var(--line-strong)] bg-[var(--surface)] text-transparent"
								}`}
							>
								<span
									className={`flex transition-[transform,opacity] duration-[var(--duration-quick)] ease-[var(--ease-spring)] ${chosen ? "scale-100 opacity-100" : "scale-50 opacity-0"}`}
								>
									<Icon name="check" size={14} />
								</span>
							</span>
							<span className="text-base">{option.label}</span>
						</button>
						{option.unit && option.subject ? (
							<p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 pl-9 text-dense text-[var(--ink-muted)]">
								<span>Up to</span>
								<select
									aria-label="How many"
									value={ceiling}
									disabled={disabled}
									onChange={(event) => {
										onCeiling(Number(event.target.value));
										onScope(option.scope);
									}}
									className={`tabular ${CHIP}`}
								>
									{steps(COUNTS, ceiling, offered.maxCeiling).map((count) => (
										<option key={count} value={count}>
											{count} {option.unit}
										</option>
									))}
								</select>
								<span className="text-[var(--ink)]">{option.subject}</span>
								<span>for</span>
								<select
									aria-label="For how long"
									value={minutes}
									disabled={disabled}
									onChange={(event) => {
										onMinutes(Number(event.target.value));
										onScope(option.scope);
									}}
									className={`tabular ${CHIP}`}
								>
									{steps(TIMES, minutes, offered.maxMinutes).map((time) => (
										<option key={time} value={time}>
											{minutesPhrase(time)}
										</option>
									))}
								</select>
							</p>
						) : null}
					</div>
				);
			})}
		</div>
	);
}
