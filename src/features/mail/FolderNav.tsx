import { useEffect, useRef, useState } from "react";
import type { MailAccount, MailFolder, MailSpecialUse, MailSyncStatus } from "@shared/types";
import { Avatar } from "../../components/Avatar";
import { Collapse } from "../../components/Collapse";
import { Icon } from "../../components/Icon";
import { ContextMenu, type MenuItem } from "../../components/Menu";
import { useContextMenu } from "../../lib/use-context-menu";
import { THREAD_DRAG_TYPE } from "./drag";
import { FolderNameField } from "./FolderNameField";
import {
	buildFolderTree,
	outboxAfter,
	SPECIAL_ICONS,
	SPECIAL_LABELS,
	SPECIAL_ORDER,
	specialFolders,
	type FolderNode,
} from "./folder-tree";
import { describeSync, formatSyncWhen, isSyncing } from "./format";

/** A special folder, or one of Juno's own views: Outbox and Snoozed. */
export type MailView = MailSpecialUse | "outbox" | "snoozed";
export type NavSelection = { accountId: string | null; folderId: string | null; view: MailView };

export type FolderAction = "new" | "newInside" | "rename" | "remove" | "toggleSync" | "markAllRead" | "empty";

/** A folder being named in the list: a new one, beside the others or inside one, or one being renamed. */
export type FolderNaming =
	| { mode: "create"; accountId: string; parent: MailFolder | null }
	| { mode: "rename"; folder: MailFolder };

type FolderNavProps = {
	accounts: MailAccount[];
	folders: Record<string, MailFolder[]>;
	/**
	 * Per account, how many rows its Drafts lists: the server's drafts and every
	 * message not sent yet. Drafts shows this instead of an unread count, since
	 * a draft is never news.
	 */
	draftCounts: Record<string, number>;
	/**
	 * Per account, what Outbox lists: messages waiting for approval, queued,
	 * being sent, or that failed to go.
	 */
	outboxCounts: Record<string, number>;
	sync: Record<string, MailSyncStatus>;
	selection: NavSelection | null;
	onSelect: (next: NavSelection) => void;
	onSyncAccount: (accountId: string) => void;
	/** A folder row was asked to do something to itself, or to make a sibling. */
	onFolderAction: (action: FolderAction, folder: MailFolder) => void;
	/** The "New folder" row at the end of an account. */
	onNewFolder: (accountId: string) => void;
	/** The folder whose name is being typed in the list, if one is. */
	naming: FolderNaming | null;
	/** The name was confirmed. Rejecting keeps the field open. */
	onName: (name: string) => Promise<void>;
	onNameCancel: () => void;
	/** Threads were dropped on a folder. The ids come from the drag itself. */
	onDropThreads: (folderId: string, threadIds: string[]) => void;
};

/** What a right click landed on. One menu serves the whole nav. */
type MenuTarget =
	| { kind: "folder"; folder: MailFolder }
	| { kind: "account"; account: MailAccount }
	| { kind: "view"; use: MailSpecialUse }
	| { kind: "all" };

/** Thread ids off a drag, or null when the drag is carrying something else. */
function draggedThreads(event: React.DragEvent): string[] | null {
	const raw = event.dataTransfer.getData(THREAD_DRAG_TYPE);
	if (!raw) return null;
	try {
		const value: unknown = JSON.parse(raw);
		return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : null;
	} catch {
		return null;
	}
}

/** How long a press on a heading waits to see whether it is the first of two, before it opens or closes the list. */
const DOUBLE_MS = 200;

/** A chevron points right while closed and turns down as its list opens. */
const CHEVRON = "transition-transform duration-[var(--duration-base)] ease-[var(--ease-smooth)]";

const HEADER_TEXT =
	"min-w-0 truncate text-overline uppercase text-[var(--ink-muted)]";

/**
 * Where mail is: every account, with the six folders it has and the tree of
 * the ones somebody made. A draft lives under that account's Drafts, and a
 * message on its way out, or one that did not go, under its Outbox, which Juno
 * keeps rather than the server and lists after Sent.
 *
 * Three things this has to get right. A folder is a drop target, and it says
 * so while something is over it, because a drag with no visible target is a
 * guess. Every folder listed is one the account really has, with the count it
 * really carries, so a row is never a dead end. And every heading opens and
 * closes from its name as well as its chevron, and everything here answers a
 * right click, the way a mail client's sidebar does. A double click on a
 * heading syncs: the account it names, or every account from All accounts.
 *
 * A folder is named where it is: New folder turns into a field at the end of
 * the account, a folder made inside another gets its field under that one,
 * and a rename is typed over the row. Whatever has to be open for the field
 * to show is open while it does.
 */
