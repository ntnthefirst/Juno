import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
	ComposeBlock,
	ComposeBlockContext,
	ComposeBlockKind,
	MailAccount,
	MailAddress,
	MailWritingSettings,
	MailOutboxMessage,
	SettingsTarget,
} from "@shared/types";
import { Button } from "../../components/Button";
import { Field } from "../../components/Field";
import { Notice } from "../../components/Notice";
import { requestOpen } from "../../lib/open-entity";
import { messageOf } from "../../lib/errors";
import { BlockMenu, type ManageTarget } from "./blocks/BlockMenu";
import { squash } from "./blocks/block-text";
import MessageEditor, { type MessageEditorHandle } from "./MessageEditor";
import { useFileDrop } from "../../lib/use-file-drop";
import { AttachMenu } from "./AttachMenu";
import { AttachmentRows } from "./AttachmentRows";
import { OriginalFilesRow } from "./OriginalFilesRow";
import { RecipientField } from "./RecipientField";
import { useDraftAttachments } from "./use-draft-attachments";
import { useOriginalFiles, type ForwardedOriginal } from "./use-original-files";
import { findShown } from "../../lib/shown";
import { endsWithSignature, swapSignature } from "@shared/signature";
import { FromPicker } from "./FromPicker";
import { NO_REMINDER, type Remind } from "./remind";
import { RemindChoice } from "./RemindChoice";
import { SendButton } from "./SendButton";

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
	 * The message being forwarded and what of it goes along. The draft is made
	 * as the page opens so its files can be put on it, and it is taken away
	 * again when the forward is closed unchanged.
	 */
	original?: ForwardedOriginal;
	draft?: MailOutboxMessage;
};

