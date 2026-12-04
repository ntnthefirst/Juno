import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import { Icon } from "../components/Icon";
import { Toast } from "../components/Toast";
import { Tooltip } from "../components/Tooltip";
import { isOwnDrag } from "../lib/document-drag";
import { messageOf } from "../lib/errors";
import { announceRecordsChanged } from "../lib/new-record";
import { announceDocumentsChanged } from "../lib/pdf-drop";
import { SCREEN_COMBOS, formatCombo } from "../lib/shortcuts";
import { useRail } from "../lib/use-rail";
import { useWindowWidth } from "../lib/use-window-width";
import { DropFlyout, type DropTarget } from "./DropFlyout";
import { carriedBy, dropMessage, type Carried, type DropPayload, type DropPlace } from "./rail-drop";
import { MODES, type ModeId } from "./screens";

type ModeSwitcherProps = {
	/** The mode on show, or the one the open screen belongs to. */
	current: ModeId;
	/** Lit as the page: false while a screen that is not a mode (the agent, reminders) is open. */
	onPage: boolean;
	onSelect: (mode: ModeId) => void;
};

/** The modes a conversation or a document can be dropped on, and what each files under. */
const DROP_PLACES: Partial<Record<ModeId, DropPlace>> = { clients: "client", projects: "project" };

/** A drag repeats `dragover` while it is over the window, so silence this long means it ended or left. */
const DRAG_GONE_MS = 300;
/** How long the pointer may be off the modes and the list before the list closes. */
const LEAVE_MS = 400;
/** How long the pointer may leave the open modes before they fold, so a diagonal move does not close them. */
const FOLD_MS = 160;
/** The folded row is this much wider than the mode on show: the gap, and the next mode's icon under the fade. */
const PEEK = 34;
/** The row's own padding, which the mode on show keeps at its left while folded. */
const INSET = 2;
/** How long the row stays open after a pick, so the pill is seen sliding to it. */
const SETTLE_MS = 250;
/** The modes in the order they are drawn, which is the order a swipe steps through. */
const MODE_IDS = MODES.map((mode) => mode.id);

/**
 * The five modes at the left of the title bar (decision 92). At rest only the
 * mode on show is drawn, as a white pill, with the next one peeking out from
 * under a fade. Under the pointer, or with the focus inside, the row unrolls
 * to all five over the title bar without moving anything beside it, and rolls
 * back around the mode on show when the pointer leaves. Wide windows show
 * the names, narrower ones the icons, and each has its name in a tooltip and
 * its shortcut, Ctrl 1 to 5.
 *
 * The row is a rail (`useRail`): a swipe or a wheel over it steps to the mode
 * beside the one on show, and a press that is dragged carries the pill to the
 * mode under the pointer, which opens when it is let go.
 *
 * While a conversation or a document is dragged, the modes open and Clients
 * and Projects take the drop (decision 90): resting on one opens its list
 * under it, and letting go on a row files it there without leaving the screen.
 */
