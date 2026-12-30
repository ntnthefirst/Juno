import { Fragment, useMemo } from "react";
import type { MailOutboxMessage, MailThreadSummary } from "@shared/types";
import { Avatar } from "../../components/Avatar";
import { Checkbox } from "../../components/Checkbox";
import { EmptyState } from "../../components/EmptyState";
import { Icon } from "../../components/Icon";
import { SwipeAction } from "../../components/SwipeAction";
import { GroupHeader } from "../../components/GroupHeader";
import { groupByDay } from "../../lib/day-groups";
import { contextMenuFor } from "../../lib/native-menu";
import type { ListSelectionApi } from "../../lib/use-list-selection";
import { useSwipeReveal } from "../../lib/use-swipe-reveal";
import { startThreadDrag } from "./drag";
import { useSenderLogos } from "../../lib/use-sender-logos";
import { formatWhen, leadParticipant, participantsLine } from "./format";
import { OutboxRow } from "./OutboxRow";
import { mergeEntries } from "./thread-entries";
import { RowsSkeleton } from "../../components/RowsSkeleton";
import { formatMoment } from "@shared/mail-times";
import { snoozeHandlers, type SnoozeRequest } from "./snooze-handlers";

export type ThreadAction =
	| "open"
	| "markRead"
	| "markUnread"
	| "flag"
	| "unflag"
	| "archive"
	| "junk"
	| "move"
	| "link"
	| "reply"
	| "forward"
	| "keep"
	| "trash"
	| "deleteForever";

/**
 * What Juno has not sent yet, listed among the threads. Given for Drafts,
 * where Juno's drafts and the server's share one list, and for Outbox, which
 * has only these rows.
 */
export type ThreadListOutbox = {
	/** `null` while the outbox is still loading. */
	messages: MailOutboxMessage[] | null;
	/** The one showing beside the list. */
	selectedId: string | null;
	onRetry?: (id: string) => void;
	/** Opens a message in the editor, taking it back to a draft first when it is waiting or failed. */
	onEdit?: (id: string) => void;
	/** Asks to delete messages that have not gone out. */
	onDelete?: (ids: string[]) => void;
	/** What an empty list says, when it is not the folder's usual line. */
	empty?: { title: string; description: string };
};

type ThreadListProps = {
	threads: MailThreadSummary[] | null;
	outbox?: ThreadListOutbox;
	error: string | null;
	searching: boolean;
	/** The trash offers "delete forever" where every other folder offers "trash". */
	inTrash: boolean;
	/** The conversation showing in the reading pane. */
	openId: string | null;
	/** What is selected, and what a click, a key and a right click do to it. */
	list: ListSelectionApi;
	/** One row, or the whole selection when `ids` is given. */
	onAction: (action: ThreadAction, ids: string[]) => void;
	/** A conversation put away until later, or brought back. */
	onSnooze: (threadId: string, request: SnoozeRequest) => void;
	/** What an empty list says, when it is not the folder's usual line. */
	empty?: { title: string; description: string };
};

/**
 * Two and a bit lines per thread: who and when, the subject, the snippet.
 * Unread is a weight change and a small iris dot before the avatar, so it
 * still reads in both themes.
 *
 * The list behaves as the others do: a click selects a conversation, and it
 * shows in the pane beside the list; Ctrl and Shift build a selection; the
 * arrows walk it. The avatar turns into a box under the pointer, and on every
 * row once several are selected, as a second way of building one.
 *
 * Everything a row can do is reachable three ways, because people reach for
 * different ones: the actions a swipe or a double click uncovers at its right,
 * the right-click menu, and the bar at the foot once several are selected. A
 * row is also draggable onto a folder in the sidebar, which is the fastest way
 * to file one, and a drag that starts inside the selection carries all of it.
 *
 * A conversation is swiped, as on a phone (`useSwipeReveal`): two fingers
 * moving left over a row push it aside and uncover Archive, Flag and Trash at
 * its right. Let go and the row rests open with the three as buttons; push it
 * well past them and Trash stretches over the others and is done when the
 * fingers let go. A double click opens the row the same way, for a mouse.
 * Nothing floats over a row under the pointer: the icons that did covered the
 * date and were one more thing to aim past. The actions stay away while
 * several rows are selected, because an archive button that files one row out
 * of six is not what anybody was aiming at.
 *
 * In Drafts the same list also holds Juno's own unsent messages (`outbox`),
 * merged by date. They are in the same selection and answer the same clicks
 * and keys, but take none of the thread actions: they are not on the server,
 * so there is nothing to file, and a drag carries the conversations only.
 */