type ComposePageProps = {
	seed: ComposeSeed;
	onClose: () => void;
	onDeleted: () => void;
	/** `closedRequest` is the title of the agent request that sending this draft closed, if there was one. */
	onDone: (message: MailOutboxMessage, queued: boolean, closedRequest?: string | null) => void;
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
	// The From the person chose, which is a change to save. One filled in on opening is not.
	const [pickedAccount, setPickedAccount] = useState<string | null>(null);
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
	const [remind, setRemind] = useState<Remind>(
		seed.draft ? { days: seed.draft.replyWatchDays, until: seed.draft.replyWatchUntil } : NO_REMINDER,
	);
	// A time a scheduled message kept when it was taken back to be edited, if it is still ahead.
	const [scheduled] = useState(() => {
		const at = seed.draft?.sendAfter ?? null;
		return at !== null && at > new Date().toISOString() ? at : null;
	});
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
	const bodyTouchedRef = useRef(false);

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

	// Read again when the settings window closes, where the blocks and an
	// account's signature are edited, so the message and its menus follow what
	// was just saved without leaving it.
	const [blocksVersion, setBlocksVersion] = useState(0);
	useEffect(() => window.juno.window.onChildClosed(() => setBlocksVersion((version) => version + 1)), []);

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
	}, [blocksVersion]);

	useEffect(() => {
		let cancelled = false;
		window.juno.mail.blocks
			.list()
			.then((rows) => {
				if (!cancelled) setBlocks((current) => (current && sameBlocks(current, rows) ? current : rows));
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, [blocksVersion]);

	// What Enter does and how words are checked, read with the blocks, since
	// all of them are kept in settings and change while Settings is open over this.
	const [writing, setWriting] = useState<MailWritingSettings | null>(null);
	useEffect(() => {
		let cancelled = false;
		window.juno.mail.writing
			.get()
			.then((next) => {
				if (!cancelled) setWriting(next);
			})
			.catch(() => {
				// Spaced and unchecked until it can be read, and a message can be written either way.
			});
		return () => {
			cancelled = true;
		};
	}, [blocksVersion]);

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

	// Read through a ref rather than depended on directly: persist's own
	// success calls setSavedMessage, and depending on that state would give
	// persist a new identity after every save, which would retrigger the
	// autosave effect below on its own and never let the status settle on
	// "Saved to drafts".
	const savedMessageRef = useRef(savedMessage);
	useEffect(() => {
		savedMessageRef.current = savedMessage;
	}, [savedMessage]);

	// The account's signature goes under a new message, a reply and a forward,
	// and follows the From account for as long as nobody has changed it. A draft
	// that was saved is left as it is. An outro that already ends with the same
	// lines is the signature, so it is not put in twice.
	const signaturePut = useRef<string | null>(null);
	const signatureSeen = useRef(false);
	const absorbChange = useRef(false);
	const signature = accounts.find((item) => item.id === accountId)?.signature ?? null;
	useEffect(() => {
		if (seed.draft) return;
		const editor = editorRef.current;
		if (!editor || !accounts.some((item) => item.id === accountId)) return;
		const outro = editor.readBlock("outro");
		const next = signature && !(outro !== null && endsWithSignature(outro, signature)) ? signature : null;
		const found = swapSignature({ current: editor.readSignature(), put: signaturePut.current, next });
		if (found.action === "keep") return;
		// The signature a message opens with is not something the person did, so
		// opening one does not save a draft of it.
		if (!signatureSeen.current && !bodyTouchedRef.current && !savedMessageRef.current && !seed.original) {
			absorbChange.current = true;
		}
		signatureSeen.current = true;
		signaturePut.current = found.signature;
		ruleEditing.current = true;
		try {
			editor.setSignature(found.signature);
		} finally {
			ruleEditing.current = false;
		}
	}, [accounts, accountId, signature, insertedBlocks.outro, seed.draft, seed.original]);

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
		if (!ruleEditing.current) {
			bodyTouchedRef.current = true;
			setBodyTouched(true);
		}
		setBodyText(text);
		setBodyHtml(html);
	}

	// Files from this computer live on the saved draft, so they are read from it.
	const files = savedMessage?.files ?? [];

	// A message holding only the lines the rules added is still an empty message,
	// so opening the composer does not leave a draft behind.
	const typedText = [insertedBlocks.intro, insertedBlocks.outro, signature].reduce<string>(
		(rest, line) => (line ? rest.replace(squash(line), "") : rest),
		squash(bodyText),
	);
	const isEmpty =
		to.length === 0 && cc.length === 0 && bcc.length === 0 && !subject.trim() && !typedText.trim() && documentIds.length === 0 &&
		files.length === 0;

	const persist = useCallback(
		async (evenIfEmpty: boolean): Promise<MailOutboxMessage | null> => {
			if (isEmpty && !evenIfEmpty) return savedMessageRef.current;
			if (!accountId) return savedMessageRef.current;
			setSaveState("saving");
			try {
				const input = {
					accountId,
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
					replyWatchDays: remind.days,
					replyWatchUntil: remind.until,
				};
				const existing = savedMessageRef.current;
				const message = existing
					? await window.juno.mail.outbox.updateDraft(existing.id, input)
					: await window.juno.mail.outbox.createDraft(input);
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
			remind,
		],
	);

	// Anything typed or added, once there is at least one of it, is worth
	// keeping: this fires on the next pause in typing rather than waiting for a
	// deliberate "save draft" click that a mail client's own compose window
	// does not ask for either.
	//
	// What was last settled, opened or handed to a save, is remembered, and
	// nothing is saved while the message still reads the same. Mail stays built
	// while another mode is on show and this effect runs again on return: a
	// save of an unchanged draft then moved its time, which is what an agent's
	// request to send it is checked against, and the approval was refused.
	const contentKey = JSON.stringify([pickedAccount, to, cc, bcc, subject, bodyText, bodyHtml, documentIds, remind]);
	const settledKey = useRef<string | null>(null);
	useEffect(() => {
		if (settledKey.current === null) {
			settledKey.current = contentKey;
			return;
		}
		if (settledKey.current === contentKey) return;
		if (absorbChange.current) {
			absorbChange.current = false;
			settledKey.current = contentKey;
			return;
		}
		if (busy) return;
		if (isEmpty) {
			const timer = window.setTimeout(() => setSaveState("idle"), 0);
			return () => window.clearTimeout(timer);
		}
		const pendingTimer = window.setTimeout(() => setSaveState("pending"), 0);
		const saveTimer = window.setTimeout(() => {
			settledKey.current = contentKey;
			void persist(false);
		}, 900);
		return () => {
			window.clearTimeout(pendingTimer);
			window.clearTimeout(saveTimer);
		};
	}, [contentKey, isEmpty, busy, persist]);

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

	const originalFiles = useOriginalFiles({
		original: seed.draft ? null : (seed.original ?? null),
		documentIds,
		onDocumentIds: setDocumentIds,
		saved: savedMessage,
		ensureDraft,
		onSaved: setSavedMessage,
		onError: setError,
	});

	const drop = useFileDrop((dropped) => void attachments.attachDropped(dropped), { acceptOwn: true });

	async function handleSend(sendAfter: string | null) {
		if (busy) return;
		setBusy("send");
		setError(null);
		try {
			const message = await persist(true);
			if (!message) {
				setBusy(null);
				return;
			}
			const sent = await window.juno.mail.outbox.send(message.id, sendAfter);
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

	// Intros and outros are kept in settings. The message stays open behind
	// the window, and the menus read the blocks again when it closes.
	function manageBlocks(target: ManageTarget) {
		void window.juno.window.openSettings("mail", settingsTargetOf(target));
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
		files.length === originalFiles.fileIds.length &&
		files.every((file) => originalFiles.fileIds.includes(file.id));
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
							<FromPicker
								accounts={accounts}
								value={accountId}
								onChange={(next) => {
									setAccountId(next);
									setPickedAccount(next);
								}}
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
							<div className="flex items-start gap-2">
								<Button variant="danger" disabled={busy !== null} onClick={() => void handleDelete()}>
									Delete
								</Button>
								<RemindChoice value={remind} onChange={setRemind} disabled={busy !== null} />
								<SendButton
									scheduled={scheduled}
									sending={busy === "send"}
									// Sending while the original's files are still being copied would leave them out.
									disabled={busy !== null || !canSend || originalFiles.busy}
									onSend={(sendAfter) => void handleSend(sendAfter)}
								/>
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

					<div className="flex flex-col empty:hidden">
						{originalFiles.total > 0 ? (
							<OriginalFilesRow
								included={originalFiles.included}
								count={originalFiles.count}
								total={originalFiles.total}
								bytes={originalFiles.bytes}
								busy={originalFiles.busy}
								onChange={originalFiles.setIncluded}
							/>
						) : null}
						<AttachmentRows
							attachments={attachments}
							onDocumentIds={setDocumentIds}
							originalFileIds={originalFiles.fileIds}
							arriving={originalFiles.arriving}
						/>
					</div>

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
							writing={writing}
							toolbarStart={
								<>
									{(["intro", "outro"] as const).map((kind) => (
										<BlockMenu
											key={kind}
											kind={kind}
											blocks={(blocks ?? []).filter((block) => block.kind === kind)}
											activeId={activeBlocks[kind]}
											onPick={(blockId) => void pickBlock(kind, blockId)}
											onManage={manageBlocks}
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

/** Where Manage in an intro or outro menu opens settings. */
function settingsTargetOf(target: ManageTarget): SettingsTarget {
	if (target && "blockId" in target) return { kind: "block", blockId: target.blockId };
	if (target && "newKind" in target) return { kind: "new-block", blockKind: target.newKind };
	return { kind: "blocks" };
}

/**
 * Whether a fresh read says the same as the one held. The rules that put a
 * block in run again whenever the list changes, so a read that changed
 * nothing keeps the old list and leaves the message alone.
 */
function sameBlocks(a: ComposeBlock[], b: ComposeBlock[]): boolean {
	return a.length === b.length && a.every((block, index) => block.id === b[index]?.id && block.updatedAt === b[index]?.updatedAt);
}
