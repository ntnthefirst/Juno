import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import { Icon } from "../components/Icon";
import { Toast } from "../components/Toast";
import { Tooltip } from "../components/Tooltip";
import { isOwnDrag } from "../lib/document-drag";
import { messageOf } from "../lib/errors";
import { announceRecordsChanged } from "../lib/new-record";
import { announceDocumentsChanged } from "../lib/pdf-drop";
import { SCREEN_COMBOS, formatCombo } from "../lib/shortcuts";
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
/** How much of the next mode shows past the active one while folded. */
const PEEK = 18;
/** How long the row stays open after a pick, so the pill is seen sliding to it. */
const SETTLE_MS = 250;

/**
 * The five modes at the left of the title bar (decision 92). At rest only the
 * mode on show is drawn, as a white pill, with the next one peeking out from
 * under a fade. Under the pointer, or with the focus inside, all five open
 * over the title bar without moving anything beside them. Wide windows show
 * the names, narrower ones the icons, and each has its name in a tooltip and
 * its shortcut, Ctrl 1 to 5.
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
	const pill = useRef<HTMLSpanElement>(null);
	const buttons = useRef(new Map<string, HTMLButtonElement>());
	const [carried, setCarried] = useState<Carried | null>(null);
	const [dropOpen, setDropOpen] = useState<{ place: DropPlace; x: number; y: number } | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const open = hovered || focused || carried !== null;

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

	// The white pill in the open row is one element that slides under the mode
	// on show (decision 92), placed from the button it sits under. Written to
	// the element directly: it is a position, not state anything else reads.
	useLayoutEffect(() => {
		const target = buttons.current.get(current);
		const element = pill.current;
		if (!target || !element) return;
		element.style.width = `${target.offsetWidth}px`;
		element.style.transform = `translateX(${target.offsetLeft}px)`;
	}, [current, labels]);

	function leave() {
		window.clearTimeout(fold.current);
		fold.current = window.setTimeout(() => setHovered(false), FOLD_MS);
	}

	const active = MODES.find((mode) => mode.id === current) ?? MODES[0]!;
	const rest = MODES.filter((mode) => mode.id !== active.id);

	return (
		<>
			<div
				data-modes
				className="no-drag relative flex-none"
				onPointerEnter={enter}
				onPointerLeave={leave}
				onFocus={() => setFocused(true)}
				onBlur={(event) => {
					if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
				}}
			>
				{/* At rest: the mode on show and a glimpse of the next. It holds the space, so opening moves nothing. */}
				<div
					aria-hidden
					className={[
						"relative flex h-8 items-center gap-0.5 overflow-hidden rounded-[9px] bg-[var(--sunken)] p-0.5 transition-opacity duration-[var(--duration-fast)] ease-[var(--ease)]",
						open ? "opacity-0" : "opacity-100",
					].join(" ")}
				>
					<ModePill icon={active.icon} label={labels ? active.label : null} selected={onPage} />
					<span className="flex overflow-hidden" style={{ width: PEEK }}>
						{rest.slice(0, 1).map((mode) => (
							<span key={mode.id} className="flex h-7 w-6 flex-none items-center justify-center text-[var(--ink-muted)]">
								<Icon name={mode.icon} size={16} />
							</span>
						))}
					</span>
					<span className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-linear-to-r from-transparent to-[var(--sunken)]" />
				</div>

				{/* Open: all five, in their own order, laid over the title bar. */}
				<nav
					aria-label="Modes"
					className={[
						"absolute top-0 left-0 z-40 flex h-8 origin-left items-center gap-0.5 rounded-[9px] bg-[var(--sunken)] p-0.5",
						"transition-[opacity,transform] duration-[var(--duration-base)] ease-[var(--ease-smooth)]",
						open ? "scale-100 opacity-100 shadow-[var(--shadow-popover)]" : "pointer-events-none scale-[0.98] opacity-0",
					].join(" ")}
				>
					<span
						ref={pill}
						aria-hidden
						className="pointer-events-none absolute top-0.5 left-0 h-7 rounded-[7px] bg-[var(--surface)] shadow-[var(--shadow-pill)] ring-1 ring-[var(--line)] transition-transform duration-[var(--duration-quick)] ease-[var(--ease-smooth)]"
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
									mode.id === current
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

type ModePillProps = {
	icon: (typeof MODES)[number]["icon"];
	label: string | null;
	selected: boolean;
};

/** The folded mode: the same white pill the open row draws, so opening does not change it. */
function ModePill({ icon, label, selected }: ModePillProps) {
	return (
		<span
			className={[
				"flex h-7 flex-none items-center gap-1.5 rounded-[7px] bg-[var(--surface)] text-dense font-[var(--weight-medium)] whitespace-nowrap text-[var(--ink)] shadow-[var(--shadow-pill)] ring-1 ring-[var(--line)]",
				label ? "px-3" : "w-[38px] justify-center",
			].join(" ")}
		>
			<Icon name={icon} size={16} className={selected ? "text-[var(--accent)]" : undefined} />
			{label ? <span>{label}</span> : null}
		</span>
	);
}
