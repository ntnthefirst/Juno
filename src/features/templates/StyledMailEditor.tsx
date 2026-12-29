import { useCallback, useEffect, useRef, useState } from "react";
import type {
	MailAccount,
	MailAddress,
	MailBlock,
	MailLayout,
	MailNode,
	MailOutboxMessage,
	MailTextStyle,
	TemplateInput,
} from "@shared/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { Field } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { Notice } from "../../components/Notice";
import { Select } from "../../components/Select";
import { messageOf } from "../../lib/errors";
import { requestOpen } from "../../lib/open-entity";
import { useFileDrop } from "../../lib/use-file-drop";
import { AttachMenu } from "../mail/AttachMenu";
import { AttachmentRows } from "../mail/AttachmentRows";
import { RecipientField } from "../mail/RecipientField";
import { useDraftAttachments } from "../mail/use-draft-attachments";
import { FONT_WEIGHTS } from "./mail/canvas/box-style";
import { absorb, carryOverrides, copyOverrides, layoutAt, widestFirst } from "./mail/canvas/breakpoints";
import {
	cloneNode,
	duplicateNode,
	findNode,
	firstChildOf,
	insertNode,
	insertTarget,
	moveNode,
	moveWithinParent,
	pairIds,
	parentOf,
	removeNode,
	selectionIn,
	siblingOf,
	updateBlock,
	updateCell,
	updateColumns,
	updateSection,
} from "./mail/canvas/canvas-actions";
import { CanvasStage } from "./mail/canvas/CanvasStage";
import type { Editing, Measured, Selection } from "./mail/canvas/CanvasView";
import { DesignPanel } from "./mail/canvas/DesignPanel";
import { framed } from "../../lib/framed-preview";
import { CanvasToolbar } from "./mail/canvas/CanvasToolbar";
import {
	elementInfo,
	newElement,
	readLastUsed,
	writeLastUsed,
	type ElementId,
	type GroupId,
	type LastUsed,
} from "./mail/canvas/elements";
import { GROUP_ACTIONS, isControl, isTyping, shortcutFor, type ShortcutAction } from "./mail/canvas/shortcuts";
import { alignAcross, flowOf, type Across } from "./mail/canvas/sizing";
import { useCanvasFonts } from "./mail/canvas/use-canvas-fonts";
import { LoadPicturesNotice } from "../../components/LoadPicturesNotice";
import { useRemotePictures } from "../../lib/remote-pictures";
import { useVariableValues } from "./mail/canvas/use-variable-values";
import { EditorSidebar, type EditorMode } from "./mail/EditorSidebar";
import { HtmlCodeEditor } from "./mail/HtmlCodeEditor";
import { findShown } from "../../lib/shown";

/** What the editor shows in its preview: the message as it will be sent. */
type Preview = { html: string; markup: string };

type StyledMailEditorProps = {
	/** The draft being written. A styled mail always is one: it is saved to Drafts from the start. */
	draftId: string;
	onClose: () => void;
	onDeleted: () => void;
	/** `closedRequest` is the title of the agent request that sending this draft closed, if there was one. */
	onDone: (message: MailOutboxMessage, queued: boolean, closedRequest?: string | null) => void;
	/**
	 * Raised by the screen when somebody leaves the message for something else,
	 * such as the way back in the title bar. The editor closes as Escape closes
	 * it, saving a change that has not been saved yet first.
	 */
	closeRequest?: number;
};

type SaveState = "idle" | "pending" | "saving" | "saved" | "error";

/** The fields of the message that are saved with it, in one place so "changed" has one meaning. */
type Fields = {
	to: MailAddress[];
	cc: MailAddress[];
	bcc: MailAddress[];
	subject: string;
	layout: MailLayout;
	documentIds: string[];
};

/** The layouts an undo and a redo go back and forward to. */
type History = { past: MailLayout[]; future: MailLayout[] };

const NO_ADDRESSES: MailAddress[] = [];

const NO_HISTORY: History = { past: [], future: [] };

/** How many steps back an undo can go. */
const HISTORY_DEPTH = 100;

/**
 * Edits to the same thing closer together than this are one step to undo, so
 * typing a word into a field is undone as the word and not letter by letter.
 */
const MERGE_MS = 800;

/** The keys that add what a group added last, and the keys that open its menu, as the groups they belong to. */
const ADD_GROUPS = Object.fromEntries(
	(Object.keys(GROUP_ACTIONS) as GroupId[]).map((group) => [GROUP_ACTIONS[group].add, group]),
) as Partial<Record<ShortcutAction, GroupId>>;
const MENU_GROUPS = Object.fromEntries(
	(Object.keys(GROUP_ACTIONS) as GroupId[]).map((group) => [GROUP_ACTIONS[group].menu, group]),
) as Partial<Record<ShortcutAction, GroupId>>;

/**
 * What Ctrl+C last copied: one node, wherever it came from, and the canvas it
 * was on, which holds what its breakpoints change about it. Kept for the
 * session rather than per editor, so a block copied in one styled mail pastes
 * into the next one opened, the way a copy works everywhere else.
 */
let copied: { node: MailNode; from: MailLayout } | null = null;

