import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
	ComposeBlock,
	ComposeBlockContext,
	ComposeBlockKind,
	MailAccount,
	MailAddress,
	MailOriginalFile,
	MailOutboxMessage,
} from "@shared/types";
import { Button } from "../../components/Button";
import { Field } from "../../components/Field";
import { Notice } from "../../components/Notice";
import { requestOpen } from "../../lib/open-entity";
import { Select } from "../../components/Select";
import { messageOf } from "../../lib/errors";
import { BlockMenu, type ManageTarget } from "./blocks/BlockMenu";
import { squash } from "./blocks/block-text";
import MessageEditor, { type MessageEditorHandle } from "./MessageEditor";
import { useFileDrop } from "../../lib/use-file-drop";
import { AttachMenu } from "./AttachMenu";
import { AttachmentRows } from "./AttachmentRows";
import { RecipientField } from "./RecipientField";
import { useDraftAttachments } from "./use-draft-attachments";
import { findShown } from "../../lib/shown";

export type ComposeSeed = {
	accountId?: string;
	to?: MailAddress[];
	cc?: MailAddress[];
	/** Copies nobody else on the message sees, for a mail to several clients at once. */
	bcc?: MailAddress[];
	subject?: string;
	bodyText?: string;
	/** The same body as markup, for a reply that quotes the original in a blockquote. */
	bodyHtml?: string;
	replyToMessageId?: string | null;
	clientId?: string | null;
	projectId?: string | null;
	documentIds?: string[];
	/**
	 * The message being forwarded and the files of it that go along. The draft
	 * is made as the page opens so the files can be put on it, and it is taken
	 * away again when the forward is closed unchanged.
	 */
	original?: { id: string; files: MailOriginalFile[] };
	draft?: MailOutboxMessage;
};

type ComposePageProps = {
	seed: ComposeSeed;
	onClose: () => void;
	onDeleted: () => void;
	/** `closedRequest` is the title of the agent request that sending this draft closed, if there was one. */
	onDone: (message: MailOutboxMessage, queued: boolean, closedRequest?: string | null) => void;
	/**
	 * Opens the manage screen for intros and outros. The draft is saved first and
	 * handed over, so coming back reopens the message as it was left. Left out
	 * where the composer has no screen to go back to, and the menus then only pick.
	 */
	onManage?: (draft: MailOutboxMessage | null, target: ManageTarget) => void;
	/**
	 * False while something else on the screen that Escape also closes is on
	 * top (the styled mail column), so one press closes one thing.
	 */
	escapeCloses?: boolean;
	/**
	 * Raised by the screen when somebody leaves the message for something else,
	 * such as another folder. The page closes as Escape closes it, saving a
	 * change that has not been saved yet first.
	 */
	closeRequest?: number;
};

type BlockState = Record<ComposeBlockKind, string | null>;

type SaveState = "idle" | "pending" | "saving" | "saved" | "error";

/**
 * Fills the whole content area, edge to edge: no header bar, no maximum
 * width, nothing boxed around the body. A back arrow and a title read as a
 * form; this reads as a blank message the way a mail client's own compose
 * window does, on any size of screen.
 */