export function ThreadList({
	threads,
	outbox,
	error,
	searching,
	inTrash,
	openId,
	list,
	onAction,
	onSnooze,
	empty,
}: ThreadListProps) {
	const merged = useMemo(
		() => (threads === null ? [] : mergeEntries(threads, outbox ? outbox.messages : null)),
		[threads, outbox],
	);
	// A search is ordered by how well a row matches, not by when it arrived, so
	// splitting it by day would put the days out of order.
	const sections = useMemo(
		() =>
			searching
				? [{ key: "results", label: null as string | null, items: merged }]
				: groupByDay(merged, (entry) => entry.at).map((group) => ({ ...group, label: group.label as string | null })),
		[merged, searching],
	);

	// Read before any of the early returns below, as every hook has to be.
	const logos = useSenderLogos(
		"addresses",
		(threads ?? []).flatMap((thread) => thread.participants[0]?.address ?? []),
	);
	const swipe = useSwipeReveal<HTMLUListElement>((id) => onAction(inTrash ? "deleteForever" : "trash", [id]), list.held.size < 2);

	if (error) {
		return (
			<div className="border-l-2 border-[var(--risk)] pl-4">
				<p className="font-[var(--weight-medium)] text-[var(--risk)]">Could not load mail.</p>
				<p data-selectable className="mt-1 text-sm text-[var(--ink-muted)]">
					{error}
				</p>
			</div>
		);
	}
	if (threads === null || (outbox && outbox.messages === null)) {
		return <RowsSkeleton rows={10} avatar label="Loading the conversations" />;
	}
	if (merged.length === 0) {
		return searching ? (
			<EmptyState
				icon="search"
				title="Nothing found"
				description="No mail matches that search. Try another word or clear the filters."
			/>
		) : (
			<EmptyState
				icon="mail"
				title={outbox?.empty?.title ?? empty?.title ?? "No messages here"}
				description={outbox?.empty?.description ?? empty?.description ?? "This folder has no mail yet."}
			/>
		);
	}
	const entries = merged;
	if (entries.length === 0) {
		return (
			<p className="px-4 text-[var(--ink-muted)]">
				{outbox ? "Nothing composed yet." : searching ? "Nothing matches." : "Nothing here yet."}
			</p>
		);
	}

	const { held, selectedIds } = list;
	const unsent = new Set(outbox?.messages?.map((message) => message.id) ?? []);
	// The boxes stand in for every avatar once several rows are selected, so it reads as a set being built.
	const selecting = held.size >= 2;
	const removeAction: ThreadAction = inTrash ? "deleteForever" : "trash";

	// The items are chosen in the main process from the conversation (decision
	// 59). This says which row action each one is. A right click on one of
	// several selected rows acts on all of them.
	function menuFor(thread: MailThreadSummary, ids: string[]) {
		if (ids.length > 1) {
			return contextMenuFor(
				{ kind: "mail", id: thread.id, context: inTrash ? "several-trash" : "several" },
				{
					"mark-read": () => onAction("markRead", ids),
					"mark-unread": () => onAction("markUnread", ids),
					flag: () => onAction("flag", ids),
					archive: () => onAction("archive", ids),
					move: () => onAction("move", ids),
					junk: () => onAction("junk", ids),
					delete: () => onAction("trash", ids),
					"delete-forever": () => onAction("deleteForever", ids),
				},
			);
		}
		return contextMenuFor(
			{ kind: "mail", id: thread.id, messageId: thread.messageId, ...(inTrash ? { context: "trash" as const } : {}) },
			{
				...snoozeHandlers((request) => onSnooze(thread.id, request)),
				open: () => onAction("open", ids),
				"mark-read": () => onAction("markRead", ids),
				"mark-unread": () => onAction("markUnread", ids),
				flag: () => onAction("flag", ids),
				unflag: () => onAction("unflag", ids),
				archive: () => onAction("archive", ids),
				move: () => onAction("move", ids),
				junk: () => onAction("junk", ids),
				link: () => onAction("link", ids),
				reply: () => onAction("reply", ids),
				forward: () => onAction("forward", ids),
				"keep-document": () => onAction("keep", ids),
				delete: () => onAction("trash", ids),
				"delete-forever": () => onAction("deleteForever", ids),
			},
		);
	}

	return (
		<div className="flex flex-col">
			<ul ref={swipe} className="animate-fade flex flex-col gap-px px-2">
				{sections.map((section) => (
					<Fragment key={section.key}>
						{section.label ? (
							<li aria-hidden className="px-1 pt-2 first:pt-0">
								<GroupHeader label={section.label} />
							</li>
						) : null}
						{section.items.map((entry) => {
							if (entry.kind === "outbox") {
								return (
									<OutboxRow
										key={entry.id}
										message={entry.message}
										row={list.rowProps(entry.id)}
										checked={held.has(entry.id)}
										open={entry.id === outbox?.selectedId}
										selecting={selecting}
										onToggle={list.toggle}
										targets={list.targets}
										{...(outbox?.onRetry ? { onRetry: outbox.onRetry } : {})}
										{...(outbox?.onEdit ? { onEdit: outbox.onEdit } : {})}
										{...(outbox?.onDelete ? { onDelete: outbox.onDelete } : {})}
									/>
								);
							}
							const thread = entry.thread;
							const checked = held.has(thread.id);
							// The one showing beside the list, when it is not also the selection.
							const showing = thread.id === openId && !checked;
							const unread = thread.unreadCount > 0;
							const lead = leadParticipant(thread.participants);
							// A drag that starts on a row inside the selection carries the
							// selection. Starting one outside it carries that row alone, which
							// is what every file manager does.
							// An unsent message in the selection stays behind: it is not on
							// the server, so there is no folder to drop it on.
							const dragIds = checked ? selectedIds.filter((id) => !unsent.has(id)) : [thread.id];
							return (
								<li
									key={thread.id}
									{...list.rowProps(thread.id)}
									data-draft-kind={outbox ? "thread" : undefined}
									data-row-id={thread.id}
									data-swipe-row={thread.id}
									aria-current={thread.id === openId ? "true" : undefined}
									draggable
									onDragStart={(event) => startThreadDrag(event, dragIds, thread.subject || "1 thread")}
									// Clipped while it is swiped, so the part pushed past the edge does not give the list a sideways scroll.
									className="group relative rounded-[var(--radius-md)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus)] data-[swiping=true]:overflow-x-clip"
									onContextMenu={(event) => menuFor(thread, list.targets(thread.id))(event)}
								>
									{/*
										What a swipe to the left uncovers at the row's right edge.
										Out of sight until then, and each of the three has a key
										and a menu item as well. The long red one takes the place
										of all three once letting go would move the row to the trash.
									*/}
									<div data-swipe-reveal className="invisible absolute inset-y-0 right-0 flex items-center gap-1 pr-1 pl-2">
										<span
											data-swipe-full
											aria-hidden
											className="pointer-events-none absolute top-1/2 right-1.5 flex h-8 -translate-y-[25px] items-center rounded-[var(--radius-lg)] bg-[var(--risk)] pl-4 text-[var(--paper)] opacity-0 transition-opacity duration-[var(--duration-fast)] ease-[var(--ease)]"
										>
											<Icon name="remove" size={16} />
										</span>
										<SwipeAction icon="archive" label="Archive" tone="quiet" onClick={() => onAction("archive", [thread.id])} />
										<SwipeAction
											icon="flag"
											label={thread.isFlagged ? "Unflag" : "Flag"}
											tone="warn"
											onClick={() => onAction(thread.isFlagged ? "unflag" : "flag", [thread.id])}
										/>
										<SwipeAction icon="remove" label={inTrash ? "Delete" : "Trash"} tone="risk" onClick={() => onAction(removeAction, [thread.id])} />
									</div>
									<div
										data-swipe-content
										className={[
											"relative flex min-h-16 items-center gap-3 overflow-hidden rounded-[var(--radius-md)] py-2 pr-4 pl-[22px] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)]",
											checked
												? "bg-[var(--accent-soft)]"
												: showing
													? "bg-[var(--hover)]"
													: "group-hover:bg-[var(--hover)] group-active:bg-[var(--line)]/50",
										].join(" ")}
									>
										{/*
											Unread is a small iris dot in the gutter before the avatar,
											and the heavier name. It keeps still: a mark that moves in
											the corner of the eye is one more thing asking to be dealt
											with. The gutter is there on every row, so nothing shifts
											when a message is read.
										*/}
										{unread ? (
											<span
												aria-hidden
												className="pointer-events-none absolute top-1/2 left-[7px] h-2 w-2 -translate-y-1/2 rounded-[var(--radius-full)] bg-[var(--accent)]"
											/>
										) : null}
										{/*
											The avatar doubles as the row's box: under the pointer, and on
											every row once several are selected, so the list stays free of
											boxes until somebody wants them.
										*/}
										<span className="relative z-[1] flex h-[34px] w-[34px] flex-none items-center justify-center">
											<span className={selecting ? "invisible" : "group-hover:invisible"}>
												<Avatar name={lead} size={34} src={logos[thread.participants[0]?.address ?? ""]} />
											</span>
											{/* The whole avatar is the hit area, so the box is where the face was. */}
											<label
												className={[
													"absolute inset-0 flex items-center justify-center rounded-[var(--radius-full)] transition-opacity duration-[var(--duration-fast)] ease-[var(--ease)]",
													selecting ? "opacity-100" : "opacity-0 has-[:focus-visible]:opacity-100 group-hover:opacity-100",
												].join(" ")}
											>
												<Checkbox
													checked={checked}
													onChange={(event) => list.toggle(thread.id, (event.nativeEvent as MouseEvent).shiftKey)}
													aria-label={`Select ${participantsLine(thread.participants, "Me")}`}
												/>
											</label>
										</span>
										<div className="relative z-[1] min-w-0 flex-1 text-left">
											<div className="flex items-baseline gap-2">
												<span
													className={`min-w-0 flex-1 truncate text-base ${
														unread ? "font-[var(--weight-semibold)] text-[var(--ink)]" : "font-[var(--weight-medium)] text-[var(--ink)]"
													}`}
												>
													{participantsLine(thread.participants, "Me")}
												</span>
												<span className="flex shrink-0 items-baseline gap-2">
													{thread.messageCount > 1 ? (
														<span className="tabular text-micro text-[var(--ink-muted)]">
															{thread.messageCount}
														</span>
													) : null}
													{thread.isFlagged ? (
														<span className="text-[var(--seal)]" title="Flagged">
															<Icon name="flag" size={12} />
														</span>
													) : null}
													{thread.hasAttachments ? (
														<span className="text-[var(--ink-muted)]" title="Has attachments">
															<Icon name="attachment" size={12} />
														</span>
													) : null}
													<span className="tabular text-dense text-[var(--ink-muted)]">
														{formatWhen(thread.lastMessageAt)}
													</span>
												</span>
											</div>
											<div className="mt-0.5 flex items-baseline gap-2">
												<span className="min-w-0 flex-1 truncate text-base text-[var(--ink-muted)]">
													<span className={unread ? "text-[var(--ink)]" : ""}>{thread.subject}</span>
													{thread.snippet ? ` ${thread.snippet}` : ""}
												</span>
												{/* Beside Juno's own unsent messages, the server's are told apart. */}
												{outbox ? (
													<span className="shrink-0 text-micro text-[var(--ink-muted)]">
														On the server
													</span>
												) : null}
												{thread.returned ? (
													<span className="shrink-0 rounded-[var(--radius-sm)] bg-[var(--accent-soft)] px-1.5 text-micro text-[var(--accent)]">
														Returned
													</span>
												) : null}
												{thread.clientName ? (
													<span className="shrink-0 rounded-[var(--radius-sm)] bg-[var(--sunken)] px-1.5 text-micro text-[var(--ink-muted)]">
														{thread.clientName}
													</span>
												) : null}
											</div>
											{thread.snoozedUntil ? (
												<div className="tabular mt-0.5 flex items-center gap-2 text-sm text-[var(--ink-muted)]">
													<span className="min-w-0 flex-1 truncate">Back {formatMoment(thread.snoozedUntil)}</span>
													<button
														type="button"
														onClick={(event) => {
															event.stopPropagation();
															onSnooze(thread.id, "wake");
														}}
														onDoubleClick={(event) => event.stopPropagation()}
														className="h-8 shrink-0 rounded-[var(--radius-md)] px-2 text-dense text-[var(--accent)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--accent-soft)]"
													>
														Wake now
													</button>
												</div>
											) : null}
										</div>
									</div>

								</li>
							);
						})}
					</Fragment>
				))}
			</ul>

		</div>
	);
}