/** A styled mail asks for nothing: an input block only exists on a saved design, and a copy has none left. */
const NO_INPUTS: TemplateInput[] = [];

/** How long after the last change a draft is saved, the same pause the plain composer waits. */
const SAVE_AFTER_MS = 900;


/** Every id in the tree and the order its parent holds it in, one level at a time: what a structural edit changes. */
function shapeOf(layout: MailLayout): string {
	function walk(nodes: MailNode[]): string {
		return nodes
			.map((node) => {
				if (node.kind === "container") return `${node.id}:[${walk(node.children)}]`;
				if (node.kind === "columns") {
					return `${node.id}:{${node.rows.map((row) => `${row.id}[${row.cells.map((cell) => `${cell.id}(${walk(cell.children)})`).join(",")}]`).join(",")}}`;
				}
				return node.id;
			})
			.join(",");
	}
	return walk(layout.children);
}

/**
 * Writing one styled mail: a mail laid out on a canvas, with a panel on each
 * side (decision 85).
 *
 * The shape is the one every canvas tool has, because the job is the same
 * one: what is in the message on the left, what is selected on the right,
 * everything that can be added along the bottom, and the sheet in the middle.
 * Over the sheet is what makes it a mail: who it goes to, its subject, what is
 * attached, and Send. The keyboard is Figma's (shortcuts.ts), undo included.
 *
 * It is a draft from the moment it is started, so there is no Save. Whatever
 * changes is saved to Drafts after a pause, the way the plain composer does
 * it, and only when something did change: opening a draft an agent asked to
 * send must not move the seal its approval is checked against. The preview
 * renders the canvas in hand (`mail.templates.preview`), so it is a read.
 */
