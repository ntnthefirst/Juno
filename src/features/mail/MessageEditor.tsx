import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import type { ComposeBlockKind, ComposeBlockVariable, MailWritingSettings, SpellingAtPointer } from "@shared/types";
import { spellLanguageName } from "@shared/spell-language";
import { LIST_STYLE } from "@shared/mail-list-style";
import { chipHtml, VARIABLE_ATTRIBUTE, VARIABLE_NAMES } from "@shared/mail-variables";
import { EMPTY_LINE } from "@shared/mail-lines";
import { SIGNATURE_ATTRIBUTE, signatureHtml } from "@shared/signature";
import { BoldIcon, ItalicIcon, LinkIcon, UnderlineIcon } from "@heroicons/react/24/outline";
import { softStroke } from "../../components/icon-stroke";
import { Button } from "../../components/Button";
import { EmojiPicker } from "../../components/EmojiPicker";
import { Field } from "../../components/Field";
import { InsertImageControl } from "../../components/InsertImageControl";
import { ContextMenu, type MenuItem } from "../../components/Menu";
import { useContextMenu } from "../../lib/use-context-menu";
import {
	selectWordInEditable,
	spellingItems,
	typeOverSelection,
	wordAtPointer,
	type SpellingAction,
} from "../../lib/spelling";
import { useComposerSpelling } from "./use-spelling";
import { TOOLBAR_BUTTON, TOOLBAR_BUTTON_ACTIVE } from "../../components/toolbar-styles";
import { escapeAttribute, isDrawable, REMOTE_IMAGE_NOTE } from "../../lib/remote-image";
import { linesToHtml } from "./blocks/block-text";
import { keepingSelection } from "./kept-selection";
import { LIST_MARKERS, markerOf, type ListMarker } from "./list-marker";
import { ListTool } from "./ListTool";

/**
 * What the composer can ask of the body: the intro and the outro sit in marked
 * elements, so one can be found, replaced or taken out without disturbing the
 * rest of what was typed.
 */
export type MessageEditorHandle = {
	/** The text of the block in the message as it reads now, variables as {{name}}, or null when there is none. */
	readBlock: (kind: ComposeBlockKind) => string | null;
	/**
	 * Puts the block at the start (intro) or end (outro), replacing the one there.
	 * The body is the stored text, and each {{name}} in it becomes a chip. Null
	 * takes the block out.
	 */
	setBlock: (kind: ComposeBlockKind, body: string | null) => void;
	/** The signature as it reads in the message now, or null when there is none. */
	readSignature: () => string | null;
	/**
	 * Puts the signature under what is written, above a quoted original, in
	 * place of the one there. Null takes it out.
	 */
	setSignature: (signature: string | null) => void;
	/** Flags the chips that have nothing to put in for this message. */
	markMissing: (names: ComposeBlockVariable[]) => void;
};

const BLOCK_ATTRIBUTE = "data-juno-block";
const MISSING_ATTRIBUTE = "data-missing";
const TOKEN = new RegExp(String.raw`\{\{(${VARIABLE_NAMES.join("|")})\}\}`, "g");

/** A block body as markup: lines kept, each variable a chip. */
function bodyToHtml(body: string): string {
	return linesToHtml(body).replace(TOKEN, (_token, name: string) => chipHtml(name as ComposeBlockVariable));
}

/**
 * What an element reads as in the plain text twin: its words as laid out, with
 * every chip written as its {{name}} token, so the text never carries a label
 * that looks like a word. innerText needs a rendered element, so a copy is laid
 * out out of sight for the read.
 */
function textOf(element: HTMLElement): string {
	const probe = element.cloneNode(true) as HTMLElement;
	probe.querySelectorAll("[" + VARIABLE_ATTRIBUTE + "]").forEach((chip) => {
		chip.replaceWith(document.createTextNode("{{" + (chip.getAttribute(VARIABLE_ATTRIBUTE) ?? "") + "}}"));
	});
	probe.style.cssText = "position:fixed;left:-99999px;top:0;width:" + (element.clientWidth || 600) + "px;white-space:pre-wrap";
	document.body.appendChild(probe);
	const text = probe.innerText;
	probe.remove();
	return text;
}

