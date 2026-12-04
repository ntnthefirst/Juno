import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { MailOutboxMessage, StyledSource, StyledSourceKind } from "@shared/types";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { LoadPicturesNotice } from "../../components/LoadPicturesNotice";
import { RowsSkeleton } from "../../components/RowsSkeleton";
import { messageOf } from "../../lib/errors";
import { framed } from "../../lib/framed-preview";
import { contextMenuFor } from "../../lib/native-menu";
import { useRemotePictures } from "../../lib/remote-pictures";
import { StyledSourceCard } from "./StyledSourceCard";
import { findShown } from "../../lib/shown";

type StyledMailPaneProps = {
	/** The account a new styled mail is written from: the one in view, or the first. Null while there is none. */
	accountId: string | null;
	onClose: () => void;
	/** A new styled draft was made, as a copy or empty, and is ready to open in the editor. */
	onStarted: (draft: MailOutboxMessage) => void;
	/** Raised by the screen when its mail changed, so a draft made or sent meanwhile is listed. */
	version?: number;
	/**
	 * False while the composer is open and on top of this column, so one press
	 * of Escape closes one thing.
	 */
	escapeCloses?: boolean;
};

const PAGE = 24;

const keyOf = (source: { kind: StyledSourceKind; id: string }) => `${source.kind}:${source.id}`;

const ICON_BUTTON =
	"flex h-8 w-8 flex-none items-center justify-center rounded-[var(--radius-md)] text-[var(--ink-muted)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/**
 * Styled mail beside the mailbox, as a column on the right: what a new styled
 * mail can start from (decision 85).
 *
 * A styled mail is a mail, written and sent like any other, that happens to be
 * laid out on the canvas. A new one starts as a copy of an earlier one, a
 * draft or one that was sent, or of a saved design, which is what the mail
 * templates of earlier versions are now. A click picks a card. A double click,
 * Enter or "Use a copy" makes the copy, saves it to Drafts and opens it in the
 * editor; "New, empty" does the same from a blank canvas. Nothing is sent from
 * here, and the mailbox stays in view the whole time.
 */
