import { useEffect, useState } from "react";
import type { CalendarAccount } from "@shared/types";
import { Button } from "../../../components/Button";
import { Icon } from "../../../components/Icon";
import { IconButton } from "../../../components/IconButton";
import { RowsSkeleton } from "../../../components/RowsSkeleton";
import { CALENDAR_TONES } from "../../../lib/calendar-colours";
import { updatedLabel } from "../../../lib/calendar-subscriptions";
import { messageOf } from "../../../lib/errors";
import { SectionError } from "../Section";

type CalendarAccountsSectionProps = {
	/** Opens the connect page (null), or the page of one account. */
	onOpen: (account: CalendarAccount | null) => void;
	/** Bumped by the page behind it when something changed, so the list reads again. */
	refreshKey: number;
};

/** Calendar accounts Juno syncs both ways, above the read-only subscriptions. */
export function CalendarAccountsSection({ onOpen, refreshKey }: CalendarAccountsSectionProps) {
	const [rows, setRows] = useState<CalendarAccount[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [syncing, setSyncing] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		const load = () => {
			window.juno.calendar.accounts
				.list()
				.then((list) => {
					if (!cancelled) setRows(list);
				})
				.catch((cause: unknown) => {
					if (!cancelled) setError(messageOf(cause));
				});
		};
		load();
		const unsubscribe = window.juno.calendar.accounts.onChange(load);
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [refreshKey]);

	async function syncNow(account: CalendarAccount) {
		setSyncing(account.id);
		setError(null);
		try {
			await window.juno.calendar.accounts.sync(account.id);
		} catch (cause: unknown) {
			setError(messageOf(cause));
		} finally {
			setSyncing(null);
		}
	}

	return (
		<section data-setting="calendar-accounts" className="mt-4 pt-2">
			<div className="flex items-center justify-between gap-3">
				<div className="min-w-0">
					<h2 className="text-h3">Calendar accounts</h2>
					<p className="mt-0.5 text-sm text-[var(--ink-muted)]">
						Calendars kept the same here and on their server, both ways.
					</p>
				</div>
				<Button variant="quiet" size="dense" onClick={() => onOpen(null)}>
					<Icon name="add" size={14} />
					Connect a calendar account
				</Button>
			</div>

			<div className="mt-4">
				{rows === null ? (
					error ? null : <RowsSkeleton rows={1} />
				) : rows.length === 0 ? (
					<p className="text-[var(--ink-muted)]">No calendar accounts yet.</p>
				) : (
					<ul className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)]">
						{rows.map((account) => {
							const synced = account.calendars.filter((calendar) => calendar.synced);
							return (
								<li
									key={account.id}
									className="flex min-h-[52px] items-center gap-2.5 border-b border-[var(--line)] py-1.5 pl-3.5 pr-2 last:border-b-0"
								>
									<span aria-hidden className="flex flex-none gap-1">
										{synced.slice(0, 3).map((calendar) => (
											<span
												key={calendar.id}
												className={`h-2.5 w-2.5 rounded-[var(--radius-full)] ${CALENDAR_TONES[calendar.colour].dot}`}
											/>
										))}
									</span>
									<div className="min-w-0 flex-1">
										<p className="truncate text-base font-[var(--weight-medium)] text-[var(--ink)]">
											{account.username}
										</p>
										<p className="tabular truncate text-sm text-[var(--ink-muted)]">
											{[
												account.host,
												synced.map((calendar) => calendar.name).join(", ") || "no calendar ticked",
												syncing === account.id ? "syncing" : updatedLabel(account.lastSyncedAt),
											].join(" · ")}
										</p>
										{account.lastError ? (
											<p data-selectable className="text-sm text-[var(--risk)]">
												{account.lastError}
											</p>
										) : null}
									</div>
									<IconButton
										icon="sync"
										label={`Sync ${account.username} now`}
										size="dense"
										disabled={syncing === account.id}
										onClick={() => void syncNow(account)}
									/>
									<Button variant="quiet" size="dense" onClick={() => onOpen(account)}>
										Edit
									</Button>
								</li>
							);
						})}
					</ul>
				)}
				<SectionError message={error} />
			</div>
		</section>
	);
}
