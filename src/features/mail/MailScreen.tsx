import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
	MailAccount,
	MailFolder,
	MailFileResult,
	MailOutboxCounts,
	MailOutboxMessage,
	MailReplyMode,
	MailReplySeed,
	MailSyncStatus,
	MailThreadIdsQuery,
	MailThreadSummary,
} from "@shared/types";
import { EMPTY_LINE } from "@shared/mail-lines";
import { BulkBar, type BulkAction } from "../../components/BulkBar";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { EmptyState } from "../../components/EmptyState";
import { Icon } from "../../components/Icon";
import { Tooltip } from "../../components/Tooltip";
import { Toast } from "../../components/Toast";
import { TitleBarSlot } from "../../app/TitleBarSlot";
import { usePublishBreadcrumb } from "../../app/breadcrumb-context";
import { SPECIAL_LABELS } from "./folder-tree";
import { messageOf } from "../../lib/errors";
import { matchesCombo } from "../../lib/shortcuts";
import { useListSelection } from "../../lib/use-list-selection";
import { useSwipe } from "../../lib/use-swipe";
import { useWindowWidth } from "../../lib/use-window-width";
import { useRecordsChanged } from "../../lib/new-record";
import { useRecentTouch } from "../../lib/use-recent-touch";
import { useLiveScreenAction, useScreenAction, type ScreenAction } from "../../lib/screen-actions";
import { blankMenuFor } from "../../lib/blank-menu";
import { ComposePage, type ComposeSeed } from "./ComposePage";
import { FolderNav, type FolderAction, type FolderNaming, type NavSelection } from "./FolderNav";
import { describeMailFileResult } from "./format";
import { onDraftOffered, takeOfferedDraft } from "../../lib/open-draft";
import { clearPending, onOpenRequest, peekPending, type OpenTarget } from "../../lib/open-entity";
import { KeepMailPage } from "./KeepMailPage";
import { LinkClientDialog } from "./LinkClientDialog";
import { NO_FILTERS, type MailFilters } from "./mail-filters";
import { PAGE, homeSelection, isHomeList, mailAccounts, mailHome, readMailAccounts, sameSelection, threadQuery } from "./mail-start";
import { MoveToPicker, type FileUnderTarget } from "./MoveToPicker";
import { OutboxDetail } from "./OutboxDetail";
import { mergeEntries } from "./thread-entries";
import { ThreadList, type ThreadAction } from "./ThreadList";
import { formatMoment } from "@shared/mail-times";
import { MomentDialog } from "./MomentDialog";
import type { SnoozeRequest } from "./snooze-handlers";
import { ThreadToolbar } from "./ThreadToolbar";
import { MailStatusBar } from "./MailStatusBar";
import { StyledMailPane } from "./StyledMailPane";
import { StyledMailEditor } from "../templates/StyledMailEditor";
import { ThreadView } from "./ThreadView";
import { useKeepMail } from "./use-keep-mail";
import { RowsSkeleton } from "../../components/RowsSkeleton";
import { keepSame } from "../../lib/keep-same";

type LinkTarget = { threadId: string; currentClientId: string | null; senderAddress: string | null };

type ToastAction = { label: string; run: () => void };
type Toast = { id: number; text: string; action: ToastAction | undefined };

/**
 * The one thing open in the reading pane. Drafts lists two kinds of row, a
 * message Juno has not sent and a thread in the server's Drafts folder, and
 * only one of them is ever open, so the two cannot be set together.
 */
type Opened =
	| {
			kind: "thread";
			id: string;
			/** The message the clicked row stood for, which is the one that opens. */
			messageId: string | null;
			/** Counts every click, so choosing a row again reopens its message even in the same thread. */
			opens: number;
	  }
	| { kind: "outbox"; id: string };

/** What the composer starts from when a new message to an address was asked for elsewhere. */
function composeSeedOf(request: Extract<OpenTarget, { kind: "compose" }> | null): ComposeSeed | null {
	if (!request) return null;
	return { to: request.to, clientId: request.clientId ?? null, projectId: request.projectId ?? null };
}

/** The widest horizon mail-accounts.ts accepts, which is ten years of mail. */
const EVERYTHING_DAYS = 3650;

/**
 * What a reply's body starts with: the composer's own empty line, which the
 * text is typed into, and one more that stays between it and the quote, so a
 * reply typed here has the same lines as one an agent writes.
 */
const REPLY_START = EMPTY_LINE + EMPTY_LINE;

/** A reply or forward seed as the composer starts from it. A forward also brings what it can carry of the original. */
function composeSeedOfReply(seed: MailReplySeed): ComposeSeed {
	return {
		accountId: seed.accountId,
		to: seed.to,
		cc: seed.cc,
		subject: seed.subject,
		bodyText: `\n\n${seed.quotedText}`,
		bodyHtml: `${REPLY_START}${seed.quotedHtml}`,
		replyToMessageId: seed.replyToMessageId,
		clientId: seed.clientId,
		projectId: seed.projectId,
		...(seed.documentIds.length > 0 ? { documentIds: seed.documentIds } : {}),
		...(seed.originalId && seed.originalFiles.length + seed.documentIds.length > 0
			? { original: { id: seed.originalId, files: seed.originalFiles, documentIds: seed.documentIds } }
			: {}),
	};
}

/** Where this window keeps whether the folders are shown. */
const FOLDERS_KEY = "juno.mail.folders";
const MAX_ROWS = 500;

/** How long the arrow keys have to rest before the conversation they landed on opens. */
const SHOW_AFTER_MS = 160;

/** Move to, from the keyboard. */
const MOVE_COMBO = "mod+shift+m";

/**
 * Whether marking these read would change anything. One unread conversation
 * is enough, and so is one the list has not loaded (select all reaches past
 * what is drawn), because it cannot be said to be read. Only when every one
 * is known and read is the offer to mark them unread.
 */
function anyUnread(ids: string[], threads: MailThreadSummary[] | null): boolean {
	return ids.some((id) => {
		const thread = threads?.find((t) => t.id === id);
		return !thread || thread.unreadCount > 0;
	});
}

/**
 * Three panes side by side: where (accounts and folders), what (threads, and
 * inside Drafts also whatever an account has not sent yet), and the thing
 * itself. A click on a conversation selects it and shows it in the third, so
 * the list is never left to read one. A window too narrow for all three drops
 * the folders first, and then shows the conversation in place of the list.
 *
 * Writing a message and making a folder take the screen over rather than
 * floating above it, because both have fields in them (decision 30).
 */
