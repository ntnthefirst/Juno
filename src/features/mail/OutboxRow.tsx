import type { MailOutboxMessage } from "@shared/types";
import { Avatar } from "../../components/Avatar";
import { Checkbox } from "../../components/Checkbox";
import { contextMenuFor } from "../../lib/native-menu";
import type { ListRowProps } from "../../lib/use-list-selection";
import { formatMoment } from "@shared/mail-times";
import { formatWhen } from "./format";
import { STATE_LABELS, STATE_TONES } from "./outbox-format";

type OutboxRowProps = {
	message: MailOutboxMessage;
	/** What a press, a click and a double click do, from the list's selection. */
	row: ListRowProps;
	/** In the list's selection. */
	checked: boolean;
	/** Showing beside the list. */
	open: boolean;
	/** Several rows are selected, so every row shows its box. */
	selecting: boolean;
	/** The box: adds or takes away this row, and with Shift the run to it. */
	onToggle: (id: string, range: boolean) => void;
	/** What a right click acts on: the selection when the row is in it, else the row alone. */
	targets: (id: string) => string[];
	/** Sends a failed message again. */
	onRetry?: (id: string) => void;
	/** Opens the message in the editor, taking it back to a draft first when it is waiting or failed. */
	onEdit?: (id: string) => void;
	/** Asks to delete what the menu was opened on. */
	onDelete?: (ids: string[]) => void;
};

/**
 * One message Juno has not sent yet, in Drafts or Outbox. It carries its state
 * as a badge, and selects as a conversation does: a click selects it and shows
 * it beside the list, a double click or Enter opens it in the editor, Ctrl and
 * Shift build a selection, and the avatar turns into a box under the pointer.
 */
export function OutboxRow({ message, row, checked, open, selecting, onToggle, targets, onRetry, onEdit, onDelete }: OutboxRowProps) {
	const lead = message.to[0]?.name || message.to[0]?.address || "Nobody yet";
	const showing = open && !checked;

	// The platform's menu for an unsent message (decision 59). A right click on
	// one of several selected rows acts on all of them.
	function onContextMenu(event: React.MouseEvent<HTMLElement>) {
		const ids = targets(message.id);
		const menu =
			ids.length > 1
				? contextMenuFor({ kind: "outbox", id: message.id, context: "several" }, { delete: () => onDelete?.(ids) })
				: contextMenuFor(
						{ kind: "outbox", id: message.id },
						{
							open: () => undefined,
							retry: () => onRetry?.(message.id),
							edit: () => onEdit?.(message.id),
							delete: () => onDelete?.(ids),
						},
					);
		menu(event);
	}

	return (
		<li
			{...row}
			data-draft-kind="outbox"
			data-row-id={message.id}
			aria-current={open ? "true" : undefined}
			className="group relative rounded-[var(--radius-md)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus)]"
			onContextMenu={onContextMenu}
		>
			<div
				className={[
					"relative flex min-h-16 items-center gap-3 overflow-hidden rounded-[var(--radius-md)] py-2 pr-4 pl-[22px] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)]",
					checked
						? "bg-[var(--accent-soft)]"
						: showing
							? "bg-[var(--hover)]"
							: "group-hover:bg-[var(--hover)] group-active:bg-[var(--line)]/50",
				].join(" ")}
			>
				{/* The avatar doubles as the row's box, as it does on a conversation. */}
				<span className="relative z-[1] flex h-[34px] w-[34px] flex-none items-center justify-center">
					<span className={selecting ? "invisible" : "group-hover:invisible"}>
						<Avatar name={lead} size={34} />
					</span>
					<label
						className={[
							"absolute inset-0 flex items-center justify-center rounded-[var(--radius-full)] transition-opacity duration-[var(--duration-fast)] ease-[var(--ease)]",
							selecting ? "opacity-100" : "opacity-0 has-[:focus-visible]:opacity-100 group-hover:opacity-100",
						].join(" ")}
					>
						<Checkbox
							checked={checked}
							onChange={(event) => onToggle(message.id, (event.nativeEvent as MouseEvent).shiftKey)}
							aria-label={`Select ${message.subject || "(no subject)"}`}
						/>
					</label>
				</span>
				<div className="relative z-[1] min-w-0 flex-1 text-left">
					<div className="flex items-baseline gap-2">
						<span className="min-w-0 flex-1 truncate text-base font-[var(--weight-medium)] text-[var(--ink)]">
							{message.to.map((a) => a.name || a.address).join(", ") || "(nobody yet)"}
						</span>
						<span className="tabular shrink-0 text-dense text-[var(--ink-muted)]">
							{formatWhen(message.sentAt ?? message.updatedAt)}
						</span>
					</div>
					<div className="mt-0.5 flex items-baseline gap-2">
						<span className="min-w-0 flex-1 truncate text-base text-[var(--ink-muted)]">
							{message.subject || "(no subject)"}
						</span>
						{/* Quiet on purpose: it says which editor the row opens in, not a state. */}
						{message.styled ? (
							<span
								data-styled-badge
								className="shrink-0 rounded-[var(--radius-sm)] border border-[var(--line)] px-1.5 text-micro text-[var(--ink-muted)]"
							>
								Styled
							</span>
						) : null}
						<span className={`shrink-0 rounded-[var(--radius-sm)] px-1.5 text-micro ${STATE_TONES[message.state]}`}>
							{STATE_LABELS[message.state]}
						</span>
					</div>
					{message.state === "queued" && message.sendAfter ? (
						<div className="tabular mt-0.5 truncate text-sm text-[var(--ink-muted)]">Sends {formatMoment(message.sendAfter)}</div>
					) : null}
					{message.lastError ? (
						<div className="mt-0.5 truncate text-sm text-[var(--risk)]">{message.lastError}</div>
					) : null}
				</div>
			</div>
		</li>
	);
}
