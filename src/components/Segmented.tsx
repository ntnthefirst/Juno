import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { clipTo, useRail } from "../lib/use-rail";
import { Icon, type IconName } from "./Icon";

export type SegmentedOption<Id extends string> = {
	id: Id;
	/** Text for a text option. Icon options leave it out and give `name`. */
	label?: ReactNode;
	icon?: IconName;
	/** The spoken name and tooltip, required when there is no text. */
	name?: string;
	/**
	 * Drawn with a lock and not selectable, for a choice that is shown but never
	 * available (the Allow of a permission that always asks).
	 */
	locked?: boolean;
	/** Dimmed and not selectable, with no lock: a choice that does not apply right now. */
	disabled?: boolean;
};

type SegmentedProps<Id extends string> = {
	options: SegmentedOption<Id>[];
	value: Id;
	onChange: (id: Id) => void;
	/** Names the group for a screen reader. */
	label: string;
	/**
	 * Base is the Segmented Control, compact the 28px one for the title bar and
	 * toolbars, icons the View Switch: 40 by 32px glyph options, and icons-compact the View Switch
	 * Compact for the title bar, and tall the Switch that sits beside a 44px field,
	 * as the new event window draws Event | Reminder.
	 */
	size?: "base" | "compact" | "icons" | "icons-compact" | "tall";
	/** Runs the width of its container, the options sharing it equally. */
	fill?: boolean;
};

const FRAME = {
	base: "gap-1 rounded-[var(--radius-lg)] p-1",
	compact: "gap-0.5 rounded-[var(--radius-md)] p-0.5",
	icons: "gap-0.5 rounded-[var(--radius-lg)] p-1",
	"icons-compact": "gap-0.5 rounded-[var(--radius-md)] p-0.5",
	tall: "gap-1 rounded-[var(--radius-lg)] p-1",
};

const OPTION = {
	base: "rounded-[var(--radius-md)] px-4 py-1.5 text-base",
	compact: "rounded-[var(--radius-sm)] px-2.5 py-[3px] text-dense",
	icons: "h-8 w-10 justify-center rounded-[var(--radius-md)]",
	"icons-compact": "h-6 w-8 justify-center rounded-[var(--radius-sm)]",
	tall: "rounded-[var(--radius-md)] px-4 py-2 text-base",
};

/** How far every edge of the pill pulls in while it is held, so it reads as picked up. */
const HELD_GIVE = 1.5;

/** The raised pill's corner, which is the option's own. */
const PILL_RADIUS = {
	base: "var(--radius-md)",
	compact: "var(--radius-sm)",
	icons: "var(--radius-md)",
	"icons-compact": "var(--radius-sm)",
	tall: "var(--radius-md)",
};

/**
 * Switches a view in place: a sunken track with the chosen side raised on the
 * surface colour. Every option is a button, and the group is named.
 *
 * The raised side is one pill that slides to the option picked and takes its
 * width on the way. It is a sheet the size of the track, clipped to the
 * option: a clip is painted and not laid out, so the options are never
 * measured while it moves.
 *
 * It is a rail (`useRail`): a swipe over it steps to the option beside the
 * one picked, and a press that is dragged carries the pill to the option
 * under the pointer, which is picked when it is let go.
 */
export function Segmented<Id extends string>({ options, value, onChange, label, size = "base", fill = false }: SegmentedProps<Id>) {
	const track = useRef<HTMLDivElement>(null);
	const pill = useRef<HTMLSpanElement>(null);
	const ids = useMemo(() => options.filter((option) => !option.locked && !option.disabled).map((option) => option.id), [options]);
	const held = useRail(track, { ids, value, onChange });
	// The pill is under the option being held while there is one, and the choice itself does not change until it is let go.
	const shown = held ?? value;

	const place = useCallback(() => {
		const frame = track.current;
		const sheet = pill.current;
		if (!frame || !sheet) return;
		const chosen = frame.querySelector<HTMLElement>('[data-shown="true"]');
		if (!chosen) {
			sheet.style.opacity = "0";
			return;
		}
		sheet.style.opacity = "1";
		sheet.style.clipPath = clipTo(frame, chosen, PILL_RADIUS[size], frame.dataset.held === "true" ? HELD_GIVE : 0);
	}, [size]);

	// After every render, before it is painted: the choice, the labels or the
	// size may have changed, and reading where the chosen option sits is cheap.
	useLayoutEffect(place);

	// A track that changes size without a render (the window, a font arriving)
	// moves its options, and the pill goes with them at once rather than
	// sliding after them.
	useEffect(() => {
		const frame = track.current;
		if (!frame) return;
		const watch = new ResizeObserver(() => {
			const sheet = pill.current;
			if (!sheet) return;
			sheet.style.transition = "none";
			place();
			void sheet.offsetWidth;
			sheet.style.transition = "";
		});
		watch.observe(frame);
		return () => watch.disconnect();
	}, [place]);

	return (
		<div
			ref={track}
			role="group"
			aria-label={label}
			data-held={held !== null}
			className={`relative ${fill ? "flex w-full" : "inline-flex shrink-0"} items-center bg-[var(--sunken)] ${FRAME[size]}`}
		>
			{/* The shadow is a filter on the wrapper, because a clip cuts off a shadow of its own. */}
			<span aria-hidden className="pointer-events-none absolute inset-0" style={{ filter: "drop-shadow(var(--shadow-pill))" }}>
				<span
					ref={pill}
					className="absolute inset-0 bg-[var(--surface)] opacity-0 transition-[clip-path] duration-[var(--duration-bouncy)] ease-[var(--ease-spring)]"
				/>
			</span>
			{options.map((option) => {
				const active = option.id === value;
				return (
					<button
						key={option.id}
						type="button"
						aria-pressed={active}
						data-shown={option.id === shown}
						data-rail-option={option.locked || option.disabled ? undefined : option.id}
						aria-label={option.name}
						title={option.name}
						disabled={option.locked || option.disabled}
						onClick={() => {
							if (!option.locked && !option.disabled) onChange(option.id);
						}}
						className={[
							"relative flex items-center whitespace-nowrap font-[var(--weight-medium)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)]",
							fill ? "flex-1 justify-center" : "",
							option.disabled ? "opacity-50" : "",
							OPTION[size],
							option.locked
								? "gap-1 cursor-not-allowed text-[var(--ink-faint)]"
								: option.id === shown
									? "text-[var(--ink)]"
									: "text-[var(--ink-muted)] hover:text-[var(--ink)]",
						].join(" ")}
					>
						{option.locked ? <Icon name="lock" size={12} /> : option.icon ? <Icon name={option.icon} size={16} /> : null}
						{option.label}
					</button>
				);
			})}
		</div>
	);
}