export function StyledMailEditor({ draftId, onClose, onDeleted, onDone, closeRequest = 0 }: StyledMailEditorProps) {
	const [loaded, setLoaded] = useState(false);
	const [draft, setDraft] = useState<Fields | null>(null);
	const [accounts, setAccounts] = useState<MailAccount[]>([]);
	const [savedMessage, setSavedMessage] = useState<MailOutboxMessage | null>(null);
	const [showCopies, setShowCopies] = useState(false);
	const [attachmentsOpen, setAttachmentsOpen] = useState(false);
	const [busy, setBusy] = useState<"send" | "delete" | null>(null);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [saveState, setSaveState] = useState<SaveState>("idle");
	// Set when an agent asked to send this draft and nobody has answered yet.
	const [agentRequestId, setAgentRequestId] = useState<string | null>(null);
	const [mode, setMode] = useState<EditorMode>("canvas");
	const [code, setCode] = useState<string | null>(null);

	const [selection, setSelection] = useState<Selection>(null);
	const [editing, setEditing] = useState<Editing | null>(null);
	const [measured, setMeasured] = useState<Measured | null>(null);
	const [contentHeight, setContentHeight] = useState(0);
	// The breakpoint being edited and looked at, or null for the default.
	const [breakpoint, setBreakpoint] = useState<string | null>(null);
	const [sidebar, setSidebar] = useState(true);
	const [help, setHelp] = useState(false);
	// What each toolbar group adds when its button, or its letter, is pressed.
	const [last, setLast] = useState<LastUsed>(readLastUsed);
	// The group whose menu is open, from the chevron or from Shift and its letter.
	const [groupMenu, setGroupMenu] = useState<GroupId | null>(null);

	const [history, setHistory] = useState<History>(NO_HISTORY);
	// The last change to the layout that could be merged with the next one:
	// when it was made, and to what.
	const lastEdit = useRef<{ at: number; key: string } | null>(null);

	const [preview, setPreview] = useState<Preview | null>(null);
	const [previewError, setPreviewError] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	// State, not a ref: `dirty` below is read during render, so what is saved
	// has to be something React re-renders on.
	const [savedKey, setSavedKey] = useState("");

	// The draft this editor has read. Mail stays built while another mode is on
	// show and its effects run again on return: reading the stored draft again
	// then put it over what was typed and not yet saved, and emptied undo.
	const readDraft = useRef<string | null>(null);
	useEffect(() => {
		if (readDraft.current === draftId) return;
		let cancelled = false;
		Promise.all([window.juno.mail.outbox.get(draftId), window.juno.mail.accounts.list()])
			.then(([message, accountRows]) => {
				if (cancelled) return;
				readDraft.current = draftId;
				if (!message || !message.layout) {
					setError(message ? "This message is not a styled mail, so it has no canvas to open." : "That draft no longer exists.");
					return;
				}
				const fields: Fields = {
					to: message.to,
					cc: message.cc,
					bcc: message.bcc,
					subject: message.subject,
					layout: message.layout,
					documentIds: message.attachments.map((attachment) => attachment.documentId),
				};
				setAccounts(accountRows);
				setSavedMessage(message);
				setShowCopies(message.cc.length > 0 || message.bcc.length > 0);
				setLoaded(true);
				setDraft(fields);
				setSavedKey(JSON.stringify(fields));
				setHistory(NO_HISTORY);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, [draftId]);

	useEffect(() => {
		let cancelled = false;
		window.juno.agent.actions
			.forDraft(draftId)
			.then((action) => {
				if (!cancelled) setAgentRequestId(action?.state === "pending" ? action.id : null);
			})
			.catch(() => {
				// No banner is the safe direction: sending still goes through the same gate.
			});
		return () => {
			cancelled = true;
		};
	}, [draftId]);

	const draftKey = draft ? JSON.stringify(draft) : "";
	const dirty = Boolean(draft) && draftKey !== savedKey;

	/**
	 * Writes what changed to the draft. Nothing is written when nothing changed,
	 * so looking at a draft never counts as editing it.
	 */
	const persist = useCallback(async (): Promise<MailOutboxMessage | null> => {
		if (!draft) return null;
		if (!dirty) return savedMessage;
		setSaveState("saving");
		try {
			const message = await window.juno.mail.outbox.updateDraft(draftId, draft);
			setSavedMessage(message);
			setSavedKey(JSON.stringify(draft));
			setSaveState("saved");
			return message;
		} catch (cause: unknown) {
			setSaveState("error");
			setError(messageOf(cause));
			return null;
		}
	}, [draft, dirty, draftId, savedMessage]);

	// Saved on the next pause in what is being done, like the plain composer.
	useEffect(() => {
		if (!dirty || busy) return;
		const pendingTimer = window.setTimeout(() => setSaveState("pending"), 0);
		const saveTimer = window.setTimeout(() => void persist(), SAVE_AFTER_MS);
		return () => {
			window.clearTimeout(pendingTimer);
			window.clearTimeout(saveTimer);
		};
	}, [dirty, draftKey, busy, persist]);

	const handleClose = useCallback(async () => {
		if (busy) return;
		if (dirty) await persist();
		onClose();
	}, [busy, dirty, persist, onClose]);

	// Answered once per request, so a later render does not close it again.
	const answeredClose = useRef(closeRequest);
	useEffect(() => {
		if (closeRequest === answeredClose.current) return;
		answeredClose.current = closeRequest;
		void handleClose();
	}, [closeRequest, handleClose]);

	async function handleSend() {
		if (busy) return;
		setBusy("send");
		setError(null);
		try {
			const message = await persist();
			if (!message) {
				setBusy(null);
				return;
			}
			const sent = await window.juno.mail.outbox.send(message.id);
			let closedTitle: string | null = null;
			if (agentRequestId) {
				// The service closed the request in the same step as the send. Ask what
				// it says rather than assuming, so the notice only appears when true.
				try {
					const [action, tools] = await Promise.all([
						window.juno.agent.actions.forDraft(sent.id),
						window.juno.agent.tools(),
					]);
					if (action?.state === "closed") {
						closedTitle = tools.find((tool) => tool.name === action.toolName)?.title ?? "Send a draft";
					}
				} catch {
					// The message has gone out; a missing notice is not worth an error.
				}
			}
			onDone(sent, true, closedTitle);
		} catch (cause: unknown) {
			setError(messageOf(cause));
			setBusy(null);
		}
	}

	async function handleDelete() {
		if (busy) return;
		setBusy("delete");
		setError(null);
		try {
			await window.juno.mail.outbox.remove(draftId);
			onDeleted();
		} catch (cause: unknown) {
			setConfirmDelete(false);
			setError(messageOf(cause));
			setBusy(null);
		}
	}

	const documentIds = draft?.documentIds ?? [];
	const setDocumentIds = useCallback((next: (current: string[]) => string[]) => {
		setDraft((current) => (current ? { ...current, documentIds: next(current.documentIds) } : current));
	}, []);
	const attachments = useDraftAttachments({
		open: attachmentsOpen,
		clientId: savedMessage?.clientId ?? null,
		projectId: savedMessage?.projectId ?? null,
		documentIds,
		onDocumentIds: setDocumentIds,
		saved: savedMessage,
		// A styled mail is a draft from the start, so there is always one to attach to.
		ensureDraft: async () => savedMessage,
		onSaved: setSavedMessage,
		onError: setError,
	});
	const drop = useFileDrop((dropped) => void attachments.attachDropped(dropped), { acceptOwn: true });

	// The preview is a read, so it runs whether or not anything is being saved,
	// and it is debounced on its own clock.
	useEffect(() => {
		if (!draft) return;
		let cancelled = false;
		const timer = window.setTimeout(() => {
			window.juno.mail.templates
				.preview({ layout: draft.layout })
				.then((rendered) => ({ html: rendered.bodyHtml, markup: rendered.markup }))
				.then((result) => {
					if (cancelled) return;
					setPreview(result);
					setPreviewError(null);
				})
				.catch((cause: unknown) => {
					if (!cancelled) setPreviewError(messageOf(cause));
				});
		}, 500);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [draftKey, draft]);

	const patch = useCallback((next: Partial<Fields>) => {
		setDraft((current) => (current ? { ...current, ...next } : current));
	}, []);

	// The size the canvas measured what is selected at. Kept when it has not
	// changed, so a measurement that comes back the same does not render again.
	const onMeasure = useCallback((size: Measured | null) => {
		setMeasured((current) =>
			current === size || (current && size && current.width === size.width && current.height === size.height)
				? current
				: size,
		);
	}, []);

	const layout = draft?.layout ?? null;
	// A breakpoint that has gone, by undo or by removing it, is the default again.
	const active = layout && breakpoint && layout.breakpoints.some((entry) => entry.id === breakpoint) ? breakpoint : null;
	// The canvas as the selected breakpoint draws it. The canvas, the layers
	// and the design panel show this; how something looks is changed on it and
	// folded back by `restyleLayout`, and what is in it is changed on `layout`.
	const shown = layout ? layoutAt(layout, active) : null;
	const values = useVariableValues(draft?.to ?? NO_ADDRESSES, savedMessage?.clientId ?? null, savedMessage?.projectId ?? null);
	const canvasFonts = useCanvasFonts(layout?.fonts ?? []);
	const remote = useRemotePictures(preview ? preview.html : "");
	// An undo can take away what was selected. What is gone is not selected.
	const liveId = layout && selection && selectionIn(layout, selection.id) ? selection.id : null;
	const live: Selection = liveId ? { id: liveId } : null;
	// The selected node as the stored layout has it (structure: order, content,
	// what it holds) and as the active breakpoint draws it (look: size,
	// position, appearance). A structural change goes through `onLayout`
	// against the first; a change to how something looks goes through
	// `restyleLayout` against the second.
	const liveNode = layout && liveId ? findNode(layout, liveId) : null;
	const shownNode = shown && liveId ? findNode(shown, liveId) : null;
	const onCanvas = mode === "canvas" && layout !== null;

	/**
	 * Every change to the layout goes through here, which is what makes it one
	 * that can be undone. A change to what is in the sections and in what
	 * order is always a step of its own; a change to how something looks is
	 * merged with the one before it when it is to the same selection and quick
	 * on its heels, so a colour dragged across the picker is one step.
	 */
	function onLayout(given: MailLayout): void {
		const next = given;
		const current = draft?.layout ?? null;
		if (current && next !== current) {
			const now = Date.now();
			const restyle = shapeOf(next) === shapeOf(current);
			const key = restyle ? JSON.stringify(live) : "";
			const previous = lastEdit.current;
			const merge = restyle && previous !== null && previous.key === key && now - previous.at < MERGE_MS;
			lastEdit.current = restyle ? { at: now, key } : null;
			setHistory((known) =>
				merge
					? known.future.length > 0
						? { ...known, future: [] }
						: known
					: { past: [...known.past.slice(-(HISTORY_DEPTH - 1)), current], future: [] },
			);
		}
		patch({ layout: next });
	}

	/**
	 * A change to how things look, made on the canvas as the selected breakpoint
	 * draws it. At a breakpoint it becomes what that breakpoint changes; on the
	 * default it is the layout.
	 */
	function restyleLayout(next: MailLayout): void {
		if (layout) onLayout(absorb(layout, active, next));
	}

	function undo(): void {
		const current = draft?.layout;
		const previous = history.past[history.past.length - 1];
		if (!current || !previous) return;
		setHistory({ past: history.past.slice(0, -1), future: [current, ...history.future] });
		lastEdit.current = null;
		setEditing(null);
		patch({ layout: previous });
	}

	function redo(): void {
		const current = draft?.layout;
		const next = history.future[0];
		if (!current || !next) return;
		setHistory({ past: [...history.past, current], future: history.future.slice(1) });
		lastEdit.current = null;
		setEditing(null);
		patch({ layout: next });
	}

	/** Where a new element lands: see insertTarget. */
	function landing(structural: boolean, base = layout): { parentId: string | null; afterId: string | null } | null {
		if (!base) return null;
		return insertTarget(base, liveId && selectionIn(base, liveId) ? liveId : null, structural);
	}


	/** Remembers what a group added, so its button and its letter add that next time. */
	function remember(id: ElementId): void {
		const { group } = elementInfo(id);
		const next = { ...last, [group.id]: id };
		setLast(next);
		writeLastUsed(next);
	}

	/** Adds one element of the toolbar, from its group's button or menu or from a key. */
	function insertElement(id: ElementId): void {
		if (!layout) return;
		const node = newElement(layout, id);
		const at = landing(node.kind === "container" || node.kind === "columns");
		if (!at) return;
		onLayout(insertNode(layout, at.parentId, node, at.afterId));
		setSelection({ id: node.id });
		// Figma's text tool: the new text is open with its words selected, so
		// what is typed next replaces them.
		setEditing(node.kind === "text" || node.kind === "heading" ? { blockId: node.id, caret: "all" } : null);
		remember(id);
	}

	/** Figma's eye. At a breakpoint it hides or shows at that width and narrower. */
	function setHidden(id: string, hidden: boolean): void {
		if (!shown) return;
		const node = findNode(shown, id);
		if (!node) return;
		if (node.kind === "container") return restyleLayout(updateSection(shown, id, { hidden }));
		if (node.kind === "columns") return restyleLayout(updateColumns(shown, id, { hidden }));
		restyleLayout(updateBlock(shown, id, { hidden } as Partial<MailBlock>));
	}

	/** Alt and an arrow on a layer, or an arrow on the canvas: one place earlier or later, in its own parent. */
	function stepLayer(id: string, by: -1 | 1): void {
		if (!layout) return;
		onLayout(moveWithinParent(layout, id, by));
	}

	/** Deleting what is selected lets go of it, so a second Delete does not take its parent too. */
	function remove(): void {
		if (!layout || !liveId) return;
		onLayout(removeNode(layout, liveId));
		setSelection(null);
		setEditing(null);
	}

	function copy(): boolean {
		if (!liveNode || !layout) return false;
		copied = { node: structuredClone(liveNode), from: structuredClone(layout) };
		return true;
	}

	/**
	 * What was copied, after what is selected, every id under it new. It looks
	 * at every breakpoint the way its original does, as a duplicate does, for
	 * the breakpoints this canvas shares by name with the one it was copied on.
	 */
	function paste(): void {
		if (!layout || !copied) return;
		const at = landing(copied.node.kind === "container" || copied.node.kind === "columns");
		if (!at) return;
		const clone = cloneNode(copied.node);
		const placed = insertNode(layout, at.parentId, clone, at.afterId);
		onLayout(carryOverrides(placed, copied.from, pairIds(copied.node, clone)));
		setSelection({ id: clone.id });
	}

	/** A copy right after the original, in the same parent, every id under it new. It looks at every breakpoint the way its original does. */
	function duplicate(): void {
		if (!layout || !liveId) return;
		const result = duplicateNode(layout, liveId);
		if (!result) return;
		onLayout(copyOverrides(result.layout, result.pairs));
		setSelection({ id: result.id });
	}

	/** Enter: open a text for typing, or step into a container's, a columns table's or a cell's first child. */
	function enter(): void {
		if (!layout || !liveId) return;
		if (liveNode && (liveNode.kind === "text" || liveNode.kind === "heading")) {
			if (!liveNode.hidden) setEditing({ blockId: liveNode.id, caret: "all" });
			return;
		}
		const first = firstChildOf(layout, liveId);
		if (first) setSelection({ id: first });
	}

	/** A change to the selected block's type, from the keyboard. */
	function restyle(change: (text: MailTextStyle) => Partial<MailTextStyle>): void {
		if (!shown || !shownNode || !("text" in shownNode)) return;
		const text = { ...shownNode.text, ...change(shownNode.text) };
		restyleLayout(updateBlock(shown, shownNode.id, { text } as Partial<MailBlock>));
	}

	/** Alt with a letter: across the block's own parent, and only along the way that parent lets it move. Only a block has an alignment of its own to change this way. */
	function alignSelected(across: Across, axis: "h" | "v"): void {
		if (!shown || !shownNode || shownNode.kind === "container" || shownNode.kind === "columns" || !liveId) return;
		const parentId = parentOf(shown, liveId);
		const parent = parentId ? findNode(shown, parentId) : null;
		if (!parent || parent.kind !== "container") return;
		const free = flowOf(parent) === "column" ? "h" : "v";
		if (axis !== free) return;
		restyleLayout(updateBlock(shown, shownNode.id, alignAcross(shownNode, parent, across)));
	}

	/**
	 * One block into the HTML and CSS it compiles to. The main process does the
	 * compiling, so the code is exactly what the message would have carried,
	 * and the result is part of the draft like any other edit.
	 */
	function convertNode(nodeId: string): void {
		if (!draft?.layout) return;
		const parentId = parentOf(draft.layout, nodeId);
		if (parentId === undefined) return;
		setError(null);
		void window.juno.mail.templates
			.convertBlock({ layout: draft.layout, parentId, nodeId })
			.then((next) => onLayout(next))
			.catch((cause: unknown) => setError(messageOf(cause)));
	}

	/**
	 * The editor's keyboard. A press typed into a field belongs to the field,
	 * except Ctrl+S, and Escape, which leaves the field first. A press on a
	 * button keeps what the button does with it: Enter presses it, Tab moves
	 * on, an arrow moves along the layers.
	 */
	function onKey(event: KeyboardEvent): void {
		if (event.defaultPrevented) return;
		if (findShown("[role='dialog']")) return;
		const action = shortcutFor(event);

		if (isTyping(event.target)) {
			if (action === "save") {
				event.preventDefault();
				void persist();
			} else if (event.key === "Escape" && event.target instanceof HTMLElement && !event.target.isContentEditable) {
				event.preventDefault();
				event.target.blur();
			}
			return;
		}

		if (event.key === "Escape") {
			if (groupMenu) setGroupMenu(null);
			else if (help) setHelp(false);
			else if (attachmentsOpen) setAttachmentsOpen(false);
			else if (live) setSelection(null);
			else void handleClose();
			return;
		}

		if (action === "save") {
			event.preventDefault();
			void persist();
			return;
		}
		if (action === "help") {
			event.preventDefault();
			setHelp((open) => !open);
			return;
		}
		if (!onCanvas || !action) return;

		const control = isControl(event.target);
		const inLayers = event.target instanceof Element && event.target.closest("[data-layers]") !== null;
		const run = (fn: () => void) => {
			event.preventDefault();
			fn();
		};
		const addGroup = ADD_GROUPS[action];
		if (addGroup) return run(() => insertElement(last[addGroup]));
		const menuGroup = MENU_GROUPS[action];
		if (menuGroup) return run(() => setGroupMenu((open) => (open === menuGroup ? null : menuGroup)));

		switch (action) {
			case "add-heading":
				return run(() => insertElement("h2"));
			case "undo":
				return run(undo);
			case "redo":
				return run(redo);
			case "paste":
				return run(paste);
		}

		if (!live) return;
		switch (action) {
			case "delete":
				// A Delete on the Send button is not meant for the canvas; on a
				// layer row it is.
				if (control && !inLayers) return;
				return run(remove);
			case "copy":
				return run(() => void copy());
			case "cut":
				return run(() => {
					if (copy()) remove();
				});
			case "duplicate":
				return run(duplicate);
			case "hide":
				return run(() => {
					if (!shownNode) return;
					setHidden(live.id, !shownNode.hidden);
				});
			case "bold":
				return run(() => restyle((text) => ({ weight: FONT_WEIGHTS[text.weight] >= 600 ? "normal" : "bold" })));
			case "italic":
				return run(() => restyle((text) => ({ italic: !text.italic })));
			case "underline":
				return run(() => restyle((text) => ({ decoration: text.decoration === "underline" ? "none" : "underline" })));
			case "strike":
				return run(() => restyle((text) => ({ decoration: text.decoration === "strike" ? "none" : "strike" })));
			case "text-left":
				return run(() => restyle(() => ({ align: "left" })));
			case "text-center":
				return run(() => restyle(() => ({ align: "center" })));
			case "text-right":
				return run(() => restyle(() => ({ align: "right" })));
			case "text-justify":
				return run(() => restyle(() => ({ align: "justify" })));
			case "align-left":
				return run(() => alignSelected("start", "h"));
			case "align-center":
				return run(() => alignSelected("center", "h"));
			case "align-right":
				return run(() => alignSelected("end", "h"));
			case "align-top":
				return run(() => alignSelected("start", "v"));
			case "align-middle":
				return run(() => alignSelected("center", "v"));
			case "align-bottom":
				return run(() => alignSelected("end", "v"));
		}

		// The keys a focused control already answers to.
		if (control) return;
		switch (action) {
			case "edit":
				return run(enter);
			case "parent":
				return run(() => {
					if (!layout) return;
					const parentId = parentOf(layout, live.id);
					setSelection(parentId ? { id: parentId } : null);
				});
			case "next":
				return run(() => {
					if (layout) setSelection({ id: siblingOf(layout, live.id, 1) });
				});
			case "previous":
				return run(() => {
					if (layout) setSelection({ id: siblingOf(layout, live.id, -1) });
				});
			case "earlier":
				return run(() => stepLayer(live.id, -1));
			case "later":
				return run(() => stepLayer(live.id, 1));
		}
	}

	// One listener for the life of the editor, calling whichever handler the
	// last render made, so it always reads the current layout and selection.
	const keyHandler = useRef(onKey);
	useEffect(() => {
		keyHandler.current = onKey;
	});
	useEffect(() => {
		const listener = (event: KeyboardEvent) => keyHandler.current(event);
		window.addEventListener("keydown", listener);
		return () => window.removeEventListener("keydown", listener);
	}, []);

	if (!draft || !loaded || !layout || !shown) {
		return (
			<div className="flex h-full flex-col overflow-y-auto p-8">
				<p role={error ? "alert" : "status"} className="text-[var(--ink-muted)]">
					{error ?? "Loading."}
				</p>
			</div>
		);
	}

	const account = accounts.find((item) => item.id === savedMessage?.accountId) ?? null;
	const canSend = account !== null && account.smtpHost !== null;
	const statusLabel =
		busy === "send"
			? "Sending"
			: saveState === "saving"
				? "Saving"
				: dirty || saveState === "pending"
					? "Unsaved changes"
					: saveState === "error"
						? "Could not save"
						: "Saved to drafts";

	return (
		<div {...drop.bind} className="relative flex h-full min-h-0 flex-col bg-[var(--surface)]">
			{drop.dragging ? (
				<div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)]">
					<p className="font-[var(--weight-medium)] text-[var(--accent)]">Drop to attach. Nothing is kept unless you ask.</p>
				</div>
			) : null}
			<div className="relative flex min-h-0 flex-1">
				{sidebar ? (
					<EditorSidebar
						layout={shown}
						selection={live}
						onSelect={setSelection}
						onHidden={setHidden}
						onDrop={(id, target) => onLayout(moveNode(layout, id, target.parentId, target.beforeId))}
						onStep={stepLayer}
						onCollapse={() => setSidebar(false)}
					/>
				) : null}

				<main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
					<div
						data-styled-fields
						className="flex max-h-[55%] flex-none flex-col gap-3 overflow-y-auto border-b border-[var(--line)] bg-[var(--surface)] px-6 pt-4 pb-4"
					>
						{agentRequestId ? (
							<Notice
								tone="info"
								layout="inline"
								icon="agent"
								role="status"
								actions={
									<button
										type="button"
										onClick={() => {
											void handleClose().then(() => requestOpen({ kind: "screen", screen: "agent" }));
										}}
										className="text-dense font-[var(--weight-medium)] text-[var(--accent)] hover:underline"
									>
										View request
									</button>
								}
							>
								This draft answers an agent request. Send it here yourself and the request closes by itself.
							</Notice>
						) : null}
						{accounts.length > 1 ? (
							<div className="max-w-[420px]">
								<Select
									label="From"
									value={savedMessage?.accountId ?? ""}
									onChange={() => undefined}
									options={accounts.map((item) => ({
										value: item.id,
										label: item.smtpHost ? item.email : `${item.email} (cannot send)`,
									}))}
									// A draft keeps the account it was started from, as in the plain composer.
									disabled
								/>
							</div>
						) : null}

						<div className="flex items-end gap-6">
							{!sidebar ? (
								<button
									type="button"
									aria-label="Show the layers"
									title="Show the layers"
									onClick={() => setSidebar(true)}
									className="flex h-10 w-10 flex-none items-center justify-center rounded-[var(--radius-md)] text-[var(--ink-muted)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
								>
									<Icon name="sidebar" size={16} />
								</button>
							) : null}
							<div className="min-w-0 flex-1">
								<RecipientField
									label="To"
									value={draft.to}
									onChange={(to) => patch({ to })}
									required
									autoFocus={draft.to.length === 0}
									actions={
										!showCopies ? (
											<button
												type="button"
												onClick={() => setShowCopies(true)}
												className="shrink-0 text-sm text-[var(--accent)] hover:underline"
											>
												Add Cc or Bcc
											</button>
										) : undefined
									}
								/>
							</div>
							<div className="flex-none">
								<div className="mb-1 flex items-baseline justify-end">
									<span
										aria-live="polite"
										data-styled-status
										className={`text-sm ${saveState === "error" && !dirty ? "text-[var(--risk)]" : "text-[var(--ink-muted)]"}`}
									>
										{statusLabel}
									</span>
								</div>
								<div className="flex gap-2">
									<Button variant="danger" disabled={busy !== null} onClick={() => setConfirmDelete(true)}>
										Delete
									</Button>
									<Button variant="primary" disabled={busy !== null || !canSend} onClick={() => void handleSend()}>
										{busy === "send" ? "Sending" : "Send"}
									</Button>
								</div>
							</div>
						</div>
						{showCopies ? (
							<>
								<RecipientField label="Cc" value={draft.cc} onChange={(cc) => patch({ cc })} />
								<RecipientField
									label="Bcc"
									value={draft.bcc}
									onChange={(bcc) => patch({ bcc })}
									help="Nobody on the message sees these addresses."
								/>
							</>
						) : null}

						<div className="flex items-end gap-2">
							<div className="min-w-0 flex-1">
								<Field label="Subject" value={draft.subject} onChange={(subject) => patch({ subject })} required />
							</div>
							<AttachMenu
								attachments={attachments}
								documentIds={documentIds}
								onDocumentIds={setDocumentIds}
								open={attachmentsOpen}
								onOpen={setAttachmentsOpen}
							/>
						</div>

						<AttachmentRows attachments={attachments} onDocumentIds={setDocumentIds} />

						{error ? (
							<p role="alert" data-selectable className="border-l-2 border-[var(--risk)] pl-3 text-sm text-[var(--risk)]">
								{error}
							</p>
						) : null}
						{!canSend && account ? (
							<p className="text-sm text-[var(--ink-muted)]">
								{account.email} has no outgoing server, so this can be saved but not sent. Add one under Settings.
							</p>
						) : null}
					</div>

					{onCanvas ? (
						<CanvasStage
							layout={shown}
							label={active ? (layout.breakpoints.find((entry) => entry.id === active)?.name ?? "") : "Default"}
							inputs={NO_INPUTS}
							selection={live}
							onSelect={setSelection}
							onDrop={(id, target) => onLayout(moveNode(layout, id, target.parentId, target.beforeId))}
							onEdit={(blockId, blockPatch) => onLayout(updateBlock(layout, blockId, blockPatch))}
							editing={editing}
							onEditing={setEditing}
							values={values}
							onMeasure={onMeasure}
							onHeight={(minHeight) => onLayout({ ...layout, minHeight })}
							contentHeight={contentHeight}
							onContentHeight={setContentHeight}
						/>
					) : null}

					{mode === "preview" ? (
						<div className="flex min-h-0 flex-1 flex-col bg-[var(--sunken)]">
							<div className="flex h-[40px] flex-none items-center justify-center gap-2 px-3">
								{/* A canvas is looked at at its own breakpoints, so the media
								    queries in the preview are the ones being edited. */}
								<div
									role="group"
									aria-label="Preview width"
									className="flex h-[30px] items-center gap-0.5 rounded-[var(--radius-md)] bg-[var(--surface)] p-0.5 shadow-[var(--shadow-popover)]"
								>
									{[
										// Default has no width of its own: it is the message without a
										// media query, looked at here at the width it is designed at.
										{ id: null, name: "Default", width: null },
										...widestFirst(layout.breakpoints).map((entry) => ({
											id: entry.id,
											name: entry.name,
											width: entry.maxWidth,
										})),
									].map((entry) => (
										<button
											key={entry.id ?? "default"}
											type="button"
											aria-pressed={active === entry.id}
											onClick={() => setBreakpoint(entry.id)}
											className={`h-[26px] rounded-[var(--radius-sm)] px-2 text-sm transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus ${
												active === entry.id
													? "bg-[var(--accent-soft)] text-[var(--accent)]"
													: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
											}`}
										>
											{entry.name}
											{entry.width !== null ? <span className="tabular text-micro"> {entry.width}</span> : null}
										</button>
									))}
								</div>
							</div>
							<div className="min-h-0 flex-1 overflow-y-auto px-6 pb-24">
								{previewError ? (
									<p
										role="alert"
										data-selectable
										className="mx-auto max-w-[620px] border-l-2 border-[var(--risk)] pl-3 text-sm text-[var(--risk)]"
									>
										{previewError}
									</p>
								) : preview ? (
									<div className="mx-auto" style={{ width: shown.width }}>
										<p className="truncate pb-2 text-dense font-[var(--weight-medium)]">{draft.subject || "No subject yet"}</p>
										<LoadPicturesNotice pending={remote.pending} onConfirm={remote.confirm} />
										<iframe
											title="Message preview"
											srcDoc={framed(preview.html, canvasFonts.css, remote.pictures)}
											sandbox=""
											referrerPolicy="no-referrer"
											className="block h-[70vh] w-full rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--canvas-paper)]"
										/>
									</div>
								) : (
									<p className="text-center text-[var(--ink-muted)]">Rendering.</p>
								)}
							</div>
						</div>
					) : null}

					{mode === "code" ? (
						<div className="flex min-h-0 flex-1 flex-col pb-16">
							<div className="min-h-0 flex-1 overflow-auto">
								<HtmlCodeEditor active value={code ?? preview?.markup ?? ""} onChange={setCode} disabled={busy !== null} />
							</div>
							<div className="flex flex-none items-center gap-3 border-t border-[var(--line)] px-3 py-2">
								<Button
									size="dense"
									disabled={code === null}
									onClick={() => {
										void window.juno.mail.templates
											.parseBody(code ?? "")
											.then((next) => {
												// Fonts and breakpoints live in the head of the message, not
												// in the markup that was edited, so they come across from the
												// canvas, and so does the width a filling frame is drawn at,
												// which is not in the markup either.
												onLayout({
													...next,
													fonts: layout.fonts,
													breakpoints: layout.breakpoints,
													width: next.widthMode === "fill" ? layout.width : next.width,
												});
												setCode(null);
												setMode("canvas");
											})
											.catch((cause: unknown) => setError(messageOf(cause)));
									}}
								>
									Apply to canvas
								</Button>
								<p className="text-micro text-[var(--ink-muted)]">
									Markup the canvas knows comes back as the block it was. Anything else comes back as a code block
									where you wrote it, so nothing is lost. The structure is kept, the exact spacing is not.
								</p>
							</div>
						</div>
					) : null}

					<CanvasToolbar
						insertable={onCanvas}
						last={last}
						menu={groupMenu}
						onMenu={setGroupMenu}
						onInsert={insertElement}
						mode={mode}
						onMode={setMode}
						help={help}
						onHelp={setHelp}
					/>
				</main>

				{onCanvas ? (
					<aside className="relative w-[256px] flex-none overflow-y-auto border-l border-[var(--line)] bg-[var(--surface)]">
						{/* Relative so the panel's screen-reader labels, which are
						    absolutely positioned, scroll and clip with it rather than
						    stretching the window's main area. */}
						<DesignPanel
							base={layout}
							active={active}
							onActive={setBreakpoint}
							onBase={onLayout}
							layout={shown}
							inputs={NO_INPUTS}
							selection={live}
							contentHeight={contentHeight}
							measured={measured}
							fonts={canvasFonts}
							onLayout={(next) => restyleLayout({ ...shown, ...next })}
							onReplace={restyleLayout}
							onSection={(id, sectionPatch) => restyleLayout(updateSection(shown, id, sectionPatch))}
							onColumns={(id, columnsPatch) => restyleLayout(updateColumns(shown, id, columnsPatch))}
							onCell={(id, cellPatch) => restyleLayout(updateCell(shown, id, cellPatch))}
							onBlock={(id, blockPatch) => restyleLayout(updateBlock(shown, id, blockPatch))}
							onRemove={(id) => {
								onLayout(removeNode(layout, id));
								setSelection(null);
							}}
							onConvert={convertNode}
							onSelect={setSelection}
						/>
					</aside>
				) : null}
			</div>

			{confirmDelete ? (
				<Dialog title="Delete draft" onClose={() => (busy === null ? setConfirmDelete(false) : undefined)} width="narrow">
					<p className="mt-4 text-[var(--ink-muted)]">Delete this styled mail? It will not be sent.</p>
					<div className="mt-6 flex justify-end gap-2">
						<Button disabled={busy !== null} onClick={() => setConfirmDelete(false)}>
							Keep
						</Button>
						<Button variant="danger" disabled={busy !== null} onClick={() => void handleDelete()}>
							Delete
						</Button>
					</div>
				</Dialog>
			) : null}
		</div>
	);
}