/**
 * Where an outro goes. At the very end, except in a reply: the quoted original
 * and the line that introduces it ("On ... wrote") stay last, so the sign-off
 * sits under what was written and not under somebody else's mail.
 */
function outroAnchor(host: HTMLElement): Element | null {
	const quote = [...host.children].find((child) => child.tagName === "BLOCKQUOTE");
	if (!quote) return null;
	// The line that introduces the quote is a line of its own (a `<p>` in drafts
	// made before the composer's lines were used), never an empty one.
	const before = quote.previousElementSibling;
	if (!before || (before.tagName !== "DIV" && before.tagName !== "P")) return quote;
	const intro = (before.textContent ?? "").trim() ? before : quote;
	// The empty line over it keeps the quote apart from the answer, so the
	// sign-off goes above that line, unless it is the only one to write on.
	const gap = intro.previousElementSibling;
	const isGap = gap !== null && !(gap.textContent ?? "").trim() && !gap.querySelector("img");
	const above = isGap ? gap.previousElementSibling : null;
	return isGap && above && !above.hasAttribute(BLOCK_ATTRIBUTE) && !above.hasAttribute(SIGNATURE_ATTRIBUTE) ? gap : intro;
}

/** Whether anything has been written, or left room for, outside the added blocks. */
function hasOwnLines(host: HTMLElement): boolean {
	return [...host.childNodes].some(
		(node) =>
			!(node instanceof Element && (node.hasAttribute(BLOCK_ATTRIBUTE) || node.hasAttribute(SIGNATURE_ATTRIBUTE))),
	);
}

/** The innermost list a place in the message sits in. */
function listAt(host: HTMLElement, node: Node | null): HTMLElement | null {
	const element = node instanceof Element ? node : node?.parentElement;
	const list = element?.closest<HTMLElement>("ul, ol") ?? null;
	return list && host.contains(list) ? list : null;
}

type MessageEditorProps = {
	text: string;
	html: string | null;
	onChange: (text: string, html: string | null) => void;
	/** Drawn at the start of the toolbar, before the formatting buttons. */
	toolbarStart?: ReactNode;
	/**
	 * Settings, Mail, Writing: what Enter does (an empty line between
	 * paragraphs, or the next line) and how words are checked. Null while it
	 * is read, which writes spaced and checks nothing.
	 */
	writing?: MailWritingSettings | null;
	ref?: Ref<MessageEditorHandle>;
};

/**
 * Where a picture at a web address keeps its address while it is in the
 * editor. The editor is part of Juno's window, which loads no picture from an
 * address (lib/remote-image.ts), so the picture is parked without a `src` and
 * drawn as a box with the note as its tooltip. Nothing is fetched, and the
 * address goes back before the message is saved.
 */
const PARKED = "data-juno-src";

function cleanDocument(value: string): Document {
	const document = new DOMParser().parseFromString(value, "text/html");
	document.querySelectorAll("script, iframe, object, embed, form").forEach((node) => node.remove());
	document.querySelectorAll("*").forEach((node) => {
		for (const attribute of [...node.attributes]) {
			if (attribute.name.toLowerCase().startsWith("on")) node.removeAttribute(attribute.name);
		}
	});
	return document;
}

