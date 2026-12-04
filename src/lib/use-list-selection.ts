import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { bandSelection, startBand } from "./band-select";
import { listCommandFor, stepFor, type ListCommand } from "./list-keys";
import {
	clickSelection,
	moveSelection,
	NO_SELECTION,
	pruneSelection,
	selectEverything,
	selectOnly,
	type ListSelection,
	type Step,
} from "./list-selection";

/** How many rows Page Up and Page Down go. */
const PAGE_ROWS = 10;
/** How long a pause ends a word typed to find a row. */
const TYPE_AHEAD_MS = 700;

export type ListSelectionOptions = {
	/** The ids in the order the list draws them, which is what a Shift run and the arrows go by. */
	ordered: readonly string[];
	/** How many tiles a grid has across. One, or left out, for a list. */
	columns?: number;
	/**
	 * A plain click on a row, or Enter (decision 92: one click opens). A click
	 * with Ctrl, Cmd or Shift only selects, so a selection can still be built.
	 */
	onOpen?: (id: string) => void;
	/**
	 * One row became the whole selection, for a list that shows its row beside
	 * itself. Null when the selection was let go of. `how` tells a press of an
	 * arrow, which may be one of many in a row, from a click.
	 */
	onShow?: (id: string | null, how: "click" | "keys") => void;
	/**
	 * How long the arrows have to rest before `onShow` hears of the row they
	 * landed on, for a list whose row is costly to show. A click is never held.
	 */
	showAfterKeys?: number;
	/** Delete, on what is selected. */
	onDelete?: (ids: string[]) => void;
	/** The other list keys: Space, F2, Ctrl C, X, V and D. */
	onCommand?: (command: ListCommand, ids: string[]) => void;
	/**
	 * A key the list does not know, for a screen with keys of its own. True when
	 * it took the key, and `next` or `previous` to move as the arrows do.
	 */
	onKey?: (event: KeyboardEvent, ids: string[], focus: string | null) => boolean | "next" | "previous";
	/**
	 * Every id the list matches, for a list that draws only part of them.
	 * Ctrl A asks for these; without it, it takes the rows on show.
	 */
	allIds?: () => Promise<readonly string[]>;
	/** Keeps selected ids the list no longer draws, for a list that pages. */
	keep?: boolean;
	/** What a row is called, so typing its first letters goes to it. */
	labelOf?: (id: string) => string;
	/** False while something else has the screen, so the keys are left alone. */
	active?: boolean;
};

export type ListRowProps = {
	"data-list-row": string;
	tabIndex: number;
	"aria-selected": boolean;
	onMouseDown: (event: ReactMouseEvent<HTMLElement>) => void;
	onClick: (event: ReactMouseEvent<HTMLElement>) => void;
};

export type ListSelectionApi = {
	state: ListSelection;
	selectedIds: string[];
	held: ReadonlySet<string>;
	count: number;
	/**
	 * Goes on the element that holds the rows. It names the list, which is how
	 * the keys know a press was inside it. A press on its empty space lets the
	 * selection go, and dragging from there draws a rectangle that selects the
	 * rows it touches.
	 */
	containerProps: { "data-list": string; onMouseDown: (event: ReactMouseEvent<HTMLElement>) => void };
	rowProps: (id: string) => ListRowProps;
	/** The box on a row: adds or takes away that row, and with Shift the run to it. */
	toggle: (id: string, range: boolean) => void;
	/** One row and nothing else. */
	select: (id: string) => void;
	/**
	 * What a right click on this row acts on: the selection when the row is in
	 * it, and otherwise that row alone, which becomes the selection first.
	 */
	targets: (id: string) => string[];
	selectAll: () => void;
	clear: () => void;
	/** Takes ids out of the selection, after they have gone from the list. */
	drop: (ids: readonly string[]) => void;
};

function isEditable(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	return target.isContentEditable || target.matches("input, textarea, select");
}

/** A control inside a row, which keeps its own click. */
function onControl(event: ReactMouseEvent<HTMLElement>): boolean {
	const hit = (event.target as Element).closest("button, a, input, label, select");
	return hit !== null && hit !== event.currentTarget && event.currentTarget.contains(hit);
}

/**
 * One way of selecting for every list, the way a file manager does it: a click
 * selects, a double click or Enter opens, Ctrl and Shift build a selection,
 * the arrows walk it, Ctrl A takes everything and Escape lets go.
 *
 * The keys are heard on the window, so they work as soon as the screen is up
 * and not only once a row has been clicked. They are left alone while the
 * focus is in a field, in another part of the screen, or under anything that
 * covers the list.
 */