export function ComposePage({
	seed,
	onClose,
	onDeleted,
	onDone,
	onManage,
	escapeCloses = true,
	closeRequest = 0,
}: ComposePageProps) {
	// The page replaces the list it was opened from, so the row that opened it is
	// remembered by its id, read before any field here takes the focus, and
	// focused again once the list is back.
	const [openerRow] = useState(() => {
		const active = document.activeElement;
		return active instanceof HTMLElement ? (active.closest("[data-row-id]")?.getAttribute("data-row-id") ?? null) : null;
	});
	useEffect(() => {
		if (!openerRow) return;
		return () => {
			window.requestAnimationFrame(() => {
				const active = document.activeElement;
				if (active !== null && active !== document.body) return;
				findShown<HTMLElement>(`[data-row-id="${CSS.escape(openerRow)}"]`)?.focus({ preventScroll: true });
			});
		};
	}, [openerRow]);
	const [accounts, setAccounts] = useState<MailAccount[]>([]);
	// The job the message is about: the one it was started from, or the one a
	// reopened draft was saved with. It decides where a kept file goes.
	const projectId = seed.draft?.projectId ?? seed.projectId ?? null;
	const [accountId, setAccountId] = useState(seed.draft?.accountId ?? seed.accountId ?? "");
	const [to, setTo] = useState<MailAddress[]>(seed.draft?.to ?? seed.to ?? []);
	const [cc, setCc] = useState<MailAddress[]>(seed.draft?.cc ?? seed.cc ?? []);
	const [bcc, setBcc] = useState<MailAddress[]>(seed.draft?.bcc ?? seed.bcc ?? []);
	const [showCopies, setShowCopies] = useState(
		(seed.draft?.cc ?? seed.cc ?? []).length > 0 || (seed.draft?.bcc ?? seed.bcc ?? []).length > 0,
	);
	const [subject, setSubject] = useState(seed.draft?.subject ?? seed.subject ?? "");
	const [bodyText, setBodyText] = useState(seed.draft?.bodyText ?? seed.bodyText ?? "");
	const [bodyHtml, setBodyHtml] = useState<string | null>(seed.draft?.bodyHtml ?? seed.bodyHtml ?? null);
	const [clientId, setClientId] = useState(seed.draft?.clientId ?? seed.clientId ?? "");
	const [documentIds, setDocumentIds] = useState<string[]>(
		seed.draft?.attachments.map((attachment) => attachment.documentId) ?? seed.documentIds ?? [],
	);
	const [attachmentsOpen, setAttachmentsOpen] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<"send" | "delete" | null>(null);
	const [savedMessage, setSavedMessage] = useState<MailOutboxMessage | null>(seed.draft ?? null);
	const [saveState, setSaveState] = useState<SaveState>("idle");
	// Set when an agent asked to send this draft and nobody has answered yet.
	const [agentRequestId, setAgentRequestId] = useState<string | null>(null);

	const draftId = seed.draft?.id ?? null;
	useEffect(() => {
		if (!draftId) return;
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

	const editorRef = useRef<MessageEditorHandle>(null);
	// Set once the person has changed the body, which is what tells a forward
	// that was opened and closed again from one that was written. The lines the
	// rules add on their own do not count.
	const [bodyTouched, setBodyTouched] = useState(false);
	const ruleEditing = useRef(false);

	// Intros and outros. A kind is "auto" until the person takes it over, which is
	// choosing a block, choosing none, or editing the line: after any of those the
	// rules never touch it again. A reopened draft already has what it was given.
	const [blocks, setBlocks] = useState<ComposeBlock[] | null>(null);
	const [activeBlocks, setActiveBlocks] = useState<BlockState>({ intro: null, outro: null });
	const [insertedBlocks, setInsertedBlocks] = useState<BlockState>({ intro: null, outro: null });
	const insertedRef = useRef<BlockState>({ intro: null, outro: null });
	const blockMode = useRef<Record<ComposeBlockKind, "auto" | "manual" | "off">>({
		intro: seed.draft ? "manual" : "auto",
		outro: seed.draft ? "manual" : "auto",
	});

	const recordBlock = useCallback((kind: ComposeBlockKind, blockId: string | null, text: string | null) => {
		insertedRef.current = { ...insertedRef.current, [kind]: text };
		setInsertedBlocks(insertedRef.current);
		setActiveBlocks((current) => ({ ...current, [kind]: blockId }));
	}, []);

	useEffect(() => {
		let cancelled = false;
		window.juno.mail.accounts
			.list()
			.then((accountRows) => {
				if (cancelled) return;
				setAccounts(accountRows);
				setAccountId(
					(current) =>
						current || accountRows.find((account) => account.smtpHost)?.id || accountRows[0]?.id || "",
				);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		let cancelled = false;
		window.juno.mail.blocks
			.list()
			.then((rows) => {
				if (!cancelled) setBlocks(rows);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const replying = Boolean(seed.draft?.replyToMessageId ?? seed.replyToMessageId);
	const blockContext = useMemo<ComposeBlockContext>(
		() => ({ reply: replying, to, clientId: clientId || null, projectId }),
		[replying, to, clientId, projectId],
	);

	// Once when the composer opens and again when the recipient becomes known,
	// for as long as the line is still the one that was put there.
	useEffect(() => {
		if (blocks === null) return;
		if (blockMode.current.intro !== "auto" && blockMode.current.outro !== "auto") return;
		let cancelled = false;
		window.juno.mail.blocks
			.resolve(blockContext)
			.then((found) => {
				const editor = editorRef.current;
				if (cancelled || !editor) return;
				for (const kind of ["intro", "outro"] as const) {
					if (blockMode.current[kind] !== "auto") continue;
					const put = insertedRef.current[kind];
					const inMessage = editor.readBlock(kind);
					if (inMessage !== null && (put === null || squash(inMessage) !== squash(put))) {
						blockMode.current[kind] = "manual";
						continue;
					}
					const next = found[kind];
					const body = next?.block.body ?? null;
					if (body === put) continue;
					ruleEditing.current = true;
					try {
						editor.setBlock(kind, body);
					} finally {
						ruleEditing.current = false;
					}
					recordBlock(kind, next?.block.id ?? null, body);
				}
			})
			.catch(() => {
				// A line added for you is a convenience. If it cannot be worked out the
				// message starts as it would have, and there is nothing to report.
			});
		return () => {
			cancelled = true;
		};
	}, [blocks, blockContext, recordBlock]);

	// A chip with nothing to put in is flagged in the message, so it is seen
	// before Send refuses it. Asked again whenever the recipient, the client or
	// the project changes, and for a draft that was saved and reopened.
	useEffect(() => {
		let cancelled = false;
		window.juno.mail.blocks
			.values(blockContext)
			.then((values) => {
				if (cancelled) return;
				const empty = (Object.keys(values) as (keyof typeof values)[]).filter((name) => !values[name]?.trim());
				editorRef.current?.markMissing(empty);
			})
			.catch(() => {
				// The flag is a courtesy. Sending checks the same thing and says so.
			});
		return () => {
			cancelled = true;
		};
	}, [blockContext, bodyHtml]);

	async function pickBlock(kind: ComposeBlockKind, blockId: string | null) {
		const editor = editorRef.current;
		if (!editor) return;
		if (blockId === null) {
			editor.setBlock(kind, null);
			blockMode.current[kind] = "off";
			recordBlock(kind, null, null);
			return;
		}
		try {
			const rendered = await window.juno.mail.blocks.render(blockId, blockContext);
			// The stored body goes in, so its variables are chips. They take their
			// values when the message is sent.
			editor.setBlock(kind, rendered.block.body);
			blockMode.current[kind] = "manual";
			recordBlock(kind, blockId, rendered.block.body);
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
	}

	const addressKey = [...to, ...cc, ...bcc].map((address) => address.address).join(",");
	useEffect(() => {
		const addresses = addressKey.split(",").filter(Boolean);
		if (addresses.length === 0) return;
		let cancelled = false;
		window.juno.mail.recipients.clientsFor(addresses).then((rows) => {
			if (!cancelled) setClientId((current) => current || rows[0]?.clientId || "");
		});
		return () => {
			cancelled = true;
		};
	}, [addressKey]);

	function editBody(text: string, html: string | null) {
		if (!ruleEditing.current) setBodyTouched(true);
		setBodyText(text);
		setBodyHtml(html);
	}

	// Files from this computer live on the saved draft, so they are read from it.
	const files = savedMessage?.files ?? [];

	// A message holding only the lines the rules added is still an empty message,
	// so opening the composer does not leave a draft behind.
	const typedText = [insertedBlocks.intro, insertedBlocks.outro].reduce<string>(
		(rest, line) => (line ? rest.replace(line, "") : rest),
		bodyText,
	);
	const isEmpty =
		to.length === 0 && cc.length === 0 && bcc.length === 0 && !subject.trim() && !typedText.trim() && documentIds.length === 0 &&
		files.length === 0;

	// Read through a ref rather than depended on directly: persist's own
	// success calls setSavedMessage, and depending on that state would give
	// persist a new identity after every save, which would retrigger the
	// autosave effect below on its own and never let the status settle on
	// "Saved to drafts".
	const savedMessageRef = useRef(savedMessage);
	useEffect(() => {
		savedMessageRef.current = savedMessage;
	}, [savedMessage]);

	const persist = useCallback(
		async (evenIfEmpty: boolean): Promise<MailOutboxMessage | null> => {
			if (isEmpty && !evenIfEmpty) return savedMessageRef.current;
			if (!accountId) return savedMessageRef.current;
			setSaveState("saving");
			try {
				const input = {
					to,
					cc,
					bcc,
					subject,
					bodyText,
					bodyHtml,
					clientId: clientId || null,
					projectId,
					documentIds,
					replyToMessageId: seed.draft?.replyToMessageId ?? seed.replyToMessageId ?? null,
				};
				const existing = savedMessageRef.current;
				const message = existing
					? await window.juno.mail.outbox.updateDraft(existing.id, input)
					: await window.juno.mail.outbox.createDraft({ accountId, ...input });
				setSavedMessage(message);
				setSaveState("saved");
				return message;
			} catch (cause: unknown) {
				setSaveState("error");
				setError(messageOf(cause));
				return null;
			}
		},
		[
			isEmpty,
			accountId,
			to,
			cc,
			bcc,
			subject,
			bodyText,
			bodyHtml,
			clientId,
			documentIds,
			projectId,
			seed.draft,
			seed.replyToMessageId,
		],
	);

	// Anything typed or added, once there is at least one of it, is worth
	// keeping: this fires on the next pause in typing rather than waiting for a
	// deliberate "save draft" click that a mail client's own compose window
	// does not ask for either.
	const firstRunRef = useRef(true);
	useEffect(() => {
		if (firstRunRef.current) {
			firstRunRef.current = false;
			return;
		}
		if (busy) return;
		if (isEmpty) {
			const timer = window.setTimeout(() => setSaveState("idle"), 0);
			return () => window.clearTimeout(timer);
		}
		const pendingTimer = window.setTimeout(() => setSaveState("pending"), 0);
		const saveTimer = window.setTimeout(() => void persist(false), 900);
		return () => {
			window.clearTimeout(pendingTimer);
			window.clearTimeout(saveTimer);
		};
	}, [to, cc, bcc, subject, bodyText, bodyHtml, documentIds, isEmpty, busy, persist]);

	/**
	 * A file from this computer is copied onto the draft, so the draft has to
	 * exist first. Saved now even when nothing else has been typed.
	 */
	async function ensureDraft(): Promise<MailOutboxMessage | null> {
		if (savedMessageRef.current) return savedMessageRef.current;
		if (!accountId) {
			setError("Add a mail account under Settings before attaching files.");
			return null;
		}
		return persist(true);
	}

	const attachments = useDraftAttachments({
		open: attachmentsOpen,
		clientId: clientId || null,
		projectId,
		documentIds,
		onDocumentIds: setDocumentIds,
		saved: savedMessage,
		ensureDraft,
		onSaved: setSavedMessage,
		onError: setError,
	});

	// A forward carries the original's files. The draft has to exist to hold
	// them, so it is made as the page opens and the files go on it, all or none.
	// When they cannot (too large together, not downloaded yet) the message
	// still opens, without them, with the reason in the error line. Which files
	// came from the original is kept in `originalFileIds`, apart from the rest
	// of the draft's files, so that a choice of leaving them out can act on
	// exactly those. The ref keeps a second run of the effect from attaching
	// them twice.
	const [originalFileIds, setOriginalFileIds] = useState<string[]>([]);
	const carriedOriginal = useRef(false);
	const ensureDraftRef = useRef(ensureDraft);
	useEffect(() => {
		ensureDraftRef.current = ensureDraft;
	});
	const forwardOf = seed.original?.id ?? null;
	const isReopened = Boolean(seed.draft);
	useEffect(() => {
		if (!forwardOf || isReopened || carriedOriginal.current) return;
		carriedOriginal.current = true;
		void (async () => {
			const draft = await ensureDraftRef.current();
			if (!draft) return;
			try {
				const message = await window.juno.mail.outbox.files.addOriginals(draft.id, forwardOf);
				setSavedMessage(message);
				setOriginalFileIds(message.files.map((file) => file.id));
			} catch (cause: unknown) {
				setError(messageOf(cause));
			}
		})();
	}, [forwardOf, isReopened]);

	const drop = useFileDrop((dropped) => void attachments.attachDropped(dropped), { acceptOwn: true });

	async function handleSend() {
		if (busy) return;
		setBusy("send");
		setError(null);
		try {
			const message = await persist(true);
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
		const existing = savedMessageRef.current;
		if (busy) return;
		if (!existing) {
			onDeleted();
			return;
		}
		setBusy("delete");
		setError(null);
		try {
			await window.juno.mail.outbox.remove(existing.id);
			onDeleted();
		} catch (cause: unknown) {
			setError(messageOf(cause));
			setBusy(null);
		}
	}

	async function manageBlocks(target: ManageTarget) {
		if (busy) return;
		const saved = await persist(false);
		onManage?.(saved, target);
	}

	// Whether this is a forward that has not been changed, which has nothing
	// worth keeping: the draft made for its files goes with it.
	const sameAddresses = (a: MailAddress[], b: MailAddress[] | undefined) =>
		a.map((entry) => entry.address).join(",") === (b ?? []).map((entry) => entry.address).join(",");
	const forwardUnchanged =
		seed.original !== undefined &&
		!seed.draft &&
		savedMessage !== null &&
		!bodyTouched &&
		sameAddresses(to, seed.to) &&
		sameAddresses(cc, seed.cc) &&
		sameAddresses(bcc, seed.bcc) &&
		subject === (seed.subject ?? "") &&
		documentIds.join(",") === (seed.documentIds ?? []).join(",") &&
		files.length === originalFileIds.length &&
		files.every((file) => originalFileIds.includes(file.id));
	const unchangedRef = useRef(false);
	useEffect(() => {
		unchangedRef.current = forwardUnchanged;
	});

	const handleClose = useCallback(async () => {
		if (busy) return;
		const draft = savedMessageRef.current;
		if (unchangedRef.current && draft) {
			try {
				await window.juno.mail.outbox.remove(draft.id);
			} catch (cause: unknown) {
				setError(messageOf(cause));
				return;
			}
			onClose();
			return;
		}
		if (saveState === "pending") await persist(false);
		onClose();
	}, [busy, saveState, persist, onClose]);

	// Answered once per request, so a later render does not close it again.
	const answeredClose = useRef(closeRequest);
	useEffect(() => {
		if (closeRequest === answeredClose.current) return;
		answeredClose.current = closeRequest;
		void handleClose();
	}, [closeRequest, handleClose]);

	// The close button is gone; Escape is the way out, the same as it is on
	// every other full-screen form in the app.
	useEffect(() => {
		if (!escapeCloses) return;
		function onKey(event: KeyboardEvent) {
			// The recipient suggestions take their own Escape first.
			if (event.key !== "Escape" || event.defaultPrevented) return;
			if (findShown("[role='dialog']")) return;
			void handleClose();
		}
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [handleClose, escapeCloses]);

	const account = accounts.find((item) => item.id === accountId) ?? null;
	const canSend = account !== null && account.smtpHost !== null;

	const statusLabel =
		busy === "send"
			? "Sending"
			: saveState === "saving"
				? "Saving"
				: saveState === "pending"
					? "Unsaved changes"
					: saveState === "saved"
						? "Saved to drafts"
						: saveState === "error"
							? "Could not save"
							: seed.draft
								? "Draft"
								: "";

	return (
		<div {...drop.bind} className="relative flex h-full min-h-0 flex-col">
			{drop.dragging ? (
				<div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)]">
					<p className="font-[var(--weight-medium)] text-[var(--accent)]">Drop to attach. Nothing is kept unless you ask.</p>
				</div>
			) : null}
			<div className="min-h-0 flex-1 overflow-y-auto">
				<div className="flex min-h-full flex-col gap-3 px-6 pt-4 pb-6">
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
								value={accountId}
								onChange={setAccountId}
								options={accounts.map((item) => ({
									value: item.id,
									label: item.smtpHost ? item.email : `${item.email} (cannot send)`,
								}))}
								disabled={Boolean(seed.draft)}
							/>
						</div>
					) : null}

					<div className="flex items-end gap-[max(200px,20vw)]">
						<div className="min-w-0 flex-1">
							<RecipientField
								label="To"
								value={to}
								onChange={setTo}
								required
								autoFocus={!seed.draft}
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
									className={`text-sm ${saveState === "error" ? "text-[var(--risk)]" : "text-[var(--ink-muted)]"}`}
								>
									{statusLabel}
								</span>
							</div>
							<div className="flex gap-2">
								<Button variant="danger" disabled={busy !== null} onClick={() => void handleDelete()}>
									Delete
								</Button>
								<Button
									variant="primary"
									disabled={busy !== null || !canSend}
									onClick={() => void handleSend()}
								>
									{busy === "send" ? "Sending" : "Send"}
								</Button>
							</div>
						</div>
					</div>
					{showCopies ? (
						<>
							<RecipientField
								label="Cc"
								value={cc}
								onChange={setCc}
							/>
							<RecipientField
								label="Bcc"
								value={bcc}
								onChange={setBcc}
								help="Nobody on the message sees these addresses."
							/>
						</>
					) : null}

					<div className="flex items-end gap-2">
						<div className="min-w-0 flex-1">
							<Field
								label="Subject"
								value={subject}
								onChange={setSubject}
								required
							/>
						</div>
						<AttachMenu
							attachments={attachments}
							documentIds={documentIds}
							onDocumentIds={setDocumentIds}
							open={attachmentsOpen}
							onOpen={setAttachmentsOpen}
						/>
					</div>

					<AttachmentRows attachments={attachments} onDocumentIds={setDocumentIds} originalFileIds={originalFileIds} />

					{error ? (
						<p
							role="alert"
							data-selectable
							className="border-l-2 border-[var(--risk)] pl-3 text-sm text-[var(--risk)]"
						>
							{error}
						</p>
					) : null}
					{!canSend && account ? (
						<p className="text-sm text-[var(--ink-muted)]">
							{account.email} has no outgoing server, so this can be saved but not sent. Add one under Settings.
						</p>
					) : null}

					<div className="min-h-[240px] flex-1">
						<MessageEditor
							ref={editorRef}
							text={bodyText}
							html={bodyHtml}
							onChange={editBody}
							toolbarStart={
								<>
									{(["intro", "outro"] as const).map((kind) => (
										<BlockMenu
											key={kind}
											kind={kind}
											blocks={(blocks ?? []).filter((block) => block.kind === kind)}
											activeId={activeBlocks[kind]}
											onPick={(blockId) => void pickBlock(kind, blockId)}
											onManage={onManage ? (target) => void manageBlocks(target) : undefined}
										/>
									))}
								</>
							}
						/>
					</div>
				</div>
			</div>
		</div>
	);
}