export function ModeSwitcher({ current, onPage, onSelect }: ModeSwitcherProps) {
	const labels = useWindowWidth() === "wide";
	const [hovered, setHovered] = useState(false);
	const [focused, setFocused] = useState(false);
	const fold = useRef<number | undefined>(undefined);
	const frame = useRef<HTMLDivElement>(null);
	const strip = useRef<HTMLDivElement>(null);
	const pill = useRef<HTMLSpanElement>(null);
	const buttons = useRef(new Map<string, HTMLButtonElement>());
	const [carried, setCarried] = useState<Carried | null>(null);
	const [dropOpen, setDropOpen] = useState<{ place: DropPlace; x: number; y: number } | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const held = useRail(frame, { ids: MODE_IDS, value: current, onChange: onSelect, vertical: true });
	// The pill sits under the mode being held while there is one. The mode on show does not change until it is let go.
	const shown = held ?? current;
	const open = hovered || focused || carried !== null || held !== null;

	useEffect(() => () => window.clearTimeout(fold.current), []);

	useEffect(() => {
		let gone: number | undefined;
		let leaving: number | undefined;
		const end = () => {
			window.clearTimeout(gone);
			window.clearTimeout(leaving);
			leaving = undefined;
			setCarried(null);
			setDropOpen(null);
		};
		const over = (event: globalThis.DragEvent) => {
			const kind = carriedBy(Array.from(event.dataTransfer?.types ?? []), isOwnDrag());
			if (!kind) return;
			setCarried(kind);
			window.clearTimeout(gone);
			gone = window.setTimeout(end, DRAG_GONE_MS);
			const target = event.target instanceof Element ? event.target : null;
			if (target?.closest("[data-modes], [data-drop-list]")) {
				window.clearTimeout(leaving);
				leaving = undefined;
			} else if (leaving === undefined) {
				leaving = window.setTimeout(() => {
					leaving = undefined;
					setDropOpen(null);
				}, LEAVE_MS);
			}
		};
		window.addEventListener("dragover", over);
		window.addEventListener("drop", end);
		window.addEventListener("dragend", end);
		return () => {
			window.removeEventListener("dragover", over);
			window.removeEventListener("drop", end);
			window.removeEventListener("dragend", end);
			window.clearTimeout(gone);
			window.clearTimeout(leaving);
		};
	}, []);

	function arm(place: DropPlace, event: DragEvent<HTMLButtonElement>) {
		const box = event.currentTarget.getBoundingClientRect();
		setDropOpen((now) => (now?.place === place ? now : { place, x: box.left, y: box.bottom + 6 }));
	}

	async function fileUnder(place: DropPlace, target: DropTarget, payload: DropPayload) {
		setCarried(null);
		setDropOpen(null);
		try {
			if (payload.kind === "threads") {
				for (const id of payload.ids) {
					if (place === "client") await window.juno.mail.threads.linkClient(id, target.id);
					else await window.juno.mail.threads.linkProject(id, target.id);
				}
				announceRecordsChanged();
			} else {
				const input = place === "client" ? { clientId: target.id, projectId: null } : { clientId: target.clientId, projectId: target.id };
				if (payload.ids.length === 1) await window.juno.documents.move(payload.ids[0]!, input);
				else await window.juno.documents.moveMany(payload.ids, input);
				announceDocumentsChanged();
			}
			setNotice(dropMessage(payload.kind, payload.ids.length, target.name));
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	function enter() {
		window.clearTimeout(fold.current);
		setHovered(true);
	}

	// The white pill is one element that slides under the mode on show
	// (decision 92), placed from the button it sits under, and the folded row
	// is the open one moved so that button is at its left and clipped just past
	// it. Both are written to the elements directly: they are positions, not
	// state anything else reads. Measured again when the row changes size,
	// which is what a font arriving late does.
	useLayoutEffect(() => {
		const place = () => {
			const target = buttons.current.get(current);
			const under = buttons.current.get(shown) ?? target;
			const element = pill.current;
			const box = frame.current;
			const row = strip.current;
			if (!target || !under || !element || !box || !row) return;
			element.style.width = `${under.offsetWidth}px`;
			// Held, it is a little smaller than the mode it is over, so it reads as picked up.
			element.style.transform = `translateX(${under.offsetLeft}px)${held === null ? "" : " scale(0.94)"}`;
			const folded = target.offsetWidth + PEEK;
			box.style.setProperty("--fold-w", `${folded}px`);
			box.style.setProperty("--fold-x", `${target.offsetLeft - INSET}px`);
			box.style.setProperty("--full-w", `${row.offsetWidth}px`);
			box.style.setProperty("--fold-scale", String(folded / row.offsetWidth));
		};
		place();
		const watch = new ResizeObserver(place);
		if (strip.current) watch.observe(strip.current);
		return () => watch.disconnect();
	}, [current, shown, held, labels]);

	function leave() {
		window.clearTimeout(fold.current);
		fold.current = window.setTimeout(() => setHovered(false), FOLD_MS);
	}

	// Opening takes its time and folding is quicker, and everything that moves
	// shares one curve and one length, so the row, its clip, the fade and the
	// pill stay in step.
	const motion = `${open ? "duration-[var(--duration-quick)]" : "duration-[calc(var(--duration-quick)*0.6)]"} ease-[var(--ease-smooth)]`;
	// The pill is the one thing that bounces, and only while the row is open:
	// folded, the row moves under it by the same distance, and two curves
	// would show as the pill drifting in its window.
	const pillMotion = open ? "duration-[var(--duration-bouncy)] ease-[var(--ease-spring)]" : motion;

	return (
		<>
			{/*
				The box is as wide as what is drawn: the folded row at rest, all five
				while open, with a margin that gives the difference back so nothing
				beside it moves. It is the one part of the title bar that is not a
				drag region, and a row laid over a drag region gets no pointer at
				all: the modes would close under it and take no click.
			*/}
			<div
				ref={frame}
				data-modes
				data-open={open}
				className="no-drag relative h-8 flex-none"
				style={
					open
						? { width: "var(--full-w)", marginRight: "calc(var(--fold-w) - var(--full-w))" }
						: { width: "var(--fold-w)" }
				}
				onPointerEnter={enter}
				onPointerLeave={leave}
				onFocus={() => setFocused(true)}
				onBlur={(event) => {
					if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
				}}
			>
				{/* The open row's shadow. A clip cuts a shadow off, so it is drawn apart and grows with the clip. */}
				<span
					aria-hidden
					className={[
						"pointer-events-none absolute top-0 left-0 z-40 h-8 origin-left rounded-[9px] shadow-[var(--shadow-popover)] transition-[opacity,transform]",
						motion,
						open ? "opacity-100" : "opacity-0",
					].join(" ")}
					style={{ width: "var(--full-w)", transform: open ? "scaleX(1)" : "scaleX(var(--fold-scale))" }}
				/>
				{/*
					One row for both states. Folded, it is moved so the mode on show is
					at the left and clipped just past it, with the next one under a
					fade. Open, the clip runs out to the right and the row slides to
					its own order. A clip is painted, not laid out, so nothing is
					measured while it moves.
				*/}
				<nav
					aria-label="Modes"
					className={["absolute top-0 left-0 z-40 h-8 w-max rounded-[9px] bg-[var(--sunken)] transition-[clip-path]", motion].join(" ")}
					style={{ clipPath: open ? "inset(0 0 0 0 round 9px)" : "inset(0 calc(100% - var(--fold-w)) 0 0 round 9px)" }}
				>
					<div
						ref={strip}
						className={["relative flex h-8 items-center gap-0.5 p-0.5 transition-transform", motion].join(" ")}
						style={{ transform: open ? "translateX(0)" : "translateX(calc(-1 * var(--fold-x)))" }}
					>
					<span
						ref={pill}
						aria-hidden
						className={[
							"pointer-events-none absolute top-0.5 left-0 h-7 rounded-[7px] bg-[var(--surface)] shadow-[var(--shadow-pill)] ring-1 ring-[var(--line)] transition-transform",
							pillMotion,
						].join(" ")}
					/>
					{MODES.map((mode) => {
						const place = carried ? DROP_PLACES[mode.id] : undefined;
						const lit = place !== undefined && dropOpen?.place === place;
						const combo = SCREEN_COMBOS[mode.id];
						return (
							<Tooltip
								key={mode.id}
								label={mode.label}
								keys={combo ? formatCombo(combo) : undefined}
								side="bottom"
								disabled={labels}
								className="flex"
							>
							<button
								ref={(element) => {
									if (element) buttons.current.set(mode.id, element);
									else buttons.current.delete(mode.id);
								}}
								type="button"
								data-nav={mode.id}
								data-rail-option={mode.id}
								data-drop-place={place}
								aria-current={mode.id === current && onPage ? "page" : undefined}
								aria-label={labels ? undefined : mode.label}
								onClick={() => {
									onSelect(mode.id);
									window.clearTimeout(fold.current);
									fold.current = window.setTimeout(() => setHovered(false), SETTLE_MS);
								}}
								onDragEnter={place ? (event) => arm(place, event) : undefined}
								onDragOver={place ? (event) => arm(place, event) : undefined}
								className={[
									"relative flex h-7 flex-none items-center gap-1.5 rounded-[7px] text-dense font-[var(--weight-medium)] whitespace-nowrap transition-[color,background-color,box-shadow,transform] duration-[var(--duration-fast)] ease-[var(--ease)] active:scale-[0.97]",
									labels ? "px-3" : "w-[38px] justify-center",
									mode.id === shown
										? "text-[var(--ink)]"
										: "text-[var(--ink-muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)]",
									place ? (lit ? "ring-1 ring-[var(--accent)] text-[var(--accent)]" : "ring-1 ring-[var(--line-strong)]") : "",
								].join(" ")}
							>
								<Icon name={mode.icon} size={16} className={mode.id === current && onPage ? "text-[var(--accent)]" : undefined} />
								{labels ? <span>{mode.label}</span> : null}
							</button>
							</Tooltip>
						);
					})}
					{/* After the last mode the first one peeks, so the folded row always shows there is more. */}
					<span aria-hidden className="pointer-events-none absolute top-0.5 left-full flex h-7 items-center pl-3 text-[var(--ink-muted)]">
						<Icon name={MODES[0]!.icon} size={16} />
					</span>
					</div>
					<span
						aria-hidden
						className={[
							"pointer-events-none absolute inset-y-0 left-0 w-6 bg-linear-to-r from-transparent to-[var(--sunken)] transition-[opacity,transform]",
							motion,
							open ? "opacity-0" : "opacity-100",
						].join(" ")}
						style={{ transform: open ? "translateX(calc(var(--full-w) - 100%))" : "translateX(calc(var(--fold-w) - 100%))" }}
					/>
				</nav>
			</div>
			{dropOpen && carried ? (
				<DropFlyout
					key={dropOpen.place}
					place={dropOpen.place}
					carried={carried}
					anchor={{ x: dropOpen.x, y: dropOpen.y }}
					onDrop={(target, payload) => void fileUnder(dropOpen.place, target, payload)}
				/>
			) : null}
			{notice ? <Toast message={notice} onDismiss={() => setNotice(null)} /> : null}
		</>
	);
}
