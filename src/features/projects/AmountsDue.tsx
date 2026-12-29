import { useCallback, useEffect, useState } from "react";
import type { AmountDue, PaymentTone } from "@shared/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { Icon } from "../../components/Icon";
import { MenuButton } from "../../components/Menu";
import { RowsSkeleton } from "../../components/RowsSkeleton";
import { messageOf } from "../../lib/errors";
import { offerDraft } from "../../lib/open-draft";
import { requestOpen } from "../../lib/open-entity";
import { AmountDueBadge } from "./AmountDueBadge";
import { AmountDueEditor } from "./AmountDueEditor";
import { formatDate, formatMoney } from "./format";

type AmountsDueProps = {
	projectId: string;
	/** A project for nobody owes nothing, so the section stays away unless something is already noted. */
	hasClient: boolean;
	/** Bumped by the page when something it did changes the record. */
	version: number;
	onNotice: (message: string) => void;
};

const TONES: { id: PaymentTone; label: string }[] = [
	{ id: "friendly", label: "Friendly" },
	{ id: "firm", label: "Firm" },
	{ id: "final", label: "Final" },
];

/** What the client still owes on this project, and the way to ask for it. */
export function AmountsDue({ projectId, hasClient, version, onNotice }: AmountsDueProps) {
	const [rows, setRows] = useState<AmountDue[] | null>(null);
	const [local, setLocal] = useState(0);
	/** The id being edited, or "new". */
	const [editing, setEditing] = useState<string | null>(null);
	const [removing, setRemoving] = useState<AmountDue | null>(null);

	useEffect(() => {
		let cancelled = false;
		window.juno.projects.amountsDue
			.list(projectId)
			.then((list) => {
				if (!cancelled) setRows(list);
			})
			.catch((cause: unknown) => onNotice(messageOf(cause)));
		return () => {
			cancelled = true;
		};
	}, [projectId, version, local, onNotice]);

	const reload = useCallback(() => setLocal((value) => value + 1), []);

	async function act(action: () => Promise<unknown>) {
		try {
			await action();
			reload();
		} catch (cause: unknown) {
			onNotice(messageOf(cause));
		}
	}

	async function draft(amount: AmountDue, tone: PaymentTone) {
		try {
			const message = await window.juno.projects.amountsDue.draftReminder(amount.id, { tone });
			// The composer on the Mail screen opens it, and the person sends it.
			offerDraft(message);
			requestOpen({ kind: "screen", screen: "mail" });
			reload();
		} catch (cause: unknown) {
			onNotice(messageOf(cause));
		}
	}

	if (!hasClient && (rows === null || rows.length === 0)) return null;

	const done = () => {
		setEditing(null);
		reload();
	};

	return (
		<section aria-label="Amounts due">
			<div className="mb-2 flex items-center justify-between gap-4">
				<h2 className="text-h3">Amounts due</h2>
				{hasClient ? (
					<Button size="dense" onClick={() => setEditing("new")}>
						<Icon name="add" />
						Add amount
					</Button>
				) : null}
			</div>

			{rows === null ? (
				<RowsSkeleton rows={2} />
			) : rows.length === 0 && editing !== "new" ? (
				<p className="text-sm text-[var(--ink-muted)]">
					Nothing noted. Write down what the client still owes, and draft a reminder when it is late.
				</p>
			) : (
				<ul className="flex flex-col">
					{rows.map((amount) =>
						editing === amount.id ? (
							<AmountDueEditor
								key={amount.id}
								projectId={projectId}
								amount={amount}
								onCancel={() => setEditing(null)}
								onSaved={done}
							/>
						) : (
							<li
								key={amount.id}
								className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--line)] px-2"
								style={{ minHeight: "var(--row-height)" }}
							>
								<span className="min-w-0 flex-1 truncate text-dense" data-selectable>
									{amount.label ?? <span className="text-[var(--ink-muted)]">Amount due</span>}
									{amount.remindedAt ? (
										<span className="tabular ml-2 text-sm text-[var(--ink-muted)]">
											Reminder drafted {formatDate(amount.remindedAt.slice(0, 10))}
										</span>
									) : null}
								</span>
								<span className="tabular w-28 flex-none text-right text-dense font-[var(--weight-medium)]">
									{formatMoney(amount.amountCents, amount.currency)}
								</span>
								<span className="tabular w-60 flex-none whitespace-nowrap text-sm text-[var(--ink-muted)]">
									Due {formatDate(amount.dueOn)}
									{amount.daysLate > 0 ? `, ${amount.daysLate} ${amount.daysLate === 1 ? "day" : "days"} late` : ""}
								</span>
								<span className="flex w-20 flex-none justify-start">
									<AmountDueBadge state={amount.state} />
								</span>
								<span className="flex flex-none items-center justify-end gap-1">
									{amount.state === "paid" ? (
										<Button size="dense" onClick={() => void act(() => window.juno.projects.amountsDue.reopen(amount.id))}>
											Reopen
										</Button>
									) : (
										<>
											<Button size="dense" onClick={() => void act(() => window.juno.projects.amountsDue.markPaid(amount.id))}>
												Mark paid
											</Button>
											<MenuButton
												ariaLabel={`Draft a reminder for ${amount.label ?? "this amount"}`}
												label="Draft a reminder"
												icon="mail"
												items={TONES.map((tone) => ({
													id: tone.id,
													label: tone.label,
													onSelect: () => void draft(amount, tone.id),
												}))}
											/>
										</>
									)}
									<MenuButton
										ariaLabel={`Actions for ${amount.label ?? "this amount"}`}
										items={[
											{ id: "edit", label: "Edit", icon: "edit", onSelect: () => setEditing(amount.id) },
											{
												id: "delete",
												label: "Delete",
												icon: "remove",
												danger: true,
												separatorBefore: true,
												onSelect: () => setRemoving(amount),
											},
										]}
									/>
								</span>
							</li>
						),
					)}
					{editing === "new" ? (
						<AmountDueEditor projectId={projectId} amount={null} onCancel={() => setEditing(null)} onSaved={done} />
					) : null}
				</ul>
			)}

			{removing ? (
				<Dialog
					title="Delete this amount?"
					width="narrow"
					onClose={() => setRemoving(null)}
					actions={
						<>
							<Button onClick={() => setRemoving(null)}>Cancel</Button>
							<Button
								variant="danger"
								onClick={() => {
									const { id } = removing;
									setRemoving(null);
									void act(() => window.juno.projects.amountsDue.remove(id));
								}}
							>
								Delete
							</Button>
						</>
					}
				>
					<p className="tabular text-base text-[var(--ink-muted)]">
						{formatMoney(removing.amountCents, removing.currency)} due {formatDate(removing.dueOn)} is taken off the project.
					</p>
				</Dialog>
			) : null}
		</section>
	);
}