export function MailScreen() {
	// What Mail last read for its folders and for the folder it opens on is
	// there on the first frame, and the reads below replace it.
	const [start] = useState(() => {
		const known = mailAccounts.read();
		if (!known) return { accounts: undefined, home: undefined };
		const home = mailHome.read();
		// A folder of an account that has since gone is not where Mail opens.
		const fits = home && sameSelection(home.selection, homeSelection(known.list, known.byAccount));
		return { accounts: known, home: fits ? home : undefined };
	});
	const [accounts, setAccounts] = useState<MailAccount[] | null>(start.accounts?.list ?? null);
	const [folders, setFolders] = useState<Record<string, MailFolder[]>>(start.accounts?.byAccount ?? {});
	const [draftCounts, setDraftCounts] = useState<Record<string, number>>(start.accounts?.drafts ?? {});
	const [outboxByAccount, setOutboxByAccount] = useState<Record<string, number>>(start.accounts?.outgoing ?? {});
	const [selection, setSelection] = useState<NavSelection | null>(start.home?.selection ?? null);
	const [search, setSearch] = useState("");
	const [filters, setFilters] = useState<MailFilters>(NO_FILTERS);
	const [rowLimit, setRowLimit] = useState(PAGE);
	const [threads, setThreads] = useState<MailThreadSummary[] | null>(start.home?.threads ?? null);
	const [outboxRows, setOutboxRows] = useState<MailOutboxMessage[] | null>(null);
	const [listError, setListError] = useState<string | null>(null);
	const [outboxError, setOutboxError] = useState<string | null>(null);
	// A conversation opened from a link elsewhere (the Agent tab) arrives as a
	// request, and is read once as this screen mounts.
	const [opened, setOpened] = useState<Opened | null>(() => {
		const request = peekPending("thread");
		return request ? { kind: "thread", id: request.id, messageId: request.messageId, opens: 1 } : null;
	});
	// Kept apart from `opened`, which also drives the highlight in the list:
	// going back closes the reader but leaves the row you read marked, so it
	// stays clear which one that was.
	const [readerOpen, setReaderOpen] = useState(() => peekPending("thread") !== null);
	// Taken once it is read: left waiting, it opened again when the screen
	// was brought up afresh from the rail.
	useEffect(() => {
		clearPending();
		return clearPending;
	}, []);
	const [bulk, setBulk] = useState<{ kind: "send" | "delete"; ids: string[] } | null>(null);
	const [bulkBusy, setBulkBusy] = useState(false);
	// Raised to have an open message save and close, when somebody goes to a folder.
	const [composeClose, setComposeClose] = useState(0);
	const [sync, setSync] = useState<Record<string, MailSyncStatus>>({});
	// One message at a time at the foot of the screen, sometimes with the one
	// thing worth doing about it (undo, try again). Each new one is a new toast,
	// so its countdown starts over.
	const [toast, setToast] = useState<Toast | null>(null);
	const toastCount = useRef(0);
	const say = useCallback((text: string, action?: ToastAction) => {
		toastCount.current += 1;
		setToast({ id: toastCount.current, text, action });
	}, []);
	const setNotice = useCallback(
		(text: string | null) => {
			if (text === null) setToast(null);
			else say(text);
		},
		[say],
	);
	const [filedVersion, setFiledVersion] = useState(0);
	const keepMail = useKeepMail({
		onNotice: say,
		onFiled: () => {
			setAccountsVersion((v) => v + 1);
			setFiledVersion((v) => v + 1);
		},
	});
	const [online, setOnline] = useState(() => navigator.onLine);
	const [outboxCounts, setOutboxCounts] = useState<MailOutboxCounts | null>(null);
	// An address pressed anywhere else arrives as a request for a new message to it.
	const [compose, setCompose] = useState<ComposeSeed | null>(() => composeSeedOf(peekPending("compose")));
	// The page for intros and outros, and what to reopen when it is left.
	const [accountsVersion, setAccountsVersion] = useState(0);
	const [outboxVersion, setOutboxVersion] = useState(0);
	// A conversation dropped on a client or a project from the rail is filed from outside this screen.
	useRecordsChanged(() => setAccountsVersion((v) => v + 1));
	const [deleteConfirm, setDeleteConfirm] = useState<string[] | null>(null);
	const [deleteBusy, setDeleteBusy] = useState(false);
	// The account is null when the conversations span several: they can be filed, not moved.
	const [moveTarget, setMoveTarget] = useState<{ ids: string[]; accountId: string | null } | null>(null);
	const [moveBusy, setMoveBusy] = useState(false);
	const [linkTarget, setLinkTarget] = useState<LinkTarget | null>(null);
	// The folder whose name is being typed in the folder list, which has to be on show for it.
	const [folderNaming, setFolderNaming] = useState<FolderNaming | null>(null);
	const [folderDelete, setFolderDelete] = useState<MailFolder | null>(null);
	const [folderEmpty, setFolderEmpty] = useState<MailFolder | null>(null);
	const [folderBusy, setFolderBusy] = useState(false);
	// An unsent message waiting for a yes to its deletion, from the list or the detail.
	const [outboxDelete, setOutboxDelete] = useState<MailOutboxMessage | null>(null);
	const [outboxDeleteBusy, setOutboxDeleteBusy] = useState(false);
	// The conversation waiting for a date to be snoozed until.
	const [snoozePick, setSnoozePick] = useState<string | null>(null);
	// A right click on the list where there is no row: what the list as a whole can do.
	// The styled mail column on the right. Remembered for the session, so coming
	// back to Mail finds it the way it was left.
	// The folders show from 1280px and fold away below it, until the button
	// in the title bar or a swipe says otherwise. That choice is kept for
	// this window, so Mail opens the way it was left.
	const wide = useWindowWidth() === "wide";
	const [foldersChoice, setFoldersChoice] = useState<boolean | null>(() => {
		try {
			const kept = window.localStorage.getItem(FOLDERS_KEY);
			return kept === null ? null : kept === "1";
		} catch {
			return null;
		}
	});
	const foldersShown = foldersChoice ?? wide;
	function showFolders(shown: boolean) {
		setFoldersChoice(shown);
		try {
			window.localStorage.setItem(FOLDERS_KEY, shown ? "1" : "0");
		} catch {
			// Without storage the choice lasts until the window closes.
		}
	}
	// Fingers moving left over the folders push them away.
	const foldersColumn = useSwipe<HTMLDivElement>((direction) => {
		if (direction < 0) showFolders(false);
	});
	const [stylesOpen, setStylesOpen] = useState(() => {
		try {
			return sessionStorage.getItem("juno.mail.styles") === "1";
		} catch {
			return false;
		}
	});
	useEffect(() => {
		try {
			sessionStorage.setItem("juno.mail.styles", stylesOpen ? "1" : "0");
		} catch {
			// Without storage it only lasts until the screen changes.
		}
	}, [stylesOpen]);
	// The composer and the styled mail column both close on Escape. With both
	// open, one press closes the one on top: the last one opened, or the one
	// the keyboard went into after that.
	// What Mail's New menu asks for. While Mail is on show it acts where it is, so
	// the conversation being read stays open; brought up fresh, it acts once it
	// has mounted. Both need an account for a folder or a rule: the one in view,
	// or the first, read from the service when the list has not arrived yet.
	function runNew(action: ScreenAction): boolean {
		const withAccount = (then: (accountId: string) => void, none: () => void) => {
			const known = selection?.accountId ?? accounts?.[0]?.id;
			if (known) return then(known);
			void window.juno.mail.accounts
				.list()
				.then((list) => (list[0] ? then(list[0].id) : none()))
				.catch(none);
		};
		switch (action) {
			case "new":
				setCompose({ accountId: selection?.accountId ?? accounts?.[0]?.id });
				return true;
			case "styled-mail":
				setStylesOpen(true);
				return true;
			case "new-folder":
				withAccount(
					(accountId) => nameFolder({ mode: "create", accountId, parent: null }),
					() => void window.juno.window.openSettings("mail"),
				);
				return true;
			case "new-rule":
				withAccount(
					(accountId) => void window.juno.window.openSettings("mail", { kind: "new-rule", accountId }),
					() => void window.juno.window.openSettings("mail"),
				);
				return true;
			case "new-block":
				void window.juno.window.openSettings("mail", { kind: "new-block", blockKind: "intro" });
				return true;
			default:
				return false;
		}
	}
	useScreenAction("mail", (action) => void runNew(action));
	useLiveScreenAction("mail", runNew);
	const [front, setFront] = useState<"compose" | "styles">("compose");
	const [seenOpen, setSeenOpen] = useState({ compose: false, styles: stylesOpen });
	if (seenOpen.compose !== (compose !== null) || seenOpen.styles !== stylesOpen) {
		if (compose !== null && !seenOpen.compose) setFront("compose");
		else if (stylesOpen && !seenOpen.styles) setFront("styles");
		setSeenOpen({ compose: compose !== null, styles: stylesOpen });
	}
	const bothOpen = compose !== null && stylesOpen;
	const openCount = useRef(1);
	const composeOpen = useRef(false);
	useEffect(() => {
		composeOpen.current = compose !== null;
	}, [compose]);

	// A new message asked for while Mail is already open: the shell leaves the
	// screen as it is, so the conversation being read is still there afterwards.
	useEffect(
		() =>
			onOpenRequest(() => {
				const seed = composeSeedOf(peekPending("compose"));
				if (!seed) return;
				clearPending();
				if (composeOpen.current) {
					setNotice("Finish or close the message you are writing first.");
					return;
				}
				setCompose(seed);
			}),
		[setNotice],
	);

	// A draft an agent wrote opens in the editor, like one a person started. If
	// a message is already being written it is left alone, since the draft is
	// saved in Drafts either way and replacing the editor would take that over.
	useEffect(() => {
		function open() {
			const draft = takeOfferedDraft();
			if (!draft) return;
			setSelection({ accountId: draft.accountId, folderId: null, view: "drafts" });
			if (composeOpen.current) {
				setNotice("A draft from your assistant is waiting in Drafts.");
				setOutboxVersion((v) => v + 1);
				return;
			}
			setCompose({ draft });
		}
		open();
		return onDraftOffered(open);
	}, [setNotice]);

	useEffect(() => {
		let cancelled = false;
		readMailAccounts()
			.then(({ list, byAccount, drafts, outgoing }) => {
				if (cancelled) return;
				setAccounts((before) => keepSame(before, list));
				setFolders((before) => keepSame(before, byAccount));
				setDraftCounts((before) => keepSame(before, drafts));
				setOutboxByAccount((before) => keepSame(before, outgoing));
				setSelection((current) => {
					if (list.length === 0) return null;
					// All accounts, or an account that is still there, stays in view.
					// One that has gone gives way to where Mail opens.
					if (current && (current.accountId === null || list.some((a) => a.id === current.accountId))) return current;
					return homeSelection(list, byAccount);
				});
			})
			.catch((cause: unknown) => {
				if (!cancelled) setNotice(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, [accountsVersion, outboxVersion, setNotice]);

	useEffect(() => {
		let cancelled = false;
		window.juno.mail.sync
			.status()
			.then((list) => {
				if (cancelled) return;
				setSync(Object.fromEntries(list.map((s) => [s.accountId, s])));
			})
			.catch(() => undefined);
		const offSync = window.juno.mail.sync.onChange((status) => {
			setSync((current) => ({ ...current, [status.accountId]: status }));
			// A finished run means new rows: refresh the counts and the list.
			if (status.phase === "done" || status.phase === "failed") {
				setAccountsVersion((v) => v + 1);
			}
		});
		// The sender reports as it works, so the outbox moves without a reload.
		const offOutbox = window.juno.mail.outbox.onChange(() => setOutboxVersion((v) => v + 1));
		// A conversation woke, or a wait for a reply ended.
		const offFollowups = window.juno.mail.onFollowupsChange(() => setAccountsVersion((v) => v + 1));
		return () => {
			cancelled = true;
			offSync();
			offOutbox();
			offFollowups();
		};
	}, []);

	// What is still waiting to go out, for the status line. Refreshed whenever
	// the sender reports or the lists reload.
	useEffect(() => {
		let cancelled = false;
		window.juno.mail.outbox
			.counts()
			.then((counts) => {
				if (!cancelled) setOutboxCounts(counts);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [outboxVersion, accountsVersion]);

	// Recovering on its own is most of what makes a mail client feel solid. When
	// the connection comes back, every account syncs and the outbox is looked at
	// again. When the window comes back to the front after a while away, the
	// accounts sync too, at most once every two minutes.
	const lastAutoSync = useRef(0);
	useEffect(() => {
		const goOnline = () => {
			setOnline(true);
			lastAutoSync.current = Date.now();
			void window.juno.mail.sync.run().catch(() => undefined);
			setOutboxVersion((v) => v + 1);
		};
		const goOffline = () => setOnline(false);
		const onFocus = () => {
			if (!navigator.onLine || Date.now() - lastAutoSync.current < 120_000) return;
			lastAutoSync.current = Date.now();
			void window.juno.mail.sync.run().catch(() => undefined);
		};
		window.addEventListener("online", goOnline);
		window.addEventListener("offline", goOffline);
		window.addEventListener("focus", onFocus);
		return () => {
			window.removeEventListener("online", goOnline);
			window.removeEventListener("offline", goOffline);
			window.removeEventListener("focus", onFocus);
		};
	}, []);

	// Drafts lists the server's own drafts and, beside them, the drafts Juno
	// keeps. Outbox lists what is on its way out: waiting for approval, queued,
	// being sent, or failed. It is Juno's and not a folder on the server, so it
	// has no threads. A sent message drops out of it and shows up in Sent.
	const showingDrafts = selection?.view === "drafts";
	const showingOutbox = selection?.view === "outbox";
	const showingUnsent = showingDrafts || showingOutbox;
	// The page title is the folder in view, and nothing while a message is being
	// written, as the design draws it. A page of its own publishes its own trail.
	const titleFolder = selection?.folderId
		? (folders[selection.accountId ?? ""]?.find((folder) => folder.id === selection.folderId) ?? null)
		: null;
	const folderTitle = showingDrafts
		? SPECIAL_LABELS.drafts
		: showingOutbox
			? "Outbox"
			: selection?.view === "snoozed"
			? "Snoozed"
			: titleFolder
			? titleFolder.specialUse
				? SPECIAL_LABELS[titleFolder.specialUse]
				: titleFolder.name
			: "Mail";
	// A styled mail takes the whole sheet, with the way back in the title bar
	// asking it to close the way Escape does, saving first.
	const styledDraftId = compose?.draft?.styled ? compose.draft.id : null;
	usePublishBreadcrumb(
		styledDraftId
			? [{ label: "Styled mail", onSelect: () => setComposeClose((n) => n + 1) }, { label: "" }]
			: [{ label: compose ? "" : folderTitle }],
	);
	const inTrash = selection?.view === "trash";
	// The list there is the folder as it is, so neither a search nor a filter
	// reaches it: a search would leave the folder for the whole account.
	const term = showingUnsent ? "" : search.trim();
	const selectedThreadId = opened?.kind === "thread" ? opened.id : null;
	useRecentTouch("thread", selectedThreadId);
	const selectedOutboxId = opened?.kind === "outbox" ? opened.id : null;

	function openThread(id: string | null) {
		// The row's own message is taken now, at the click. The same conversation
		// is listed under Inbox for what came in and under Sent for the answer, and
		// each row has to open the message it stands for, not whichever of them was
		// open last.
		const messageId = id ? (threads?.find((t) => t.id === id)?.messageId ?? null) : null;
		openCount.current += 1;
		setOpened(id ? { kind: "thread", id, messageId, opens: openCount.current } : null);
		setReaderOpen(id !== null);
	}

	// What the list is asking for, without paging. The rows on screen are a page
	// of this and select all is all of it, so both are built from the same query.
	const matchQuery = useMemo((): MailThreadIdsQuery | null => threadQuery(selection, term, filters), [selection, term, filters]);
	// The list Mail opens on is kept as it is read, for the next time Mail is
	// built: the folder, and its first page with nothing typed or narrowed.
	const home = useMemo(() => (accounts ? homeSelection(accounts, folders) : null), [accounts, folders]);
	const keptAs = useRef<NavSelection | null>(null);
	useEffect(() => {
		keptAs.current = isHomeList(selection, home, term, filters, rowLimit) ? selection : null;
	});

	const fetchThreads = useCallback(() => {
		if (!matchQuery) return Promise.resolve<MailThreadSummary[]>([]);
		return window.juno.mail.threads.list({ ...matchQuery, limit: rowLimit });
	}, [matchQuery, rowLimit]);

	// Every id the list matched when select all last asked. It belongs to that
	// query and that sync, so once either changes it is ignored, not compared.
	const [matched, setMatched] = useState<{ query: MailThreadIdsQuery; version: number; ids: string[] } | null>(null);
	const matchingIds = matched && matched.query === matchQuery && matched.version === accountsVersion ? matched.ids : null;

	const threadIds = useMemo(() => (threads ?? []).map((thread) => thread.id), [threads]);
	// Drafts and Outbox list Juno's own unsent messages among the conversations,
	// in one order, so one selection walks both kinds of row.
	const unsentIds = useMemo(
		() => new Set(showingUnsent ? (outboxRows ?? []).map((message) => message.id) : []),
		[showingUnsent, outboxRows],
	);
	const listIds = useMemo(
		() => (showingUnsent ? mergeEntries(threads ?? [], outboxRows ?? []).map((entry) => entry.id) : threadIds),
		[showingUnsent, threads, outboxRows, threadIds],
	);
	const threadList = useListSelection({
		ordered: listIds,
		// Select all takes every conversation the folder matches, drawn or not.
		keep: true,
		allIds: () => (showingUnsent ? Promise.resolve(listIds) : everyThreadId()),
		// A press of an arrow may be one of many, so the conversation opens once the keys rest.
		showAfterKeys: SHOW_AFTER_MS,
		onShow: (id) => {
			if (id === null) {
				setReaderOpen(false);
				setOpened(null);
			} else if (unsentIds.has(id)) {
				setOpened({ kind: "outbox", id });
			} else if (id !== selectedThreadId || !readerOpen) {
				// The second click of a double click lands on what is already showing.
				openThread(id);
			}
		},
		// A click or Enter opens a draft in the editor; a conversation is already showing.
		// A message waiting in Outbox only shows: editing it takes it out of the queue,
		// which is the Edit button's job in the pane, never a side effect of a click.
		onOpen: (id) => {
			const row = unsentIds.has(id) ? outboxRows?.find((message) => message.id === id) : undefined;
			if (row?.state === "draft") void editOutbox(row);
		},
		onDelete: deleteSelected,
		onKey: (event, all) => {
			// The keys below file mail on the server, which an unsent message is not on.
			const ids = all.filter((id) => !unsentIds.has(id));
			if (matchesCombo(event, MOVE_COMBO)) {
				if (ids.length > 0) void requestMove(ids);
				return ids.length > 0;
			}
			if (event.ctrlKey || event.metaKey || event.altKey) return false;
			if (event.key === "j") return "next";
			if (event.key === "k") return "previous";
			const first = threadById(ids[0] ?? "");
			if (!first) return false;
			// The keys a mail client is expected to have, on what is selected.
			const keys: Record<string, ThreadAction> = {
				e: "archive",
				a: "archive",
				s: first.isFlagged ? "unflag" : "flag",
				u: anyUnread(ids, threads) ? "markRead" : "markUnread",
				m: "move",
				Backspace: inTrash ? "deleteForever" : "trash",
			};
			const action = keys[event.key];
			if (!action) return false;
			handleThreadAction(action, ids);
			return true;
		},
	});
	const selectedThreadIds = useMemo(
		() => threadList.selectedIds.filter((id) => !unsentIds.has(id)),
		[threadList.selectedIds, unsentIds],
	);

	useEffect(() => {
		let cancelled = false;
		const id = setTimeout(
			() => {
				fetchThreads()
					.then((rows) => {
						if (cancelled) return;
						setThreads((before) => keepSame(before, rows));
						setListError(null);
						if (keptAs.current) mailHome.keep({ selection: keptAs.current, threads: rows });
					})
					.catch((cause: unknown) => {
						if (!cancelled) setListError(messageOf(cause));
					});
			},
			term ? 200 : 0,
		);
		return () => {
			cancelled = true;
			clearTimeout(id);
		};
	}, [fetchThreads, term, accountsVersion]);

	useEffect(() => {
		if (!showingUnsent || !selection) return;
		let cancelled = false;
		window.juno.mail.outbox
			.list({
				...(selection.accountId ? { accountId: selection.accountId } : {}),
				// A sent message already has its place in Sent once it syncs, so it
				// drops out of Outbox rather than doubling up.
				states: showingDrafts ? ["draft"] : ["pending", "queued", "sending", "failed"],
				limit: 200,
			})
			.then((rows) => {
				if (cancelled) return;
				setOutboxRows(rows);
				setOutboxError(null);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setOutboxError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, [showingUnsent, showingDrafts, selection, outboxVersion]);

	// Only what is still listed counts as held. A message that has gone from
	// the list (sent, deleted, moved to Outbox) drops out of the count and of
	// what Send and Delete act on.
	const heldOutboxIds = useMemo(
		() => threadList.selectedIds.filter((id) => unsentIds.has(id)),
		[threadList.selectedIds, unsentIds],
	);

	/**
	 * Widens the horizon and pulls again.
	 *
	 * The horizon is what bounds a first sync, and at its default of ninety days
	 * an account whose mail is older than that looks almost empty with nothing
	 * on screen saying why. Raising it makes the next run list the folder from
	 * the new date, because the folder records the horizon it was walked with.
	 */
	async function pullEverything(ids: string[]) {
		try {
			for (const id of ids) {
				await window.juno.mail.accounts.update(id, { horizonDays: EVERYTHING_DAYS });
			}
			setAccountsVersion((v) => v + 1);
			setNotice("Pulling everything. A large mailbox takes several runs.");
			await Promise.all(ids.map((id) => window.juno.mail.sync.run(id)));
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	/** Starts naming a folder in the folder list, bringing the list out if it is folded away. */
	function nameFolder(target: FolderNaming) {
		showFolders(true);
		setFolderNaming(target);
	}

	/** Makes or renames the folder being named. The server can refuse, and then the field stays open. */
	async function saveFolderName(name: string) {
		const target = folderNaming;
		if (!target) return;
		try {
			const folder =
				target.mode === "create"
					? await window.juno.mail.folders.create({ accountId: target.accountId, name, parentId: target.parent?.id ?? null })
					: await window.juno.mail.folders.rename(target.folder.id, name);
			setFolderNaming(null);
			setAccountsVersion((v) => v + 1);
			setNotice(`${folder.name} ${target.mode === "create" ? "created" : "renamed"}.`);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
			throw cause;
		}
	}

	async function syncNow(accountId?: string) {
		try {
			await window.juno.mail.sync.run(accountId);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	async function enableFolderSync(folder: MailFolder) {
		try {
			await window.juno.mail.folders.setSyncEnabled(folder.id, true);
			setAccountsVersion((v) => v + 1);
			await syncNow(folder.accountId);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	/** A message Juno sent that has not synced back yet is answered from its outbox row. */
	async function replyOutgoing(outboxId: string, mode: MailReplyMode) {
		try {
			const seed = await window.juno.mail.outbox.replySeedOutgoing(outboxId, mode);
			setCompose(composeSeedOfReply(seed));
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	async function editOutgoing(outboxId: string) {
		try {
			const draft = await window.juno.mail.outbox.get(outboxId);
			if (draft) setCompose({ draft });
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	async function reply(messageId: string, mode: MailReplyMode) {
		try {
			const seed = await window.juno.mail.outbox.replySeed(messageId, mode);
			setCompose(composeSeedOfReply(seed));
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	/**
	 * Every conversation the list matches, for select all. Ids only, from the
	 * service, so a mailbox of thousands is selected without being drawn or
	 * paged in.
	 */
	async function everyThreadId(): Promise<readonly string[]> {
		if (!matchQuery) return threadIds;
		try {
			const ids = await window.juno.mail.threads.listIds(matchQuery);
			setMatched({ query: matchQuery, version: accountsVersion, ids });
			return ids;
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
			return threadIds;
		}
	}

	/**
	 * Delete, on whatever is selected. Conversations go to the trash, which is
	 * undone from there. An unsent message cannot be brought back, so those ask
	 * first.
	 */
	function deleteSelected(ids: string[]) {
		const own = ids.filter((id) => unsentIds.has(id));
		const filed = ids.filter((id) => !unsentIds.has(id));
		if (filed.length > 0) handleThreadAction(inTrash ? "deleteForever" : "trash", filed);
		if (own.length === 1) {
			const row = outboxRows?.find((message) => message.id === own[0]);
			if (row && row.state !== "sending" && row.state !== "sent") setOutboxDelete(row);
		} else if (own.length > 1) {
			setBulk({ kind: "delete", ids: own });
		}
	}

	/** A row action from the list or its menu, on what it was asked for. */
	function listAction(action: ThreadAction, ids: string[]) {
		if (action === "trash" || action === "deleteForever") return deleteSelected(ids);
		const filed = ids.filter((id) => !unsentIds.has(id));
		if (filed.length > 0) handleThreadAction(action, filed);
	}

	/** Sends or deletes the held messages, once the dialog has been answered. */
	async function runBulk() {
		if (!bulk) return;
		setBulkBusy(true);
		try {
			const result =
				bulk.kind === "send"
					? await window.juno.mail.outbox.sendMany(bulk.ids)
					: await window.juno.mail.outbox.removeMany(bulk.ids);
			const verb = bulk.kind === "send" ? "queued" : "deleted";
			const done = `${result.done.length} ${result.done.length === 1 ? "message" : "messages"} ${verb}.`;
			const first = result.refused[0];
			setNotice(
				first
					? `${done} ${result.refused.length} could not be: "${first.subject}". ${first.reason}`
					: done,
			);
			threadList.drop(result.done.map((message) => message.id));
			setOpened((current) =>
				current?.kind === "outbox" && result.done.some((m) => m.id === current.id) ? null : current,
			);
			setOutboxVersion((v) => v + 1);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		} finally {
			setBulkBusy(false);
			setBulk(null);
		}
	}

	function threadById(id: string): MailThreadSummary | null {
		return threads?.find((t) => t.id === id) ?? null;
	}

	// After a filing action, the affected threads are gone from this list:
	// drop them from the selection and the open reader, and refresh the counts
	// and the list itself.
	//
	// When the one being read is filed on its own, the row after it takes its
	// place in the list and in the pane, so filing leads straight to the next.
	function afterFile(ids: string[]) {
		const rows = threads ?? [];
		const wasOpen = selectedThreadId !== null && ids.includes(selectedThreadId);
		const at = ids.length === 1 ? rows.findIndex((thread) => thread.id === ids[0]) : -1;
		const next = wasOpen && at >= 0 ? (rows[at + 1] ?? rows[at - 1] ?? null) : null;
		threadList.drop(ids);
		if (next) {
			threadList.select(next.id);
			openThread(next.id);
		} else if (wasOpen) {
			setReaderOpen(false);
			setOpened(null);
		}
		setAccountsVersion((v) => v + 1);
	}

	/** Snoozes a conversation, or wakes it. A row that leaves the list takes the reader to the next. */
	async function snoozeThread(threadId: string, request: SnoozeRequest) {
		if (request === "pick") return setSnoozePick(threadId);
		try {
			if (request === "wake") {
				await window.juno.mail.threads.wake(threadId);
				if (selection?.view === "snoozed") afterFile([threadId]);
				else setAccountsVersion((v) => v + 1);
				say("Back in the inbox.");
				return;
			}
			const snoozed = await window.juno.mail.threads.snooze(threadId, request.toISOString());
			if (selection?.view === "inbox") afterFile([threadId]);
			else setAccountsVersion((v) => v + 1);
			say(`Snoozed until ${formatMoment(snoozed.snoozedUntil)}.`);
		} catch (cause: unknown) {
			say(messageOf(cause));
		}
	}

	/**
	 * Puts filed mail back where it came from, from what the move reported.
	 * Each folder it left is one move, so a selection gathered from two folders
	 * goes back to both.
	 */
	async function undoFile(result: MailFileResult) {
		try {
			let restored = 0;
			for (const group of result.undo) {
				const back = await window.juno.mail.file.moveMessagesToFolder(group.messageIds, group.folderId);
				restored += back.moved;
			}
			setAccountsVersion((v) => v + 1);
			say(restored === 1 ? "Put back." : `${restored} messages put back.`);
		} catch (cause: unknown) {
			say(messageOf(cause));
		}
	}

	/** A filing result in words, with Undo when there is something to put back. */
	function reportFiled(text: string, result: MailFileResult) {
		say(text, result.undo.length > 0 ? { label: "Undo", run: () => void undoFile(result) } : undefined);
	}

	async function fileThreads(action: "archive" | "junk" | "trash", ids: string[]) {
		if (ids.length === 0) return;
		const verbs = { archive: "archived", junk: "moved to junk", trash: "moved to trash" };
		try {
			const result = await window.juno.mail.file[action](ids);
			afterFile(ids);
			reportFiled(describeMailFileResult(verbs[action], ids.length, result), result);
		} catch (cause: unknown) {
			say(messageOf(cause), { label: "Try again", run: () => void fileThreads(action, ids) });
		}
	}

	/**
	 * Read and unread show at once, the way a mail client does, and are put
	 * back if the server says no. Waiting on a round trip to un-bold a row is
	 * what makes a list feel stuck.
	 */
	async function setThreadsReadState(ids: string[], seen: boolean) {
		if (ids.length === 0) return;
		const before = threads;
		setThreads(
			(current) =>
				current?.map((thread) =>
					ids.includes(thread.id) ? { ...thread, unreadCount: seen ? 0 : Math.max(1, thread.unreadCount) } : thread,
				) ?? current,
		);
		try {
			await window.juno.mail.file.setThreadsSeen(ids, seen);
			setAccountsVersion((v) => v + 1);
		} catch (cause: unknown) {
			setThreads(before);
			say(messageOf(cause), { label: "Try again", run: () => void setThreadsReadState(ids, seen) });
		}
	}

	/** The same for flags: shown at once, put back on a refusal. */
	async function setThreadsFlagged(ids: string[], flagged: boolean) {
		if (ids.length === 0) return;
		const before = threads;
		setThreads(
			(current) => current?.map((thread) => (ids.includes(thread.id) ? { ...thread, isFlagged: flagged } : thread)) ?? current,
		);
		try {
			// Flags live on messages, and a thread's flag is every message in it.
			const messageIds: string[] = [];
			for (const id of ids) {
				const thread = await window.juno.mail.threads.get(id);
				for (const message of thread?.messages ?? []) messageIds.push(message.id);
			}
			await window.juno.mail.file.setFlagged(messageIds, flagged);
			setAccountsVersion((v) => v + 1);
		} catch (cause: unknown) {
			setThreads(before);
			say(messageOf(cause), { label: "Try again", run: () => void setThreadsFlagged(ids, flagged) });
		}
	}

	/**
	 * The accounts a selection spans. A selected row may never have been
	 * rendered, so an id the list does not hold is placed by asking which
	 * account's matches it is among.
	 */
	async function accountsOf(ids: string[]): Promise<Set<string>> {
		const out = new Set<string>();
		const unknown: string[] = [];
		for (const id of ids) {
			const known = threadById(id)?.accountId;
			if (known) out.add(known);
			else unknown.push(id);
		}
		if (unknown.length === 0 || !matchQuery) return out;
		if (matchQuery.accountId) {
			out.add(matchQuery.accountId);
			return out;
		}
		const wanted = new Set(unknown);
		for (const account of accounts ?? []) {
			const inAccount = await window.juno.mail.threads.listIds({ ...matchQuery, accountId: account.id });
			if (inAccount.some((id) => wanted.has(id))) out.add(account.id);
		}
		return out;
	}

	async function requestMove(ids: string[]) {
		if (ids.length === 0) return;
		try {
			const accountIds = await accountsOf(ids);
			setMoveTarget({ ids, accountId: accountIds.size === 1 ? ([...accountIds][0] ?? null) : null });
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	async function moveThreadsTo(ids: string[], folderId: string) {
		const result = await window.juno.mail.file.moveToFolder(ids, folderId);
		afterFile(ids);
		reportFiled(describeMailFileResult(`moved to ${result.folderName}`, ids.length, result), result);
	}

	async function confirmMove(folderId: string) {
		if (!moveTarget) return;
		setMoveBusy(true);
		try {
			await moveThreadsTo(moveTarget.ids, folderId);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		} finally {
			setMoveBusy(false);
			setMoveTarget(null);
		}
	}

	/** Links the conversations to a client or a project, which is what filing one under a record is. */
	async function fileUnder(target: FileUnderTarget) {
		if (!moveTarget) return;
		const { ids } = moveTarget;
		setMoveBusy(true);
		try {
			for (const id of ids) {
				if (target.kind === "client") await window.juno.mail.threads.linkClient(id, target.id);
				else await window.juno.mail.threads.linkProject(id, target.id);
			}
			setAccountsVersion((v) => v + 1);
			say(ids.length === 1 ? `Filed under ${target.name}.` : `${ids.length} conversations filed under ${target.name}.`);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		} finally {
			setMoveBusy(false);
			setMoveTarget(null);
		}
	}

	async function confirmDelete() {
		if (!deleteConfirm) return;
		setDeleteBusy(true);
		try {
			const count = await window.juno.mail.file.deleteForever(deleteConfirm);
			afterFile(deleteConfirm);
			setNotice(`${count} ${count === 1 ? "thread" : "threads"} deleted.`);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		} finally {
			setDeleteBusy(false);
			setDeleteConfirm(null);
		}
	}

	function handleThreadAction(action: ThreadAction, ids: string[]) {
		if (ids.length === 0) return;
		switch (action) {
			case "open":
				if (ids[0]) {
					threadList.select(ids[0]);
					openThread(ids[0]);
				}
				break;
			case "markRead":
				void setThreadsReadState(ids, true);
				break;
			case "markUnread":
				void setThreadsReadState(ids, false);
				break;
			case "flag":
				void setThreadsFlagged(ids, true);
				break;
			case "unflag":
				void setThreadsFlagged(ids, false);
				break;
			case "archive":
				void fileThreads("archive", ids);
				break;
			case "junk":
				void fileThreads("junk", ids);
				break;
			case "trash":
				void fileThreads("trash", ids);
				break;
			case "move":
				void requestMove(ids);
				break;
			case "link": {
				const thread = threadById(ids[0] ?? "");
				if (thread) {
					setLinkTarget({
						threadId: thread.id,
						currentClientId: thread.clientId,
						senderAddress: thread.participants[0]?.address ?? null,
					});
				}
				break;
			}
			case "reply":
			case "forward": {
				const thread = threadById(ids[0] ?? "");
				if (thread) void reply(thread.messageId, action);
				break;
			}
			case "keep": {
				const thread = threadById(ids[0] ?? "");
				if (thread) keepMail.keep(thread.id, thread.messageId);
				break;
			}
			case "deleteForever":
				setDeleteConfirm(ids);
				break;
		}
	}

	function handleFolderAction(action: FolderAction, folder: MailFolder) {
		switch (action) {
			case "new":
				nameFolder({ mode: "create", accountId: folder.accountId, parent: null });
				break;
			case "newInside":
				nameFolder({ mode: "create", accountId: folder.accountId, parent: folder });
				break;
			case "rename":
				nameFolder({ mode: "rename", folder });
				break;
			case "toggleSync":
				void (async () => {
					try {
						await window.juno.mail.folders.setSyncEnabled(folder.id, !folder.syncEnabled);
						setAccountsVersion((v) => v + 1);
						if (!folder.syncEnabled) await syncNow(folder.accountId);
					} catch (cause: unknown) {
						setNotice(messageOf(cause));
					}
				})();
				break;
			case "markAllRead":
				void (async () => {
					try {
						const count = await window.juno.mail.file.setFolderSeen(folder.id, true);
						setAccountsVersion((v) => v + 1);
						setNotice(`Marked ${count} ${count === 1 ? "message" : "messages"} as read.`);
					} catch (cause: unknown) {
						setNotice(messageOf(cause));
					}
				})();
				break;
			case "empty":
				setFolderEmpty(folder);
				break;
			case "remove":
				setFolderDelete(folder);
				break;
		}
	}

	/** Sends a failed message again. */
	async function retryOutbox(id: string) {
		try {
			await window.juno.mail.outbox.retry(id);
			setOutboxVersion((v) => v + 1);
			say("Sending again.");
		} catch (cause: unknown) {
			say(messageOf(cause));
		}
	}

	/** Opens a message in the editor. One that is waiting or failed goes back to a draft first. */
	async function editOutbox(message: MailOutboxMessage) {
		try {
			const draft = message.state === "draft" ? message : await window.juno.mail.outbox.returnToDraft(message.id);
			setOutboxVersion((v) => v + 1);
			setCompose({ draft });
		} catch (cause: unknown) {
			say(messageOf(cause));
		}
	}

	async function confirmOutboxDelete() {
		if (!outboxDelete) return;
		setOutboxDeleteBusy(true);
		try {
			await window.juno.mail.outbox.remove(outboxDelete.id);
			// Deleting from the list's menu leaves a conversation open beside it alone.
			const removed = outboxDelete.id;
			threadList.drop([removed]);
			setOpened((current) => (current?.kind === "outbox" && current.id === removed ? null : current));
			setOutboxVersion((v) => v + 1);
			say("Message deleted.");
		} catch (cause: unknown) {
			say(messageOf(cause));
		} finally {
			setOutboxDeleteBusy(false);
			setOutboxDelete(null);
		}
	}

	async function confirmFolderEmpty() {
		if (!folderEmpty) return;
		setFolderBusy(true);
		try {
			const count = await window.juno.mail.file.emptyFolder(folderEmpty.id);
			openThread(null);
			threadList.clear();
			setAccountsVersion((v) => v + 1);
			setNotice(`${count} ${count === 1 ? "message" : "messages"} deleted from ${folderEmpty.name}.`);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		} finally {
			setFolderBusy(false);
			setFolderEmpty(null);
		}
	}

	async function confirmFolderDelete() {
		if (!folderDelete) return;
		setFolderBusy(true);
		try {
			await window.juno.mail.folders.remove(folderDelete.id);
			if (selection?.folderId === folderDelete.id) {
				setSelection({ accountId: folderDelete.accountId, folderId: null, view: "inbox" });
			}
			setAccountsVersion((v) => v + 1);
			setNotice(`${folderDelete.name} deleted.`);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		} finally {
			setFolderBusy(false);
			setFolderDelete(null);
		}
	}

	if (accounts === null) {
		return (
			<div className="p-8">
				<RowsSkeleton rows={10} avatar label="Loading your mail" />
			</div>
		);
	}

	if (accounts.length === 0) {
		return (
			<div className="p-8">
				<EmptyState
					icon="mail"
					title="No mail accounts yet"
					description="Add an account and Juno keeps its mail on this machine, ready to read and link to clients."
					action={{
						label: "Add a mail account",
						icon: "add",
						onClick: () => void window.juno.window.openSettings("mail", { kind: "add-account" }),
					}}
				/>
			</div>
		);
	}

	// What closing, deleting or sending a message being written leaves behind,
	// the same for a plain mail and a styled one.
	const composeDeleted = () => {
		setCompose(null);
		setNotice("Draft deleted.");
		setOutboxVersion((v) => v + 1);
		setOpened(null);
	};
	const composeDone = (message: MailOutboxMessage, queued: boolean, closedRequest?: string | null) => {
		setCompose(null);
		setNotice(
			closedRequest
				? `Sent. The request "${closedRequest}" is closed.`
				: queued && message.sendAfter
					? `Scheduled for ${formatMoment(message.sendAfter)}.`
					: queued
						? "Message queued."
						: "Draft saved.",
		);
		setOutboxVersion((v) => v + 1);
		// A saved draft is under Drafts, and a message on its way out
		// under Outbox, where it can be followed until it has gone.
		const draftsFolderId = folders[message.accountId]?.find((f) => f.specialUse === "drafts")?.id ?? null;
		setSelection(
			message.state === "draft"
				? { accountId: message.accountId, folderId: draftsFolderId, view: "drafts" }
				: { accountId: message.accountId, folderId: null, view: "outbox" },
		);
		setOpened({ kind: "outbox", id: message.id });
		threadList.select(message.id);
	};

	// A styled mail is written on a canvas with a panel on each side, so it
	// takes the screen rather than the pane beside the folders (decision 85).
	if (styledDraftId) {
		return (
			<StyledMailEditor
				key={styledDraftId}
				draftId={styledDraftId}
				closeRequest={composeClose}
				onClose={() => {
					setCompose(null);
					// It was saved to Drafts as it was written, so the list has to read again.
					setOutboxVersion((v) => v + 1);
				}}
				onDeleted={composeDeleted}
				onDone={composeDone}
			/>
		);
	}

	const selectedOutbox = outboxRows?.find((m) => m.id === selectedOutboxId) ?? null;
	const activeFolders = selection?.accountId ? (folders[selection.accountId] ?? []) : [];
	const selectedFolder = selection?.folderId
		? (activeFolders.find((f) => f.id === selection.folderId) ?? null)
		: null;
	const moveAccountId = moveTarget?.accountId ?? null;

	const listMenu = blankMenuFor(
		"mail",
		{
			"new-message": () => setCompose({ accountId: selection?.accountId ?? accounts?.[0]?.id }),
			sync: () => void syncNow(selection?.accountId ?? undefined),
			"select-all": () => threadList.selectAll(),
			"mark-all-read": () => {
				if (selectedFolder) handleFolderAction("markAllRead", selectedFolder);
			},
			"toggle-styled-mail": () => setStylesOpen((open) => !open),
		},
		selectedFolder && selectedFolder.unreadCount > 0 ? "unread" : undefined,
	);
	const pending = Object.values(sync).reduce((total, status) => total + status.pending, 0);

	// Something is showing in the pane, which in a narrow window takes the list's place.
	const paneOpen = (selectedThreadId !== null && readerOpen) || (showingUnsent && selectedOutbox !== null);
	const severalThreads = threadList.count >= 2;
	const allUnsent = heldOutboxIds.length === threadList.count;
	// How many the folder holds, once select all has asked or when every one of them is drawn.
	const threadTotal = matchingIds?.length ?? (threads !== null && threads.length < rowLimit ? threads.length : null);
	const threadActions: BulkAction[] = [
		{ id: "archive", icon: "archive", label: "Archive", keys: "E", onSelect: () => handleThreadAction("archive", selectedThreadIds) },
		{ id: "move", icon: "move-right", label: "Move", description: "Move to a folder, a client or a project", keys: "Ctrl Shift M", onSelect: () => handleThreadAction("move", selectedThreadIds) },
		anyUnread(selectedThreadIds, threads)
			? { id: "markRead", icon: "read", label: "Mark read", keys: "U", onSelect: () => handleThreadAction("markRead", selectedThreadIds) }
			: { id: "markUnread", icon: "unread", label: "Mark unread", keys: "U", onSelect: () => handleThreadAction("markUnread", selectedThreadIds) },
		{ id: "flag", icon: "flag", label: "Flag", keys: "S", onSelect: () => handleThreadAction("flag", selectedThreadIds) },
		inTrash
			? { id: "deleteForever", icon: "remove", label: "Delete forever", danger: true, onSelect: () => handleThreadAction("deleteForever", selectedThreadIds) }
			: { id: "trash", icon: "remove", label: "Trash", description: "Move to trash", keys: "Delete", danger: true, onSelect: () => handleThreadAction("trash", selectedThreadIds) },
	];
	const unsentActions: BulkAction[] = [
		...(showingDrafts
			? [{ id: "send", icon: "sent" as const, label: "Send", onSelect: () => setBulk({ kind: "send", ids: heldOutboxIds }) }]
			: []),
		{ id: "delete", icon: "remove", label: "Delete", danger: true, onSelect: () => setBulk({ kind: "delete", ids: heldOutboxIds }) },
	];
	// Unsent messages and conversations selected together have one thing in common.
	const mixedActions: BulkAction[] = [
		{ id: "delete", icon: "remove", label: "Delete", keys: "Delete", danger: true, onSelect: () => deleteSelected(threadList.selectedIds) },
	];

	return (
		<div className="flex h-full min-h-0">
			{/*
				Shows and hides the folders, before the modes at every width.
				Styled mail and a new message are in the New menu.
			*/}
			<TitleBarSlot side="lead">
				<Tooltip label={foldersShown ? "Hide the folders" : "Show the folders"} side="bottom" className="flex">
					<button
						type="button"
						onClick={() => showFolders(!foldersShown)}
						aria-pressed={foldersShown}
						aria-label={foldersShown ? "Hide the folders" : "Show the folders"}
						data-folders-toggle
						className={[
							"animate-fade flex h-8 w-8 flex-none items-center justify-center rounded-[var(--radius-md)] transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] active:scale-90",
							foldersShown ? "text-[var(--ink)]" : "text-[var(--ink-muted)] hover:text-[var(--ink)]",
						].join(" ")}
					>
						<Icon name="sidebar" size={18} />
					</button>
				</Tooltip>
			</TitleBarSlot>
			{/*
				The folders are a sidebar of their own on the page colour. The
				column opens and closes by animating its grid track, so the width
				is never measured, and what is inside keeps its own width and is
				clipped rather than squeezed on the way.
			*/}
			<div
				data-mail-folders
				data-open={foldersShown}
				className="grid shrink-0 grid-rows-[minmax(0,1fr)] transition-[grid-template-columns] duration-[var(--duration-base)] ease-[var(--ease-smooth)]"
				style={{ gridTemplateColumns: foldersShown ? "256px" : "0px" }}
			>
			<div
				ref={foldersColumn}
				inert={!foldersShown}
				className={[
					"min-h-0 min-w-0 overflow-x-clip transition-[opacity,visibility] duration-[var(--duration-base)] ease-[var(--ease-smooth)]",
					foldersShown ? "opacity-100" : "invisible opacity-0",
				].join(" ")}
			>
			<div className="flex h-full w-[256px] flex-col bg-[var(--paper)]">
				<div className="min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-4">
					<FolderNav
						accounts={accounts}
						folders={folders}
						draftCounts={draftCounts}
						outboxCounts={outboxByAccount}
						sync={sync}
						selection={selection}
						onSelect={(next) => {
							// A message being written saves and closes, so the folder
							// asked for is what shows rather than staying behind it.
							if (compose) setComposeClose((n) => n + 1);
							// The list is about to be a different one, and threads left over
							// from the last folder would show for a beat among the drafts.
							if (next.view !== selection?.view && (next.view === "drafts" || next.view === "outbox" || showingUnsent)) {
								setThreads(null);
								setOutboxRows(null);
							}
							setSelection(next);
							openThread(null);
							threadList.clear();
							setRowLimit(PAGE);
						}}
						onSyncAccount={(id) => void syncNow(id)}
						onFolderAction={handleFolderAction}
						onNewFolder={(accountId) => nameFolder({ mode: "create", accountId, parent: null })}
						naming={folderNaming}
						onName={saveFolderName}
						onNameCancel={() => setFolderNaming(null)}
						onDropThreads={(folderId, ids) => {
							void moveThreadsTo(ids, folderId).catch((cause: unknown) => setNotice(messageOf(cause)));
						}}
					/>
				</div>
				<MailStatusBar
					accounts={accounts}
					sync={sync}
					online={online}
					outbox={outboxCounts}
					onRetry={(id) => void syncNow(id)}
					onShowOutbox={() => {
						setThreads(null);
						setOutboxRows(null);
						setSelection({ accountId: selection?.accountId ?? null, folderId: null, view: "outbox" });
						openThread(null);
						threadList.clear();
					}}
				/>
			</div>
			</div>
			</div>

			<div className="flex min-w-0 flex-1 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)]">
			<div
				className="relative flex min-w-0 flex-1"
				onFocus={compose ? () => setFront("compose") : undefined}
			>
				{compose ? (
					<div className="min-w-0 flex-1 overflow-y-auto">
						<ComposePage
							seed={compose}
							closeRequest={composeClose}
							escapeCloses={!bothOpen || front === "compose"}
							onClose={() => setCompose(null)}
							onDeleted={composeDeleted}
							onDone={composeDone}
						/>
					</div>
				) : (
					<>
						<div
							className={[
								"min-w-0 flex-1 flex-col border-r border-[var(--line)] min-[900px]:w-[340px] min-[900px]:flex-none min-[1280px]:w-[380px] min-[1500px]:w-[420px]",
								paneOpen ? "hidden min-[900px]:flex" : "flex",
							].join(" ")}
						>
							<ThreadToolbar
								search={search}
								onSearch={(value) => {
									setSearch(value);
									setRowLimit(PAGE);
								}}
								filters={filters}
								onFilters={(next) => {
									setFilters(next);
									setRowLimit(PAGE);
								}}
								heading={showingDrafts ? "Drafts" : showingOutbox ? "Outbox" : selection?.view === "snoozed" ? "Snoozed" : undefined}
							/>

							{selectedFolder && !selectedFolder.syncEnabled ? (
								<div className="mx-3 mt-3 flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--sunken)] px-3 py-2">
									<p className="text-sm text-[var(--ink-muted)]">
										This folder is not synced, so nothing here reflects the server yet.
									</p>
									<Button size="dense" onClick={() => void enableFolderSync(selectedFolder)}>
										Sync this folder
									</Button>
								</div>
							) : null}

							<div {...threadList.containerProps} className="min-h-0 flex-1 overflow-y-auto pt-3 pb-20" onContextMenu={listMenu}>
								<ThreadList
									threads={threads}
									{...(showingUnsent
										? {
												outbox: {
													messages: outboxRows,
													selectedId: selectedOutboxId,
													onRetry: (id: string) => void retryOutbox(id),
													onEdit: (id: string) => {
														const row = outboxRows?.find((m) => m.id === id);
														if (row) void editOutbox(row);
													},
													onDelete: deleteSelected,
													...(showingOutbox
														? {
																empty: {
																	title: "Nothing waiting to go out",
																	description: "A message you send waits here until it has gone.",
																},
															}
														: {}),
												},
											}
										: {})}
									error={showingUnsent ? (listError ?? outboxError) : listError}
									searching={term.length > 0}
									inTrash={inTrash}
									openId={readerOpen ? selectedThreadId : null}
									list={threadList}
									onAction={listAction}
									onSnooze={(id, request) => void snoozeThread(id, request)}
									{...(selection?.view === "snoozed"
										? { empty: { title: "Nothing snoozed", description: "A conversation you snooze waits here until its time." } }
										: {})}
								/>
								{threads !== null && threads.length >= rowLimit && rowLimit < MAX_ROWS ? (
									<div className="flex justify-center px-4 py-3">
										<Button size="dense" onClick={() => setRowLimit((current) => Math.min(current + PAGE, MAX_ROWS))}>
											Show more
										</Button>
									</div>
								) : null}

								{!showingUnsent && term.length === 0 ? (
									<HorizonNote
										accounts={selection?.accountId ? accounts.filter((account) => account.id === selection.accountId) : accounts}
										pending={pending}
										onPullEverything={(ids) => void pullEverything(ids)}
									/>
								) : null}
							</div>
						</div>

						<div className={`min-w-0 flex-1 overflow-y-auto ${paneOpen ? "block" : "hidden min-[900px]:block"}`}>
							{severalThreads ? (
								<PaneNote
									title={`${threadList.count} ${heldOutboxIds.length > 0 ? "messages" : "conversations"} selected`}
									description="Press Esc to clear, or pick an action below."
								/>
							) : selectedThreadId && readerOpen ? (
								<ThreadView
									key={`${selectedThreadId}:${opened?.kind === "thread" ? opened.opens : 0}`}
									threadId={selectedThreadId}
									messageId={opened?.kind === "thread" ? opened.messageId : null}
									onBack={() => setReaderOpen(false)}
									onEmptied={() => afterFile([selectedThreadId])}
									onChanged={() => setAccountsVersion((v) => v + 1)}
									onNotice={say}
									onReply={(messageId, mode) => void reply(messageId, mode)}
									onKeep={(messageId) => keepMail.keep(selectedThreadId, messageId)}
									filedVersion={filedVersion}
									onEditDraft={(id) => void editOutgoing(id)}
									onReplyOutgoing={(id, mode) => void replyOutgoing(id, mode)}
									onSnooze={(request) => void snoozeThread(selectedThreadId, request)}
								/>
							) : showingUnsent && selectedOutbox ? (
								<OutboxDetail
									key={`${selectedOutbox.id}:${selectedOutbox.updatedAt}`}
									message={selectedOutbox}
									onEdit={(message) => void editOutbox(message)}
									onDelete={setOutboxDelete}
									onChanged={() => setOutboxVersion((v) => v + 1)}
									onNotice={setNotice}
								/>
							) : (
								<PaneNote title={showingUnsent ? "No message selected" : "No conversation selected"} />
							)}
						</div>

						{/* One bar over the list and the pane, with what applies to every row selected. */}
						<BulkBar
							count={severalThreads ? threadList.count : 0}
							total={showingUnsent ? listIds.length : threadTotal}
							onClear={threadList.clear}
							actions={heldOutboxIds.length === 0 ? threadActions : allUnsent ? unsentActions : mixedActions}
						/>
					</>
				)}
			</div>

			{stylesOpen ? (
				// `contents` keeps the column a child of the row for layout while
				// still hearing focus move into it.
				<div className="contents" onFocus={() => setFront("styles")}>
					<StyledMailPane
						accountId={selection?.accountId ?? accounts?.find((account) => account.smtpHost)?.id ?? accounts?.[0]?.id ?? null}
						version={outboxVersion}
						escapeCloses={!bothOpen || front === "styles"}
						onClose={() => setStylesOpen(false)}
						onStarted={(draft) => {
							setOutboxVersion((v) => v + 1);
							// It is in Drafts already. A message being written is not pushed aside for it.
							if (compose) {
								setNotice("The styled mail is in Drafts. Finish or close the message you are writing first.");
								return;
							}
							setCompose({ draft });
						}}
					/>
				</div>
			) : null}
			</div>

			{bulk ? (
				<Dialog
					title={bulk.kind === "send" ? "Send messages" : "Delete messages"}
					onClose={() => (!bulkBusy ? setBulk(null) : undefined)}
					width="narrow"
				>
					<p className="mt-4 text-[var(--ink-muted)]">
						{bulk.kind === "send"
							? `Send ${bulk.ids.length} ${bulk.ids.length === 1 ? "message" : "messages"} as they are? Once sent they cannot be called back.`
							: `Delete ${bulk.ids.length} ${bulk.ids.length === 1 ? "message" : "messages"}? They will not be sent.`}
					</p>
					<div className="mt-6 flex justify-end gap-2">
						<Button disabled={bulkBusy} onClick={() => setBulk(null)}>
							Keep
						</Button>
						<Button
							variant={bulk.kind === "send" ? "primary" : "danger"}
							disabled={bulkBusy}
							onClick={() => void runBulk()}
						>
							{bulk.kind === "send" ? `Send ${bulk.ids.length}` : `Delete ${bulk.ids.length}`}
						</Button>
					</div>
				</Dialog>
			) : null}

			{snoozePick ? (
				<MomentDialog
					title="Snooze until"
					confirmLabel="Snooze"
					onClose={() => setSnoozePick(null)}
					onPick={(moment) => {
						const id = snoozePick;
						setSnoozePick(null);
						void snoozeThread(id, moment);
					}}
				/>
			) : null}

			{outboxDelete ? (
				<Dialog
					title="Delete message"
					onClose={() => (!outboxDeleteBusy ? setOutboxDelete(null) : undefined)}
					width="narrow"
				>
					<p className="mt-4 text-[var(--ink-muted)]">Delete this message? It will not be sent.</p>
					<div className="mt-6 flex justify-end gap-2">
						<Button disabled={outboxDeleteBusy} onClick={() => setOutboxDelete(null)}>
							Keep
						</Button>
						<Button variant="danger" disabled={outboxDeleteBusy} onClick={() => void confirmOutboxDelete()}>
							Delete
						</Button>
					</div>
				</Dialog>
			) : null}

			{deleteConfirm ? (
				<Dialog
					title="Delete"
					onClose={() => (!deleteBusy ? setDeleteConfirm(null) : undefined)}
					width="narrow"
				>
					<p className="mt-4 text-[var(--ink-muted)]">
						Delete {deleteConfirm.length} {deleteConfirm.length === 1 ? "thread" : "threads"} forever? The
						copy on the mail server is deleted too. This cannot be undone.
					</p>
					<div className="mt-6 flex justify-end gap-2">
						<Button
							disabled={deleteBusy}
							onClick={() => setDeleteConfirm(null)}
						>
							Keep
						</Button>
						<Button
							variant="danger"
							disabled={deleteBusy}
							onClick={() => void confirmDelete()}
						>
							Delete forever
						</Button>
					</div>
				</Dialog>
			) : null}

			{folderDelete ? (
				<Dialog
					title="Delete folder"
					onClose={() => (!folderBusy ? setFolderDelete(null) : undefined)}
					width="narrow"
				>
					<p className="mt-4 text-[var(--ink-muted)]">
						Delete {folderDelete.name} from the mail server, with the{" "}
						<span className="tabular">{folderDelete.messageCount}</span>{" "}
						{folderDelete.messageCount === 1 ? "message" : "messages"} in it? This cannot be undone.
					</p>
					<div className="mt-6 flex justify-end gap-2">
						<Button
							disabled={folderBusy}
							onClick={() => setFolderDelete(null)}
						>
							Keep
						</Button>
						<Button
							variant="danger"
							disabled={folderBusy}
							onClick={() => void confirmFolderDelete()}
						>
							Delete folder
						</Button>
					</div>
				</Dialog>
			) : null}

			{folderEmpty ? (
				<Dialog
					title={`Empty ${folderEmpty.name}`}
					onClose={() => (!folderBusy ? setFolderEmpty(null) : undefined)}
					width="narrow"
				>
					<p className="mt-4 text-[var(--ink-muted)]">
						Delete all <span className="tabular">{folderEmpty.messageCount}</span>{" "}
						{folderEmpty.messageCount === 1 ? "message" : "messages"} in {folderEmpty.name}? They are
						deleted from the mail server too. This cannot be undone.
					</p>
					<div className="mt-6 flex justify-end gap-2">
						<Button
							disabled={folderBusy}
							onClick={() => setFolderEmpty(null)}
						>
							Keep
						</Button>
						<Button
							variant="danger"
							disabled={folderBusy}
							onClick={() => void confirmFolderEmpty()}
						>
							Empty folder
						</Button>
					</div>
				</Dialog>
			) : null}

			{moveTarget ? (
				<MoveToPicker
					folders={moveAccountId ? (folders[moveAccountId] ?? []) : []}
					count={moveTarget.ids.length}
					busy={moveBusy}
					onClose={() => setMoveTarget(null)}
					onMove={(folderId) => void confirmMove(folderId)}
					onFile={(target) => void fileUnder(target)}
				/>
			) : null}

			{linkTarget ? (
				<LinkClientDialog
					threadId={linkTarget.threadId}
					currentClientId={linkTarget.currentClientId}
					senderAddress={linkTarget.senderAddress}
					onClose={() => setLinkTarget(null)}
					onLinked={() => {
						setLinkTarget(null);
						setAccountsVersion((v) => v + 1);
					}}
				/>
			) : null}

			{keepMail.question ? (
				<KeepMailPage
					key={keepMail.question.messageId}
					question={keepMail.question}
					busy={keepMail.busy}
					onKeep={keepMail.answer}
					onCancel={keepMail.cancel}
				/>
			) : null}

			{toast ? (
				<Toast
					key={toast.id}
					message={toast.text}
					actionLabel={toast.action?.label}
					onAction={
						toast.action
							? () => {
									const run = toast.action?.run;
									setToast(null);
									run?.();
								}
							: undefined
					}
					onDismiss={() => setToast(null)}
				/>
			) : null}
		</div>
	);
}

type PaneNoteProps = {
	title: string;
	description?: string;
};

/** What the reading pane says when it has nothing of its own to show. */
function PaneNote({ title, description }: PaneNoteProps) {
	return (
		<div className="animate-fade flex h-full flex-col items-center justify-center gap-1.5 px-8 pb-16 text-center">
			<p className="text-h3 text-[var(--ink-muted)]">{title}</p>
			{description ? <p className="text-base text-[var(--ink-muted)]">{description}</p> : null}
		</div>
	);
}

type HorizonNoteProps = {
	accounts: MailAccount[];
	/** Messages a bounded run knows about and has not fetched yet. */
	pending: number;
	onPullEverything: (accountIds: string[]) => void;
};

/**
 * Why the list stops where it does.
 *
 * A first sync reaches back as far as the account's horizon and no further, so
 * an address whose mail is older than that shows a handful of messages and
 * looks broken. Nothing said so anywhere, and the setting is in a different
 * window. This says it under the last row, where the question gets asked.
 */
function HorizonNote({ accounts, pending, onPullEverything }: HorizonNoteProps) {
	const bounded = accounts.filter((account) => account.horizonDays < EVERYTHING_DAYS);
	if (bounded.length === 0) {
		return pending > 0 ? (
			<p className="px-4 py-4 text-sm text-[var(--ink-muted)]">
				<span className="tabular">{pending}</span> more messages are still coming in.
			</p>
		) : null;
	}
	const days = Math.min(...bounded.map((account) => account.horizonDays));

	return (
		<div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
			<p className="text-sm text-[var(--ink-muted)]">
				Juno pulled the last <span className="tabular">{days}</span> days. Anything older is still on the server
				and is not on this machine yet.
				{pending > 0 ? (
					<>
						{" "}
						<span className="tabular">{pending}</span> more are still coming in.
					</>
				) : null}
			</p>
			<Button
				size="dense"
				onClick={() => onPullEverything(bounded.map((account) => account.id))}
			>
				Pull everything
			</Button>
		</div>
	);
}