export function useListSelection(options: ListSelectionOptions): ListSelectionApi {
	const { ordered, keep = false } = options;
	const [raw, setRaw] = useState<ListSelection>(NO_SELECTION);
	const state = useMemo(() => (keep ? raw : pruneSelection(raw, ordered)), [keep, raw, ordered]);
	const listId = useId();
	// Set by a key that moved the focus, so the row it landed on takes the browser's focus too.
	const moved = useRef(false);
	const typed = useRef({ text: "", at: 0 });
	// The row a press already selected, so the click that ends the press does not do it twice.
	const pressed = useRef<string | null>(null);

	const latest = useRef({ options, state });
	useEffect(() => {
		latest.current = { options, state };
	});

	// A press of an arrow may be one of many, so a list can ask to hear of the row once the keys rest.
	const showTimer = useRef<number | null>(null);
	const show = useCallback((id: string | null, how: "click" | "keys") => {
		if (showTimer.current !== null) window.clearTimeout(showTimer.current);
		showTimer.current = null;
		const wait = how === "keys" && id !== null ? (latest.current.options.showAfterKeys ?? 0) : 0;
		if (wait === 0) {
			latest.current.options.onShow?.(id, how);
			return;
		}
		showTimer.current = window.setTimeout(() => {
			showTimer.current = null;
			latest.current.options.onShow?.(id, how);
		}, wait);
	}, []);
	useEffect(
		() => () => {
			if (showTimer.current !== null) window.clearTimeout(showTimer.current);
		},
		[],
	);

	const held = useMemo(() => new Set(state.selected), [state.selected]);
	const selectedIds = useMemo(() => [...state.selected], [state.selected]);
	const stop = state.focus ?? state.selected[0] ?? ordered[0] ?? null;

	useEffect(() => {
		if (!moved.current || !state.focus) return;
		moved.current = false;
		const row = document.querySelector<HTMLElement>(`[data-list="${listId}"] [data-list-row="${state.focus}"]`);
		row?.focus({ preventScroll: true });
		row?.scrollIntoView({ block: "nearest" });
	}, [state.focus, listId]);

	useEffect(() => {
		function onKey(event: KeyboardEvent) {
			const { options: now, state: current } = latest.current;
			if (now.active === false || event.defaultPrevented || event.isComposing) return;
			if (isEditable(event.target)) return;
			const holder = document.querySelector(`[data-list="${listId}"]`);
			if (!holder) return;
			const target = event.target instanceof Node ? event.target : null;
			const inList = target !== null && holder.contains(target);
			const nowhere = target === document.body || target === document.documentElement;
			if (!inList && !nowhere) return;
			if (document.querySelector("[role='dialog'], [role='menu'], [data-full-preview], [data-add-files]")) return;

			const ids = [...current.selected];
			const go = (step: Step, extend: boolean) => {
				if (step === 0 || now.ordered.length === 0) return;
				event.preventDefault();
				moved.current = true;
				const next = moveSelection(current, now.ordered, step, extend);
				setRaw(next);
				if (!extend && next.focus) show(next.focus, "keys");
			};

			const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
			if (plain && (event.key === "PageDown" || event.key === "PageUp")) {
				const rows = PAGE_ROWS * Math.max(1, now.columns ?? 1);
				go(event.key === "PageDown" ? rows : -rows, event.shiftKey);
				return;
			}

			const command = listCommandFor(event);
			if (!command) {
				const taken = now.onKey?.(event, ids, current.focus) ?? false;
				if (taken === "next" || taken === "previous") {
					go(taken === "next" ? 1 : -1, false);
					return;
				}
				if (taken) {
					event.preventDefault();
					return;
				}
				// Typing a name goes to the first row that starts with it.
				if (now.labelOf && plain && event.key.length === 1 && event.key !== " ") {
					const at = Date.now();
					const text = (at - typed.current.at > TYPE_AHEAD_MS ? "" : typed.current.text) + event.key.toLowerCase();
					typed.current = { text, at };
					const hit = now.ordered.find((id) => now.labelOf!(id).toLowerCase().startsWith(text));
					if (hit) {
						event.preventDefault();
						moved.current = true;
						setRaw(selectOnly(hit));
						show(hit, "keys");
					}
				}
				return;
			}

			switch (command.kind) {
				case "move": {
					const step = command.by === "first" || command.by === "last" ? command.by : stepFor(command.by, now.columns ?? 1);
					go(step, command.extend);
					return;
				}
				case "select-all":
					if (now.ordered.length === 0) return;
					event.preventDefault();
					if (now.allIds) {
						void now.allIds().then((all) => setRaw((before) => selectEverything(before, all)));
					} else {
						setRaw(selectEverything(current, now.ordered));
					}
					return;
				case "clear":
					if (current.selected.length === 0) return;
					event.preventDefault();
					setRaw({ ...current, selected: [] });
					show(null, "keys");
					return;
				case "open": {
					const id = current.focus ?? current.selected[0];
					if (!id || !now.onOpen) return;
					// A button or a link inside the row keeps its own Enter.
					if (target instanceof Element && target.closest("button, a")) return;
					event.preventDefault();
					now.onOpen(id);
					return;
				}
				case "delete":
					if (ids.length === 0 || !now.onDelete) return;
					event.preventDefault();
					now.onDelete(ids);
					return;
				default:
					if (!now.onCommand) return;
					if (command.kind === "preview" && target instanceof Element && target.closest("button, a, input")) return;
					event.preventDefault();
					now.onCommand(command, ids);
			}
		}
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [listId, show]);

	const rowProps = useCallback(
		(id: string): ListRowProps => ({
			"data-list-row": id,
			tabIndex: id === stop ? 0 : -1,
			"aria-selected": held.has(id),
			// A press on a row that is not selected selects it at once, as a file
			// manager does, so the list answers the press and not the release. A
			// press on one that is selected waits for the click: it may be the start
			// of dragging the whole selection.
			onMouseDown: (event) => {
				pressed.current = null;
				if (event.button !== 0 || onControl(event) || event.ctrlKey || event.metaKey || event.shiftKey) return;
				const { state: current } = latest.current;
				if (current.selected.includes(id)) return;
				pressed.current = id;
				setRaw(selectOnly(id));
				show(id, "click");
			},
			onClick: (event) => {
				if (onControl(event)) return;
				const { options: now, state: current } = latest.current;
				const toggle = event.ctrlKey || event.metaKey;
				const range = event.shiftKey;
				if (pressed.current === id) {
					pressed.current = null;
				} else {
					const next = clickSelection(current, now.ordered, id, { toggle, range });
					setRaw(next);
					// One row left is one row to show, however the selection got there.
					if (next.selected.length === 1) show(next.selected[0]!, "click");
					else if (next.selected.length === 0) show(null, "click");
				}
				// A plain click opens what it lands on. A drag of the selection
				// never gets here, because a drag ends without a click.
				if (!toggle && !range) now.onOpen?.(id);
			},
		}),
		[held, stop, show],
	);

	const toggle = useCallback((id: string, range: boolean) => {
		const { options: now, state: current } = latest.current;
		setRaw(clickSelection(current, now.ordered, id, { toggle: true, range }));
	}, []);

	const select = useCallback((id: string) => setRaw(selectOnly(id)), []);

	const targets = useCallback((id: string): string[] => {
		const { state: current } = latest.current;
		if (current.selected.includes(id)) return [...current.selected];
		setRaw(selectOnly(id));
		show(id, "click");
		return [id];
	}, [show]);

	const selectAll = useCallback(() => {
		const { options: now, state: current } = latest.current;
		if (now.allIds) void now.allIds().then((all) => setRaw((before) => selectEverything(before, all)));
		else setRaw(selectEverything(current, now.ordered));
	}, []);

	const clear = useCallback(() => setRaw((before) => (before.selected.length === 0 ? before : { ...before, selected: [] })), []);

	const drop = useCallback((ids: readonly string[]) => {
		const gone = new Set(ids);
		setRaw((before) => ({
			selected: before.selected.filter((id) => !gone.has(id)),
			anchor: before.anchor !== null && gone.has(before.anchor) ? null : before.anchor,
			focus: before.focus !== null && gone.has(before.focus) ? null : before.focus,
		}));
	}, []);

	const onBlankMouseDown = useCallback((event: ReactMouseEvent<HTMLElement>) => {
		if (event.button !== 0) return;
		if ((event.target as Element).closest("[data-list-row], button, a, input, label, select, th")) return;
		// With Ctrl or Shift held the rectangle adds to what is selected, as a click with them does.
		const adding = event.ctrlKey || event.metaKey || event.shiftKey;
		const base = adding ? [...latest.current.state.selected] : [];
		if (!adding) {
			setRaw((before) => (before.selected.length === 0 ? before : { ...before, selected: [] }));
			show(null, "click");
		}
		let reached: readonly string[] = base;
		startBand(event, {
			holder: event.currentTarget,
			rowSelector: "[data-list-row]",
			idOf: (row) => row.getAttribute("data-list-row"),
			onChange: (hits) => {
				const next = bandSelection(base, hits, latest.current.options.ordered);
				reached = next.selected;
				setRaw(next);
			},
			// One row under the rectangle is one row to show, as after a click.
			onEnd: (dragged) => {
				if (dragged && reached.length === 1) show(reached[0]!, "click");
			},
		});
	}, [show]);

	const containerProps = useMemo(() => ({ "data-list": listId, onMouseDown: onBlankMouseDown }), [listId, onBlankMouseDown]);

	return {
		state,
		selectedIds,
		held,
		count: state.selected.length,
		containerProps,
		rowProps,
		toggle,
		select,
		targets,
		selectAll,
		clear,
		drop,
	};
}
