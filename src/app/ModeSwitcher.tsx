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
/** The modes in the order they are drawn, which is the order a swipe steps through. */
const MODE_IDS = MODES.map((mode) => mode.id);

/**
 * The five modes at the left of the title bar (decision 92), all five on show
 * at all times (decision 107): the row never folds, so it answers the first
 * press every time and lies over nothing beside it. The mode on show is a
 * white pill. Wide windows show the names, narrower ones the icons, and each
 * has its name in a tooltip and its shortcut, Ctrl 1 to 5.
 *
 * The row is a rail (`useRail`): a swipe or a wheel over it steps to the mode
 * beside the one on show, and a press that is dragged carries the pill to the
 * mode under the pointer, which opens when it is let go.
 *
 * While a conversation or a document is dragged, Clients and Projects take
 * the drop (decision 90): resting on one opens its list under it, and letting
 * go on a row files it there without leaving the screen.
 */
export function ModeSwitcher({ current, onPage, onSelect }: ModeSwitcherProps) {
	const labels = useWindowWidth() === "wide";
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

	// The white pill is one element that slides under the mode on show
	// (decision 92), placed from the button it sits under and written to the
	// element directly: it is a position, not state anything else reads.
	// Measured again when the row changes size, which is what a font arriving
	// late does.
	useLayoutEffect(() => {
		const place = () => {
			const under = buttons.current.get(shown) ?? buttons.current.get(current);
			const element = pill.current;
			if (!under || !element) return;
			element.style.width = `${under.offsetWidth}px`;
			// Held, it is a little smaller than the mode it is over, so it reads as picked up.
			element.style.transform = `translateX(${under.offsetLeft}px)${held === null ? "" : " scale(0.94)"}`;
		};
		place();
		const watch = new ResizeObserver(place);
		if (strip.current) watch.observe(strip.current);
		return () => watch.disconnect();
	}, [current, shown, held, labels]);

	return (
		<>
			{/* The one part of the title bar that is not a drag region: a row laid over a drag region gets no pointer at all. */}
			<div ref={frame} data-modes className="no-drag relative h-8 flex-none">
				<nav aria-label="Modes" className="h-8 w-max rounded-[9px] bg-[var(--sunken)]">
					<div ref={strip} className="relative flex h-8 items-center gap-0.5 p-0.5">
					<span
						ref={pill}
						aria-hidden
						className={[
							"pointer-events-none absolute top-0.5 left-0 h-7 rounded-[7px] bg-[var(--surface)] shadow-[var(--shadow-pill)] ring-1 ring-[var(--line)] transition-transform duration-[var(--duration-bouncy)] ease-[var(--ease-spring)]",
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
								onClick={() => onSelect(mode.id)}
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
					</div>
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