/** A message as the editor shows it, each remote picture parked. */
function forEditor(value: string): string {
	const document = cleanDocument(value);
	document.querySelectorAll("img[src]").forEach((image) => {
		const src = image.getAttribute("src") ?? "";
		if (isDrawable(src)) return;
		image.removeAttribute("src");
		image.setAttribute(PARKED, src);
		if (!image.hasAttribute("title")) image.setAttribute("title", REMOTE_IMAGE_NOTE);
	});
	// A chip is one unit: it is deleted whole and the caret cannot enter it.
	document
		.querySelectorAll("[" + VARIABLE_ATTRIBUTE + "]")
		.forEach((chip) => chip.setAttribute("contenteditable", "false"));
	return document.body.innerHTML;
}

/** What the editor holds, as the message it saves, each parked picture back at its address. */
function forMessage(value: string): string {
	const document = cleanDocument(value);
	document.querySelectorAll(`img[${PARKED}]`).forEach((image) => {
		image.setAttribute("src", image.getAttribute(PARKED) ?? "");
		image.removeAttribute(PARKED);
		if (image.getAttribute("title") === REMOTE_IMAGE_NOTE) image.removeAttribute("title");
	});
	// The warning is for the screen only; a draft keeps the chip as it is.
	document.querySelectorAll("[" + MISSING_ATTRIBUTE + "]").forEach((chip) => {
		chip.removeAttribute(MISSING_ATTRIBUTE);
		chip.removeAttribute("title");
	});
	// A recipient's client puts its own margin and indent on a bare list, so
	// every list without a style of its own is written with the house one. A
	// marker chosen in the toolbar is not such a style and stays behind it.
	document.querySelectorAll<HTMLElement>("ul, ol").forEach((list) => {
		const marker = list.style.listStyleType;
		const own = list.getAttribute("style")?.trim() ?? "";
		if (own && !(marker && list.style.length === 1)) return;
		list.setAttribute("style", LIST_STYLE);
		if (marker) list.style.listStyleType = marker;
	});
	return document.body.innerHTML;
}

/**
 * The message body, with a formatting bar (bold, a list, a link, an image) and
 * an emoji picker. No border, radius or shadow
 * around the body itself, so it reads as the page continuing rather than a
 * box sitting on it.
 */