export function FolderNav({
	accounts,
	folders,
	draftCounts,
	outboxCounts,
	sync,
	selection,
	onSelect,
	onSyncAccount,
	onFolderAction,
	onNewFolder,
	naming,
	onName,
	onNameCancel,
	onDropThreads,
}: FolderNavProps) {
	const menu = useContextMenu();
	// One menu for the whole nav rather than one per row, so thirty folders do
	// not each carry a portal that sits closed.
	const [target, setTarget] = useState<MenuTarget | null>(null);
	const [dropOn, setDropOn] = useState<string | null>(null);
	const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
	// Per account, keyed by account id. Folder ids and account ids never collide.
	const [accountsClosed, setAccountsClosed] = useState<Record<string, boolean>>({});
	const [allClosed, setAllClosed] = useState(false);

	function openMenu(next: MenuTarget, event: React.MouseEvent) {
		setTarget(next);
		menu.open(event);
	}

	// A heading opens and closes on a click and syncs on a double click. The
	// click waits a moment for a second one, so a double click does not close
	// the list and open it again on the way.
	const pendingToggle = useRef<number | undefined>(undefined);
	useEffect(() => () => window.clearTimeout(pendingToggle.current), []);

	function headingClick(event: React.MouseEvent, toggle: () => void, sync: () => void) {
		// From the keyboard there is no second press to wait for.
		if (event.detail === 0) return toggle();
		if (event.detail === 1) {
			window.clearTimeout(pendingToggle.current);
			pendingToggle.current = window.setTimeout(() => {
				pendingToggle.current = undefined;
				toggle();
			}, DOUBLE_MS);
			return;
		}
		if (event.detail !== 2) return;
		// A slow double click has already opened or closed the list, and that is put back.
		if (pendingToggle.current === undefined) toggle();
		window.clearTimeout(pendingToggle.current);
		pendingToggle.current = undefined;
		sync();
	}

	function toggleAccount(accountId: string) {
		setAccountsClosed((current) => ({ ...current, [accountId]: !current[accountId] }));
	}

	function toggleFolder(folderId: string) {
		setCollapsed((current) => ({ ...current, [folderId]: !current[folderId] }));
	}

	function syncAll() {
		for (const account of accounts) onSyncAccount(account.id);
	}

	function folderItems(folder: MailFolder): MenuItem[] {
		return [
			{
				id: "open",
				label: "Open",
				icon: "folder-open",
				onSelect: () =>
					onSelect({ accountId: folder.accountId, folderId: folder.id, view: folder.specialUse ?? "inbox" }),
			},
			{
				id: "sync-now",
				label: "Sync now",
				icon: "sync",
				disabled: !folder.syncEnabled || isSyncing(sync[folder.accountId] ?? null),
				onSelect: () => onSyncAccount(folder.accountId),
			},
			{
				id: "mark-read",
				label: "Mark all read",
				icon: "read",
				separatorBefore: true,
				disabled: folder.unreadCount === 0,
				hint: folder.unreadCount > 0 ? String(folder.unreadCount) : undefined,
				onSelect: () => onFolderAction("markAllRead", folder),
			},
			{
				id: "empty",
				label: `Empty ${folder.name}`,
				icon: "remove",
				danger: true,
				disabled: folder.messageCount === 0,
				onSelect: () => onFolderAction("empty", folder),
			},
			{
				id: "new",
				label: "New folder",
				icon: "add",
				separatorBefore: true,
				onSelect: () => onFolderAction("new", folder),
			},
			{
				id: "new-inside",
				label: `New folder in ${folder.name}`,
				icon: "projects",
				onSelect: () => onFolderAction("newInside", folder),
			},
			{
				id: "rename",
				label: "Rename",
				icon: "edit",
				separatorBefore: true,
				disabled: folder.specialUse !== null,
				onSelect: () => onFolderAction("rename", folder),
			},
			{
				id: "sync",
				label: folder.syncEnabled ? "Stop syncing this folder" : "Sync this folder",
				icon: "sync",
				onSelect: () => onFolderAction("toggleSync", folder),
			},
			{
				id: "remove",
				label: "Delete folder",
				icon: "remove",
				danger: true,
				separatorBefore: true,
				disabled: folder.specialUse !== null,
				onSelect: () => onFolderAction("remove", folder),
			},
		];
	}

	function accountItems(account: MailAccount): MenuItem[] {
		const inbox = (folders[account.id] ?? []).find((folder) => folder.specialUse === "inbox") ?? null;
		const open = !accountsClosed[account.id];
		return [
			{
				id: "sync",
				label: "Sync now",
				icon: "sync",
				disabled: isSyncing(sync[account.id] ?? null),
				onSelect: () => onSyncAccount(account.id),
			},
			{
				id: "read",
				label: "Mark inbox read",
				icon: "read",
				disabled: !inbox || inbox.unreadCount === 0,
				hint: inbox && inbox.unreadCount > 0 ? String(inbox.unreadCount) : undefined,
				onSelect: () => {
					if (inbox) onFolderAction("markAllRead", inbox);
				},
			},
			{ id: "new", label: "New folder", icon: "add", separatorBefore: true, onSelect: () => onNewFolder(account.id) },
			{
				id: "toggle",
				label: open ? "Collapse" : "Expand",
				icon: open ? "chevron-down" : "chevron-right",
				onSelect: () => toggleAccount(account.id),
			},
			{
				id: "settings",
				label: "Account settings",
				icon: "settings",
				separatorBefore: true,
				onSelect: () => void window.juno.window.openSettings("mail"),
			},
		];
	}

	function viewItems(use: MailSpecialUse): MenuItem[] {
		return [
			{
				id: "open",
				label: `Open ${SPECIAL_LABELS[use]}`,
				icon: SPECIAL_ICONS[use],
				onSelect: () => onSelect({ accountId: null, folderId: null, view: use }),
			},
			{ id: "sync", label: "Sync all accounts", icon: "sync", separatorBefore: true, onSelect: syncAll },
		];
	}

	function allItems(): MenuItem[] {
		return [
			{ id: "sync", label: "Sync all accounts", icon: "sync", onSelect: syncAll },
			{
				id: "toggle",
				label: allClosed ? "Expand" : "Collapse",
				icon: allClosed ? "chevron-right" : "chevron-down",
				onSelect: () => setAllClosed((value) => !value),
			},
			{
				id: "settings",
				label: "Account settings",
				icon: "settings",
				separatorBefore: true,
				onSelect: () => void window.juno.window.openSettings("mail"),
			},
		];
	}

	const items: MenuItem[] = !target
		? []
		: target.kind === "folder"
			? folderItems(target.folder)
			: target.kind === "account"
				? accountItems(target.account)
				: target.kind === "view"
					? viewItems(target.use)
					: allItems();
	const menuLabel = !target
		? ""
		: target.kind === "folder"
			? `Actions for ${target.folder.name}`
			: target.kind === "account"
				? `Actions for ${target.account.label}`
				: target.kind === "view"
					? `Actions for ${SPECIAL_LABELS[target.use]}`
					: "Actions for all accounts";

	function row(options: {
		key: string;
		folder: MailFolder | null;
		label: string;
		icon: Parameters<typeof Icon>[0]["name"];
		depth: number;
		active: boolean;
		badge?: number;
		onClick: () => void;
		onMenu: (event: React.MouseEvent) => void;
		expandable?: boolean;
		expanded?: boolean;
		onToggleExpand?: () => void;
	}) {
		const { folder, label, icon, depth, active, badge } = options;
		const droppable = folder !== null;
		const isDropTarget = droppable && dropOn === folder.id;
		return (
			<div
				key={options.key}
				className="relative flex items-center"
				style={{ paddingLeft: `calc(var(--space-2) * ${depth})` }}
				onContextMenu={options.onMenu}
				onDragOver={
					droppable
						? (event) => {
								if (!event.dataTransfer.types.includes(THREAD_DRAG_TYPE)) return;
								event.preventDefault();
								event.dataTransfer.dropEffect = "move";
								setDropOn(folder.id);
							}
						: undefined
				}
				onDragLeave={droppable ? () => setDropOn((current) => (current === folder.id ? null : current)) : undefined}
				onDrop={
					droppable
						? (event) => {
								const ids = draggedThreads(event);
								setDropOn(null);
								if (!ids || ids.length === 0) return;
								event.preventDefault();
								onDropThreads(folder.id, ids);
							}
						: undefined
				}
			>
				{options.expandable ? (
					<button
						type="button"
						aria-label={options.expanded ? `Collapse ${label}` : `Expand ${label}`}
						aria-expanded={options.expanded}
						onClick={options.onToggleExpand}
						className="absolute left-0 z-10 flex h-[32px] w-[16px] items-center justify-center text-[var(--ink-faint)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:text-[var(--ink)]"
						style={{ marginLeft: `calc(var(--space-2) * ${depth})` }}
					>
						<Icon name="chevron-right" size={12} className={`${CHEVRON} ${options.expanded ? "rotate-90" : ""}`} />
					</button>
				) : null}
				<button
					type="button"
					onClick={options.onClick}
					// A folder with children opens and closes on a double click too,
					// the way a tree does everywhere else.
					onDoubleClick={options.expandable ? options.onToggleExpand : undefined}
					aria-current={active ? "true" : undefined}
					className={[
						`flex h-10 min-w-0 flex-1 items-center gap-3 rounded-[var(--radius-md)] pr-4 text-left text-base ${options.expandable ? "pl-5" : "pl-4"}`,
						"transition-colors duration-[var(--duration-fast)] ease-[var(--ease)]",
						isDropTarget
							? "bg-[var(--accent-soft)] ring-2 ring-[var(--accent)] ring-inset"
							: active
								? "bg-[var(--accent-soft)] text-[var(--accent)]"
								: folder && !folder.syncEnabled
									? "text-[var(--ink-muted)] hover:bg-[var(--hover)]"
									: "text-[var(--ink)] hover:bg-[var(--hover)]",
					].join(" ")}
					title={folder ? (folder.syncEnabled ? folder.path : `${folder.path} (not synced)`) : label}
				>
					<Icon name={icon} size={16} />
					<span className="min-w-0 flex-1 truncate">{label}</span>
					{badge && badge > 0 ? (
						<span className={`tabular shrink-0 text-dense ${active ? "text-[var(--accent)]" : "text-[var(--ink-muted)]"}`}>{badge}</span>
					) : null}
				</button>
			</div>
		);
	}

	/** The field a folder's name is typed in, where that folder is or will be. */
	function nameField(key: string, depth: number) {
		if (!naming) return null;
		return (
			<FolderNameField
				key={key}
				depth={depth}
				initial={naming.mode === "rename" ? naming.folder.name : ""}
				label={naming.mode === "rename" ? `Rename ${naming.folder.name}` : naming.parent ? `New folder in ${naming.parent.name}` : "New folder"}
				onCommit={onName}
				onCancel={onNameCancel}
			/>
		);
	}

	/** A new folder is being named inside this one. */
	function namingInside(folder: MailFolder): boolean {
		return naming?.mode === "create" && naming.parent?.id === folder.id;
	}

	function specialRow(accountId: string, folder: MailFolder, use: MailSpecialUse) {
		return row({
			key: folder.id,
			folder,
			label: SPECIAL_LABELS[use],
			icon: SPECIAL_ICONS[use],
			depth: 0,
			active: selection?.folderId === folder.id,
			badge: use === "drafts" ? (draftCounts[accountId] ?? 0) : folder.unreadCount,
			onClick: () => onSelect({ accountId, folderId: folder.id, view: use }),
			onMenu: (event) => openMenu({ kind: "folder", folder }, event),
		});
	}

	/** Outbox for one account, or for all of them when `accountId` is null. */
	function outboxRow(accountId: string | null) {
		return row({
			key: `outbox:${accountId ?? "all"}`,
			folder: null,
			label: "Outbox",
			icon: "outbox",
			depth: 0,
			active: selection?.view === "outbox" && selection.accountId === accountId,
			badge: accountId
				? (outboxCounts[accountId] ?? 0)
				: accounts.reduce((total, a) => total + (outboxCounts[a.id] ?? 0), 0),
			onClick: () => onSelect({ accountId, folderId: null, view: "outbox" }),
			onMenu: (event) => {
				const account = accountId ? accounts.find((a) => a.id === accountId) : undefined;
				openMenu(account ? { kind: "account", account } : { kind: "all" }, event);
			},
		});
	}

	/** The conversations put away for later, under one account or all of them. */
	function snoozedRow(accountId: string | null) {
		return row({
			key: `snoozed:${accountId ?? "all"}`,
			folder: null,
			label: "Snoozed",
			icon: "clock",
			depth: 0,
			active: selection?.view === "snoozed" && selection.accountId === accountId,
			onClick: () => onSelect({ accountId, folderId: null, view: "snoozed" }),
			onMenu: (event) => {
				const account = accountId ? accounts.find((a) => a.id === accountId) : undefined;
				openMenu(account ? { kind: "account", account } : { kind: "all" }, event);
			},
		});
	}

	/** The special folders' rows with Outbox put in its place among them. */
	function withOutbox(
		uses: MailSpecialUse[],
		render: (use: MailSpecialUse) => React.ReactNode,
		outbox: React.ReactNode,
	): React.ReactNode[] {
		const after = outboxAfter(uses);
		if (after === null) return [outbox];
		return uses.flatMap((use) => (use === after ? [render(use), outbox] : [render(use)]));
	}

	function nodeRows(nodes: FolderNode[], accountId: string, depth: number): React.ReactNode[] {
		return nodes.flatMap((node) => {
			const adding = namingInside(node.folder);
			const expanded = !collapsed[node.folder.id] || adding;
			const active = selection?.folderId === node.folder.id;
			const hasChildren = node.children.length > 0;
			const renaming = naming?.mode === "rename" && naming.folder.id === node.folder.id;
			const mine = renaming ? nameField(`${node.folder.id}:name`, depth) : row({
				key: node.folder.id,
				folder: node.folder,
				label: node.label,
				icon: "projects",
				depth,
				active,
				badge: node.folder.unreadCount,
				onClick: () => {
					// The first press opens the folder. A press on the folder already
					// open opens or closes its children, the way a tree does.
					if (active && hasChildren) toggleFolder(node.folder.id);
					else {
						if (hasChildren && !expanded) toggleFolder(node.folder.id);
						onSelect({ accountId, folderId: node.folder.id, view: "inbox" });
					}
				},
				onMenu: (event) => openMenu({ kind: "folder", folder: node.folder }, event),
				expandable: hasChildren,
				expanded,
				onToggleExpand: () => toggleFolder(node.folder.id),
			});
			if (!hasChildren && !adding) return [mine];
			return [
				mine,
				<Collapse key={`${node.folder.id}:children`} open={expanded}>
					<div className="flex flex-col gap-px">
						{nodeRows(node.children, accountId, depth + 1)}
						{adding ? nameField(`${node.folder.id}:new`, depth + 1) : null}
					</div>
				</Collapse>,
			];
		});
	}

	return (
		<div className="flex flex-col gap-4">
			{accounts.length > 1 ? (
				<div>
					<button
						type="button"
						onClick={(event) => headingClick(event, () => setAllClosed((value) => !value), syncAll)}
						onContextMenu={(event) => openMenu({ kind: "all" }, event)}
						aria-expanded={!allClosed}
						title="Double click to sync every account"
						className="flex w-full items-center gap-2 rounded-[var(--radius-md)] px-3 text-left transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)]"
						style={{ height: "var(--row-height)" }}
					>
						<span className={`${HEADER_TEXT} flex-1`}>All accounts</span>
						<Icon
							name="chevron-right"
							size={12}
							className={`flex-none text-[var(--ink-faint)] ${CHEVRON} ${allClosed ? "" : "rotate-90"}`}
						/>
					</button>
					<Collapse open={!allClosed}>
						<div className="flex flex-col gap-px">
							{withOutbox(
								SPECIAL_ORDER.filter((use) =>
									accounts.some((a) => (folders[a.id] ?? []).some((f) => f.specialUse === use)),
								),
								(use) =>
								row({
									key: `all:${use}`,
									folder: null,
									label: SPECIAL_LABELS[use],
									icon: SPECIAL_ICONS[use],
									depth: 0,
									active: selection?.accountId === null && selection.folderId === null && selection.view === use,
									badge: accounts.reduce(
										(total, a) =>
											total +
											(use === "drafts"
												? (draftCounts[a.id] ?? 0)
												: (folders[a.id] ?? [])
														.filter((f) => f.specialUse === use)
														.reduce((sum, f) => sum + f.unreadCount, 0)),
										0,
									),
									onClick: () => onSelect({ accountId: null, folderId: null, view: use }),
									onMenu: (event) => openMenu({ kind: "view", use }, event),
								}),
								outboxRow(null),
							)}
							{snoozedRow(null)}
						</div>
					</Collapse>
				</div>
			) : null}
			{accounts.map((account) => {
				const status = sync[account.id] ?? null;
				const failed = status?.phase === "failed" || (!isSyncing(status) && account.lastSyncError);
				const syncing = isSyncing(status);
				const line = failed
					? (status?.error ?? account.lastSyncError ?? "Sync failed.")
					: describeSync(status, account.lastSyncAt);
				// The button has room for a word, so the detail stays in the tooltip.
				const stamp = syncing
					? "Syncing"
					: failed
						? "Failed"
						: account.lastSyncAt
							? formatSyncWhen(account.lastSyncAt)
							: "Never";
				const list = folders[account.id] ?? [];
				// A folder being named in this account, which holds it open, and one being added at its end.
				const namingHere = naming !== null && (naming.mode === "create" ? naming.accountId : naming.folder.accountId) === account.id;
				const addingHere = naming?.mode === "create" && naming.accountId === account.id && naming.parent === null;
				const open = !accountsClosed[account.id] || namingHere;

				return (
					<div key={account.id}>
						{/*
							The account name opens and closes its folders, as the chevron
							does, and when it last heard from the server sits beside it.
						*/}
						<div
							className="group/account flex items-center gap-1 rounded-[var(--radius-md)] pr-1 transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)]"
							style={{ height: "var(--row-height)" }}
							onContextMenu={(event) => openMenu({ kind: "account", account }, event)}
						>
							<button
								type="button"
								onClick={(event) => headingClick(event, () => toggleAccount(account.id), () => onSyncAccount(account.id))}
								aria-expanded={open}
								aria-label={open ? `Collapse ${account.label}` : `Expand ${account.label}`}
								title={`${account.email}. Double click to sync`}
								className="flex h-full min-w-0 flex-1 items-center gap-1.5 pl-3 text-left"
							>
								{account.pictureUrl ? <Avatar name={account.label} src={account.pictureUrl} size={18} /> : null}
								<span className={HEADER_TEXT}>{account.label}</span>
								<Icon
									name="chevron-right"
									size={12}
									className={`flex-none text-[var(--ink-faint)] ${CHEVRON} ${open ? "rotate-90" : ""}`}
								/>
							</button>
							<button
								type="button"
								onClick={() => onSyncAccount(account.id)}
								disabled={syncing}
								title={failed ? line : `${line}. Sync this account now`}
								className={[
									"flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-micro",
									"transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] disabled:hover:bg-transparent",
									failed ? "text-[var(--risk)]" : "text-[var(--ink-muted)] hover:text-[var(--ink)]",
								].join(" ")}
							>
								<Icon name="sync" size={12} className={syncing ? "animate-spin" : undefined} />
								<span className="tabular">{stamp}</span>
							</button>
						</div>

						<Collapse open={open}>
						{list.length === 0 ? (
							<p className="px-3 py-2 text-sm text-[var(--ink-muted)]">
								No folders yet. Sync to list them.
							</p>
						) : (
							<div className="flex flex-col gap-px">
								{withOutbox(
									specialFolders(list).map(({ use }) => use),
									(use) => {
										const folder = list.find((f) => f.specialUse === use);
										if (!folder) return null;
										// A folder made inside Inbox or another of the six is named under it.
										return namingInside(folder)
											? [specialRow(account.id, folder, use), nameField(`${folder.id}:new`, 1)]
											: specialRow(account.id, folder, use);
									},
									outboxRow(account.id),
								)}
								{accounts.length === 1 ? snoozedRow(account.id) : null}
								{nodeRows(buildFolderTree(list), account.id, 0)}
							</div>
						)}

							{addingHere ? (
								<div className="mt-px">{nameField(`${account.id}:new`, 0)}</div>
							) : (
								<button
									type="button"
									onClick={() => onNewFolder(account.id)}
									onContextMenu={(event) => openMenu({ kind: "account", account }, event)}
									style={{ height: "var(--row-height)" }}
									className="mt-px flex w-full items-center gap-2 rounded-[var(--radius-md)] px-3 text-left text-dense text-[var(--ink-muted)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
								>
									<Icon name="add" size={14} />
									<span>New folder</span>
								</button>
							)}
						</Collapse>
					</div>
				);
			})}

			{menu.at && target ? (
				<ContextMenu at={menu.at} items={items} onClose={menu.close} ariaLabel={menuLabel} />
			) : null}
		</div>
	);
}