export function StyledMailPane({ accountId, onClose, onStarted, version = 0, escapeCloses = true }: StyledMailPaneProps) {
	const [sources, setSources] = useState<StyledSource[] | null>(null);
	const [nextCursor, setNextCursor] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [selectedKey, setSelectedKey] = useState<string | null>(null);
	const [wide, setWide] = useState(false);
	const [wideHtml, setWideHtml] = useState<{ key: string; html: string } | null>(null);
	const [busy, setBusy] = useState(false);
	const cards = useRef(new Map<string, HTMLButtonElement>());

	// The first page, read again whenever the screen says its mail changed.
	useEffect(() => {
		let cancelled = false;
		window.juno.mail.styled
			.list({ limit: PAGE })
			.then((page) => {
				if (cancelled) return;
				setSources(page.items);
				setNextCursor(page.nextCursor);
				// What was picked stays picked while it is still listed. One that went,
				// a draft sent or deleted meanwhile, hands the pick to the first card.
				setSelectedKey((current) =>
					current && page.items.some((item) => keyOf(item) === current)
						? current
						: page.items[0]
							? keyOf(page.items[0])
							: null,
				);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, [version]);

	async function showMore() {
		if (!nextCursor) return;
		try {
			const page = await window.juno.mail.styled.list({ limit: PAGE, cursor: nextCursor });
			setSources((current) => [...(current ?? []), ...page.items]);
			setNextCursor(page.nextCursor);
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
	}

	useEffect(() => {
		if (!escapeCloses) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || findShown("[role='dialog'], [role='menu']")) return;
			onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose, escapeCloses]);

	const selected = sources?.find((source) => keyOf(source) === selectedKey) ?? null;

	// The picked one at reading size, while the column is wide.
	useEffect(() => {
		if (!wide || !selected) return;
		const key = keyOf(selected);
		let cancelled = false;
		window.juno.mail.styled
			.preview(selected.kind, selected.id)
			.then((preview) => {
				if (!cancelled) setWideHtml({ key, html: preview.bodyHtml });
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, [wide, selected]);
	const shownWide = wide && selected && wideHtml?.key === keyOf(selected) ? wideHtml.html : null;
	const remote = useRemotePictures(shownWide ?? "");

	/** A new styled draft, saved to Drafts and handed to the screen to open. */
	async function start(from: StyledSource | null) {
		if (busy) return;
		if (!accountId) {
			setError("Add a mail account under Settings before writing a styled mail.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			onStarted(await window.juno.mail.styled.create({ accountId, from: from ? { kind: from.kind, id: from.id } : null }));
		} catch (cause: unknown) {
			setError(messageOf(cause));
		} finally {
			setBusy(false);
		}
	}

	async function removeDesign(source: StyledSource) {
		setError(null);
		try {
			await window.juno.mail.styled.hideDesign(source.id);
			const left = (sources ?? []).filter((entry) => keyOf(entry) !== keyOf(source));
			setSources(left);
			setSelectedKey((current) => (current === keyOf(source) ? (left[0] ? keyOf(left[0]) : null) : current));
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
	}

	function onListKey(event: ReactKeyboardEvent) {
		if (!sources || sources.length === 0) return;
		const index = sources.findIndex((source) => keyOf(source) === selectedKey);
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const next = sources[Math.min(Math.max(index + (event.key === "ArrowDown" ? 1 : -1), 0), sources.length - 1)];
			if (next) {
				setSelectedKey(keyOf(next));
				cards.current.get(keyOf(next))?.focus();
			}
		}
		if (event.key === "Enter" && selected) {
			event.preventDefault();
			void start(selected);
		}
	}

	// The platform's menu for a card (decision 59). It says "Show narrow" while
	// this one is the card shown wide, and only a saved design can leave the list.
	function menuFor(source: StyledSource) {
		const key = keyOf(source);
		return contextMenuFor(
			{ kind: "styled", id: source.id, ...(wide && selectedKey === key ? { context: "detail" as const } : {}) },
			{
				"use-copy": () => void start(source),
				"show-wide": () => {
					setSelectedKey(key);
					setWide((value) => !(value && selectedKey === key));
				},
				"remove-from-list": () => void removeDesign(source),
			},
		);
	}

	return (
		<aside
			aria-label="Styled mail"
			className="animate-slide flex h-full min-h-0 flex-none border-l border-[var(--line)] bg-[var(--surface)]"
			style={{ width: wide ? "min(980px, 70%)" : "420px" }}
		>
			{wide ? (
				<div className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-[var(--line)] bg-[var(--sunken)] p-4">
					<div className="flex-none">
						<LoadPicturesNotice pending={remote.pending} onConfirm={remote.confirm} />
					</div>
					{shownWide && selected ? (
						<iframe
							title={`Preview of ${selected.name || "this mail"}`}
							srcDoc={framed(shownWide, "", remote.pictures)}
							sandbox=""
							referrerPolicy="no-referrer"
							className="block min-h-0 w-full flex-1 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--canvas-paper)]"
						/>
					) : (
						<p className="text-sm text-[var(--ink-muted)]">{selected ? "Rendering." : "Pick a card to see it here."}</p>
					)}
				</div>
			) : null}

			<div className="flex h-full min-h-0 w-[420px] flex-none flex-col">
				<div className="flex h-16 flex-none items-center gap-1 border-b border-[var(--line)] pr-3 pl-6">
					<h2 className="min-w-0 flex-1 truncate text-lg font-[var(--weight-semibold)]">Styled mail</h2>
					<Button size="dense" disabled={busy} onClick={() => void start(null)}>
						New, empty
					</Button>
					{wide ? (
						<button type="button" onClick={() => setWide(false)} aria-label="Show narrow" title="Show narrow" className={ICON_BUTTON}>
							<Icon name="collapse" size={16} />
						</button>
					) : null}
					<button type="button" onClick={onClose} aria-label="Close" title="Close" className={ICON_BUTTON}>
						<Icon name="close" size={16} />
					</button>
				</div>

				<div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-4">
					<h3 className="pb-3 text-overline text-[var(--ink-muted)] uppercase">Start from</h3>
					{error ? (
						<p role="alert" data-selectable className="mb-3 border-l-2 border-[var(--risk)] pl-3 text-sm text-[var(--risk)]">
							{error}
						</p>
					) : null}
					{sources === null ? (
						error ? null : (
							<RowsSkeleton rows={3} divided={false} trailing={false} />
						)
					) : sources.length === 0 ? (
						<p className="max-w-[62ch] text-sm text-[var(--ink-muted)]">
							No styled mail yet. Start an empty one, and it will be here to copy the next time.
						</p>
					) : (
						<ul aria-label="Start from" onKeyDown={onListKey} className="flex flex-col gap-3">
							{sources.map((source) => {
								const key = keyOf(source);
								return (
									<StyledSourceCard
										key={key}
										source={source}
										selected={key === selectedKey}
										onSelect={() => setSelectedKey(key)}
										onUse={() => void start(source)}
										onContextMenu={menuFor(source)}
										buttonRef={(element) => {
											if (element) cards.current.set(key, element);
											else cards.current.delete(key);
										}}
									/>
								);
							})}
						</ul>
					)}
					{nextCursor ? (
						<div className="pt-3">
							<Button size="dense" onClick={() => void showMore()}>
								Show more
							</Button>
						</div>
					) : null}
				</div>

				<div className="flex flex-none items-center justify-end border-t border-[var(--line)] px-6 py-4">
					<Button variant="primary" disabled={busy || !selected} onClick={() => (selected ? void start(selected) : undefined)}>
						Use a copy
					</Button>
				</div>
			</div>
		</aside>
	);
}