export default function MessageEditor({
	text,
	html,
	onChange,
	toolbarStart,
	writing = null,
	ref,
}: MessageEditorProps) {
	const lineSpacing = writing?.lineSpacing ?? "spaced";
	const hostRef = useRef<HTMLDivElement>(null);
	const toolbarRef = useRef<HTMLDivElement>(null);
	const savedRangeRef = useRef<Range | null>(null);
	const menu = useContextMenu();
	const [hasSelection, setHasSelection] = useState(false);
	const spelling = useComposerSpelling(hostRef, writing, text);
	const [misspelled, setMisspelled] = useState<SpellingAtPointer>({ word: "", suggestions: [] });
	const missingRef = useRef<ComposeBlockVariable[]>([]);

	const applyMissing = useCallback(() => {
		hostRef.current?.querySelectorAll("[" + VARIABLE_ATTRIBUTE + "]").forEach((chip) => {
			const empty = missingRef.current.includes(chip.getAttribute(VARIABLE_ATTRIBUTE) as ComposeBlockVariable);
			if (empty) {
				chip.setAttribute(MISSING_ATTRIBUTE, "");
				chip.setAttribute("title", "Nothing to put here yet. Fill in the recipient, client or project, or remove it.");
			} else {
				chip.removeAttribute(MISSING_ATTRIBUTE);
				chip.removeAttribute("title");
			}
		});
	}, []);

	const [linkOpen, setLinkOpen] = useState(false);
	const [linkUrl, setLinkUrl] = useState("");
	const [linkReady, setLinkReady] = useState(false);
	const [activeFormats, setActiveFormats] = useState<Set<string>>(new Set());
	const [activeMarker, setActiveMarker] = useState<ListMarker | null>(null);

	// What the caret currently sits inside, so the toolbar can show it: a
	// button stays highlighted for as long as typing there would still be
	// bold, the same way a word processor's ribbon does.
	const refreshActiveFormats = useCallback(() => {
		const host = hostRef.current;
		const selection = window.getSelection();
		if (!host || !selection || selection.rangeCount === 0 || !host.contains(selection.anchorNode)) {
			setActiveFormats(new Set());
			return;
		}
		const next = new Set<string>();
		if (document.queryCommandState("bold")) next.add("bold");
		if (document.queryCommandState("italic")) next.add("italic");
		if (document.queryCommandState("underline")) next.add("underline");
		if (document.queryCommandState("insertUnorderedList")) next.add("ul");
		if (document.queryCommandState("insertOrderedList")) next.add("ol");
		const anchor = selection.anchorNode;
		const anchorElement = anchor instanceof Element ? anchor : anchor?.parentElement;
		if (anchorElement?.closest("a")) next.add("link");
		setActiveFormats(next);
		const list = listAt(host, anchor);
		setActiveMarker(list ? markerOf(list.tagName === "OL", list.style.listStyleType) : null);
	}, []);

	useEffect(() => {
		document.addEventListener("selectionchange", refreshActiveFormats);
		return () => document.removeEventListener("selectionchange", refreshActiveFormats);
	}, [refreshActiveFormats]);

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		if (html) {
			// What the editor holds is compared as the message it would save, so the
			// screen-only warning on a chip is not mistaken for a change.
			const next = forEditor(html);
			if (forMessage(host.innerHTML) !== forMessage(next)) host.innerHTML = next;
		} else {
			const next = text.replace(/\n/g, "<br>");
			if (host.innerHTML !== next) host.innerHTML = next;
		}
		applyMissing();
	}, [html, text, applyMissing]);

	// A click into the link field moves focus off the contentEditable host, so
	// closing the popover on its blur would dismiss it before that click
	// registers. Closing on an outside click instead leaves it open while it
	// is being used.
	useEffect(() => {
		if (!linkOpen) return;
		function onPointerDown(event: MouseEvent) {
			if (toolbarRef.current?.contains(event.target as Node)) return;
			setLinkOpen(false);
		}
		document.addEventListener("mousedown", onPointerDown);
		return () => document.removeEventListener("mousedown", onPointerDown);
	}, [linkOpen]);

	function update() {
		const host = hostRef.current;
		if (!host) return;
		const nextHtml = forMessage(host.innerHTML);
		onChange(textOf(host), nextHtml || null);
		refreshActiveFormats();
	}

	useImperativeHandle(ref, () => ({
		readBlock(kind) {
			const element = hostRef.current?.querySelector<HTMLElement>(`[${BLOCK_ATTRIBUTE}="${kind}"]`);
			return element ? textOf(element) : null;
		},
		readSignature() {
			const element = hostRef.current?.querySelector<HTMLElement>(`[${SIGNATURE_ATTRIBUTE}]`);
			return element ? textOf(element) : null;
		},
		setSignature(signature) {
			const host = hostRef.current;
			if (!host) return;
			host.querySelector(`[${SIGNATURE_ATTRIBUTE}]`)?.remove();
			if (signature !== null) {
				const template = document.createElement("template");
				template.innerHTML = signatureHtml(signature);
				// Straight under the closing line where there is one, so the empty line
				// before a quoted original stays between the signature and the quote.
				const outro = host.querySelector(`[${BLOCK_ATTRIBUTE}="outro"]`);
				host.insertBefore(template.content, outro ? outro.nextSibling : outroAnchor(host));
				// A new message needs a line to write on above what was added.
				if (!hasOwnLines(host)) {
					const line = document.createElement("template");
					line.innerHTML = EMPTY_LINE;
					const first = host.querySelector(`[${BLOCK_ATTRIBUTE}="outro"], [${SIGNATURE_ATTRIBUTE}]`);
					host.insertBefore(line.content, first);
				}
			}
			applyMissing();
			const nextHtml = forMessage(host.innerHTML);
			onChange(textOf(host), nextHtml || null);
		},
		markMissing(names) {
			missingRef.current = names;
			applyMissing();
		},
		setBlock(kind, body) {
			const host = hostRef.current;
			if (!host) return;
			host.querySelector(`[${BLOCK_ATTRIBUTE}="${kind}"]`)?.remove();
			if (body !== null) {
				const element = document.createElement("div");
				element.setAttribute(BLOCK_ATTRIBUTE, kind);
				// Inline, because the message leaves this window and a stylesheet does not.
				element.setAttribute("style", kind === "intro" ? "margin:0 0 16px 0;" : "margin:16px 0 0 0;");
				element.innerHTML = bodyToHtml(body);
				// The closing line goes over the signature, which stays last.
				const signature = host.querySelector(`[${SIGNATURE_ATTRIBUTE}]`);
				host.insertBefore(element, kind === "intro" ? host.firstChild : (signature ?? outroAnchor(host)));
			}
			applyMissing();
			const nextHtml = forMessage(host.innerHTML);
			onChange(textOf(host), nextHtml || null);
		},
	}));

	function captureSelection() {
		const host = hostRef.current;
		if (!host) return;
		const selection = window.getSelection();
		if (selection && selection.rangeCount > 0 && host.contains(selection.anchorNode)) {
			savedRangeRef.current = selection.getRangeAt(0).cloneRange();
		}
	}

	function restoreSelection() {
		const host = hostRef.current;
		if (!host) return;
		host.focus();
		const range = savedRangeRef.current;
		if (!range) return;
		const selection = window.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
	}

	function exec(command: string, arg?: string) {
		hostRef.current?.focus();
		document.execCommand(command, false, arg);
		update();
	}

	// The lists the selection starts and ends in, which is one list unless it
	// was drawn over several.
	function selectedLists(): HTMLElement[] {
		const host = hostRef.current;
		const selection = window.getSelection();
		if (!host || !selection) return [];
		const found = [listAt(host, selection.anchorNode), listAt(host, selection.focusNode)];
		return [...new Set(found)].filter((list): list is HTMLElement => list !== null);
	}

	// The browser's own command changes the kind of the one line the caret is
	// on and splits the list around it. A person means the list, so the list is
	// what changes.
	function setListKind(lists: HTMLElement[], ordered: boolean): HTMLElement[] {
		return lists.map((list) => {
			if ((list.tagName === "OL") === ordered) return list;
			const next = document.createElement(ordered ? "ol" : "ul");
			next.style.cssText = list.style.cssText;
			// The marker belonged to the other kind.
			next.style.listStyleType = "";
			next.append(...list.childNodes);
			list.replaceWith(next);
			return next;
		});
	}

	function toggleList(ordered: boolean) {
		const host = hostRef.current;
		if (!host) return;
		host.focus();
		const lists = selectedLists();
		keepingSelection(host, () => {
			if (lists.some((list) => (list.tagName === "OL") !== ordered)) setListKind(lists, ordered);
			else document.execCommand(ordered ? "insertOrderedList" : "insertUnorderedList");
		});
		update();
	}

	function pickMarker(marker: ListMarker) {
		const host = hostRef.current;
		const choice = LIST_MARKERS.find((item) => item.id === marker);
		if (!host || !choice) return;
		host.focus();
		const lists = selectedLists();
		keepingSelection(host, () => {
			for (const list of setListKind(lists, choice.ordered)) list.style.listStyleType = choice.type;
		});
		update();
	}

	function insertAtSelection(command: string, arg: string) {
		restoreSelection();
		document.execCommand(command, false, arg);
		update();
	}

	function openLink() {
		captureSelection();
		setLinkReady(Boolean(savedRangeRef.current && !savedRangeRef.current.collapsed));
		setLinkOpen((wasOpen) => !wasOpen);
	}

	function confirmLink() {
		const url = linkUrl.trim();
		if (!url || !linkReady) return;
		restoreSelection();
		document.execCommand("createLink", false, url);
		update();
		setLinkOpen(false);
		setLinkUrl("");
	}

	// The right-click menu. The selection is taken when it opens, because pressing
	// a menu item moves focus off the message, and the edit then has to land
	// where the person right-clicked rather than nowhere.
	//
	// While spelling is checked the click is left for Chromium too, which is the
	// only way to learn the word under the pointer and its corrections, and
	// Chromium selects that word as it does so. The selection is taken after.
	async function openEditMenu(event: React.MouseEvent<HTMLDivElement>) {
		if (!spelling.on) {
			captureSelection();
			setHasSelection(Boolean(savedRangeRef.current && !savedRangeRef.current.collapsed));
			setMisspelled({ word: "", suggestions: [] });
			menu.open(event);
			return;
		}
		event.stopPropagation();
		const point = menu.pointOf(event);
		const found = await wordAtPointer();
		captureSelection();
		setHasSelection(Boolean(savedRangeRef.current && !savedRangeRef.current.collapsed));
		setMisspelled(found);
		menu.openAt(point);
	}

	function actOnSpelling(action: SpellingAction) {
		if (action.type === "add") {
			void window.juno.mail.writing.addWord(misspelled.word).then(spelling.recheck);
			return;
		}
		if (action.type !== "replace") return;
		restoreSelection();
		if (selectWordInEditable(misspelled.word)) typeOverSelection(action.text);
	}

	const spellItems: MenuItem[] = [
		...spellingItems(misspelled).map(({ action, ...item }) => ({ ...item, onSelect: () => actOnSpelling(action) })),
		...spelling.others.map((other, index) => ({
			id: `spelling-language-${other}`,
			label: `Check in ${spellLanguageName(other)}`,
			icon: "web" as const,
			description:
				index === 0 && spelling.language ? `This message is checked in ${spellLanguageName(spelling.language)}` : undefined,
			separatorBefore: index === 0 && misspelled.word !== "",
			onSelect: () => spelling.choose(other),
		})),
	];

	// The edit itself fires an input event, so the message state follows on its own.
	function runEdit(kind: "cut" | "copy" | "paste" | "pasteAsText" | "selectAll") {
		restoreSelection();
		void window.juno.app.edit[kind]();
	}

	const editItems: MenuItem[] = [
		...spellItems,
		{
			id: "cut",
			label: "Cut",
			icon: "cut",
			hint: "Ctrl+X",
			disabled: !hasSelection,
			separatorBefore: spellItems.length > 0,
			onSelect: () => runEdit("cut"),
		},
		{ id: "copy", label: "Copy", icon: "copy", hint: "Ctrl+C", disabled: !hasSelection, onSelect: () => runEdit("copy") },
		{
			id: "paste",
			label: "Paste with formatting",
			icon: "paste",
			hint: "Ctrl+V",
			separatorBefore: true,
			onSelect: () => runEdit("paste"),
		},
		{
			id: "paste-text",
			label: "Paste as plain text",
			icon: "paste",
			hint: "Ctrl+Shift+V",
			onSelect: () => runEdit("pasteAsText"),
		},
		{
			id: "select-all",
			label: "Select all",
			separatorBefore: true,
			hint: "Ctrl+A",
			onSelect: () => runEdit("selectAll"),
		},
	];

	/**
	 * Enter with spaced lines starts a paragraph with an empty line over it,
	 * made of the same two pieces every line is (shared/mail-lines.ts), so it
	 * reads the same in any mail client. Shift and Enter is the browser's own
	 * line break and stays close. A list, a quote, an intro or outro and an
	 * empty line keep what Enter always did: a new item, or one line more.
	 */
	function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
		if (lineSpacing !== "spaced" || event.key !== "Enter" || event.nativeEvent.isComposing) return;
		if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
		const host = hostRef.current;
		const selection = window.getSelection();
		if (!host || !selection || selection.rangeCount === 0 || !host.contains(selection.anchorNode)) return;
		const anchor = selection.anchorNode;
		const element = anchor instanceof Element ? anchor : anchor?.parentElement;
		if (!element || listAt(host, anchor)) return;
		if (element.closest(`blockquote, [${BLOCK_ATTRIBUTE}], [${SIGNATURE_ATTRIBUTE}]`)) return;
		const line = element === host ? null : element.closest("div, p");
		const lineText = line && host.contains(line) ? (line.textContent ?? "") : (anchor?.textContent ?? "");
		const hasPicture = line instanceof Element && line.querySelector("img") !== null;
		if (!lineText.trim() && !hasPicture) return;
		event.preventDefault();
		document.execCommand("insertParagraph");
		document.execCommand("insertParagraph");
	}

	function handlePaste(event: React.ClipboardEvent<HTMLDivElement>) {
		const image = [...event.clipboardData.items].find((item) => item.type.startsWith("image/"));
		if (!image) return;
		event.preventDefault();
		const file = image.getAsFile();
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			document.execCommand("insertImage", false, String(reader.result));
			update();
		};
		reader.readAsDataURL(file);
	}

	return (
		<div className="flex h-full min-h-0 flex-col">
			<div
				ref={toolbarRef}
				className="flex flex-none flex-wrap items-center gap-1 border-b border-[var(--line)] bg-[var(--sunken)] p-1.5"
			>
				{toolbarStart ? (
					<>
						{toolbarStart}
						<span aria-hidden className="mx-1 h-5 w-px bg-[var(--line-strong)]" />
					</>
				) : null}
				<button
					type="button"
					aria-label="Bold"
					aria-pressed={activeFormats.has("bold")}
					title="Bold"
					onClick={() => exec("bold")}
					className={`${TOOLBAR_BUTTON}${activeFormats.has("bold") ? ` ${TOOLBAR_BUTTON_ACTIVE}` : ""}`}
				>
					<BoldIcon width={16} height={16} strokeWidth={softStroke(16)} aria-hidden />
				</button>
				<button
					type="button"
					aria-label="Italic"
					aria-pressed={activeFormats.has("italic")}
					title="Italic"
					onClick={() => exec("italic")}
					className={`${TOOLBAR_BUTTON}${activeFormats.has("italic") ? ` ${TOOLBAR_BUTTON_ACTIVE}` : ""}`}
				>
					<ItalicIcon width={16} height={16} strokeWidth={softStroke(16)} aria-hidden />
				</button>
				<button
					type="button"
					aria-label="Underline"
					aria-pressed={activeFormats.has("underline")}
					title="Underline"
					onClick={() => exec("underline")}
					className={`${TOOLBAR_BUTTON}${activeFormats.has("underline") ? ` ${TOOLBAR_BUTTON_ACTIVE}` : ""}`}
				>
					<UnderlineIcon width={16} height={16} strokeWidth={softStroke(16)} aria-hidden />
				</button>

				<span aria-hidden className="mx-1 h-5 w-px bg-[var(--line-strong)]" />

				<ListTool
					ordered={false}
					active={activeFormats.has("ul")}
					marker={activeMarker}
					onToggle={() => toggleList(false)}
					onPick={pickMarker}
				/>
				<ListTool
					ordered
					active={activeFormats.has("ol")}
					marker={activeMarker}
					onToggle={() => toggleList(true)}
					onPick={pickMarker}
				/>

				<span aria-hidden className="mx-1 h-5 w-px bg-[var(--line-strong)]" />

				<div className="relative">
					<button
						type="button"
						aria-label="Link"
						aria-pressed={linkOpen || activeFormats.has("link")}
						title="Link"
						onClick={openLink}
						className={`${TOOLBAR_BUTTON}${linkOpen || activeFormats.has("link") ? ` ${TOOLBAR_BUTTON_ACTIVE}` : ""}`}
					>
						<LinkIcon width={16} height={16} strokeWidth={softStroke(16)} aria-hidden />
					</button>
					{linkOpen ? (
						<div
							className="absolute top-[calc(100%+4px)] left-0 z-10 w-[280px] rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] p-4"
							style={{ boxShadow: "var(--shadow-popover)" }}
						>
							{linkReady ? (
								<Field label="Link to" value={linkUrl} onChange={setLinkUrl} placeholder="https://example.com" />
							) : (
								<p className="text-sm text-[var(--ink-muted)]">
									Select the words that should become the link, then open this again.
								</p>
							)}
							{linkReady ? (
								<div className="mt-2 flex justify-end">
									<Button size="dense" variant="primary" disabled={!linkUrl.trim()} onClick={confirmLink}>
										Insert
									</Button>
								</div>
							) : null}
						</div>
					) : null}
				</div>

				<InsertImageControl
					onInsert={(src) =>
						isDrawable(src)
							? insertAtSelection("insertImage", src)
							: insertAtSelection(
									"insertHTML",
									`<img ${PARKED}="${escapeAttribute(src)}" alt="" title="${escapeAttribute(REMOTE_IMAGE_NOTE)}">`,
								)
					}
				/>
				<EmojiPicker onInsert={(emoji) => insertAtSelection("insertText", emoji)} />
			</div>

			<div
				ref={hostRef}
				contentEditable
				role="textbox"
				aria-label="Message"
				aria-multiline="true"
				onInput={update}
				onKeyDown={handleKeyDown}
				onPaste={handlePaste}
				onContextMenu={(event) => void openEditMenu(event)}
				spellCheck={spelling.on}
				onKeyUp={refreshActiveFormats}
				onMouseUp={refreshActiveFormats}
				onFocus={refreshActiveFormats}
				onBlur={refreshActiveFormats}
				data-placeholder="Write your message"
				className="min-h-0 flex-1 overflow-y-auto bg-[var(--surface)] px-6 py-4 text-document text-[var(--ink)] outline-none empty:before:text-[var(--ink-faint)] empty:before:content-[attr(data-placeholder)] [&_a]:text-[var(--accent)] [&_a]:underline [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-6 [&_ol]:pl-6 [&_ul_ul]:list-[circle] [&_ol_ul]:list-[circle] [&_ul_ul_ul]:list-[square] [&_[data-juno-variable]]:mx-0.5 [&_[data-juno-variable]]:inline-flex [&_[data-juno-variable]]:h-[22px] [&_[data-juno-variable]]:items-center [&_[data-juno-variable]]:rounded-[var(--radius-sm)] [&_[data-juno-variable]]:bg-[var(--accent-soft)] [&_[data-juno-variable]]:px-1.5 [&_[data-juno-variable]]:align-baseline [&_[data-juno-variable]]:text-sm [&_[data-juno-variable]]:font-[var(--weight-medium)] [&_[data-juno-variable]]:text-[var(--accent)] [&_[data-missing]]:bg-[var(--warn-soft)] [&_[data-missing]]:text-[var(--warn)] [&_img]:max-w-full [&_img]:rounded-[var(--radius-md)] [&_img[data-juno-src]]:inline-block [&_img[data-juno-src]]:min-h-12 [&_img[data-juno-src]]:min-w-32 [&_img[data-juno-src]]:border [&_img[data-juno-src]]:border-dashed [&_img[data-juno-src]]:border-[var(--line-strong)] [&_img[data-juno-src]]:bg-[var(--sunken)] [&_img[data-juno-src]]:p-2 [&_img[data-juno-src]]:text-sm [&_img[data-juno-src]]:text-[var(--ink-muted)]"
			/>
			{menu.at ? <ContextMenu at={menu.at} items={editItems} onClose={menu.close} ariaLabel="Edit message" /> : null}
		</div>
	);
}
