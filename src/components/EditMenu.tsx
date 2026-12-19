import { useEffect, useState } from "react";
import type { SpellingAtPointer } from "@shared/types";
import { selectWordInField, spellingItems, typeOverSelection, wordAtPointer, type SpellingAction } from "../lib/spelling";
import { ContextMenu, type MenuItem } from "./Menu";

type Point = { x: number; y: number };
type Target =
	| {
			kind: "field";
			field: HTMLInputElement | HTMLTextAreaElement;
			hasSelection: boolean;
			readOnly: boolean;
			misspelled: SpellingAtPointer;
	  }
	| { kind: "text" };

const NO_WORD: SpellingAtPointer = { word: "", suggestions: [] };

type State = { at: Point; target: Target };

function fieldOf(node: EventTarget | null): HTMLInputElement | HTMLTextAreaElement | null {
	if (!(node instanceof Element)) return null;
	const found = node.closest("input, textarea");
	if (found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement) return found;
	return null;
}

/**
 * The right-click menu every window falls back to: cut, copy, paste and select
 * all in a field, copy on selected text.
 *
 * Electron draws no context menu of its own, so without this a right click in a
 * text field does nothing, which reads as a broken window. It listens on the
 * document while bubbling, so any surface with a menu of its own takes
 * precedence simply by stopping the event, which `useContextMenu` already does.
 *
 * The commands go through the main process (`app.edit.*`), which runs them on
 * the focused element. No clipboard content crosses the bridge in either
 * direction.
 *
 * A field that is spell checked leaves the click to Chromium as well, which
 * then says which word it was on and how to correct it (lib/spelling.ts). The
 * checker is on only while a message is written, so elsewhere that answer is
 * no word and the menu is the same as before.
 */
export function EditMenu() {
	const [state, setState] = useState<State | null>(null);

	useEffect(() => {
		async function openForField(event: MouseEvent, field: HTMLInputElement | HTMLTextAreaElement) {
			const at = { x: event.clientX, y: event.clientY };
			const checked = field.spellcheck && !field.readOnly;
			if (!checked) event.preventDefault();
			const misspelled = checked ? await wordAtPointer() : NO_WORD;
			setState({
				at,
				target: {
					kind: "field",
					field,
					hasSelection: field.selectionStart !== field.selectionEnd,
					readOnly: field.readOnly,
					misspelled,
				},
			});
		}

		function onContextMenu(event: MouseEvent) {
			if (event.defaultPrevented) return;

			const field = fieldOf(event.target);
			if (field && !field.disabled) {
				void openForField(event, field);
				return;
			}

			const selected = window.getSelection()?.toString() ?? "";
			if (selected.trim().length === 0) return;
			event.preventDefault();
			setState({ at: { x: event.clientX, y: event.clientY }, target: { kind: "text" } });
		}

		document.addEventListener("contextmenu", onContextMenu);
		return () => document.removeEventListener("contextmenu", onContextMenu);
	}, []);

	if (!state) return null;

	const { target } = state;

	function act(action: SpellingAction) {
		if (target.kind !== "field") return;
		const { field, misspelled } = target;
		if (action.type === "add") {
			void window.juno.mail.writing.addWord(misspelled.word);
			return;
		}
		if (action.type !== "replace") return;
		field.focus();
		if (selectWordInField(field, misspelled.word)) typeOverSelection(action.text);
	}

	const spelling: MenuItem[] =
		target.kind === "field"
			? spellingItems(target.misspelled).map(({ action, ...item }) => ({ ...item, onSelect: () => act(action) }))
			: [];

	const edits: MenuItem[] =
		target.kind === "text"
			? [
					{
						id: "copy",
						label: "Copy",
						icon: "copy",
						onSelect: () => void window.juno.app.edit.copy(),
					},
				]
			: [
					{
						id: "cut",
						label: "Cut",
						icon: "cut",
						disabled: !target.hasSelection || target.readOnly,
						onSelect: () => void window.juno.app.edit.cut(),
					},
					{
						id: "copy",
						label: "Copy",
						icon: "copy",
						disabled: !target.hasSelection,
						onSelect: () => void window.juno.app.edit.copy(),
					},
					{
						id: "paste",
						label: "Paste",
						icon: "paste",
						disabled: target.readOnly,
						onSelect: () => void window.juno.app.edit.paste(),
					},
					{
						id: "select-all",
						label: "Select all",
						separatorBefore: true,
						onSelect: () => void window.juno.app.edit.selectAll(),
					},
				];

	const items: MenuItem[] =
		spelling.length > 0
			? [...spelling, ...edits.map((item, index) => (index === 0 ? { ...item, separatorBefore: true } : item))]
			: edits;

	return (
		<ContextMenu
			at={state.at}
			items={items}
			ariaLabel="Edit"
			onClose={() => setState(null)}
		/>
	);
}
