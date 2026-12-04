import { useEffect, useRef, useState } from "react";
import type { MailAccount, MailSyncStatus } from "@shared/types";
import { Button } from "../components/Button";
import { messageOf } from "../lib/errors";
import { accountHealth } from "./account-health";
import { StatusItem } from "./StatusItem";
import { TitleMenu } from "./TitleMenu";

type AccountsStatusProps = {
	/** Narrower windows drop "synced 2 min ago" and keep the dot and the name. */
	showDetail: boolean;
	/** A tiny window keeps only the dots. */
	showLabel: boolean;
};

const PANEL_WIDTH = 300;
/** How often "2 min ago" is redrawn while nothing else changes. */
const TICK_MS = 30_000;

/**
 * Each mail account's sync, one item per account, at the left of the status
 * bar (decision 92): a green dot and "synced 2 min ago", a pulsing one while
 * it syncs, a red one and what went wrong when it failed. Clicking one rises
 * a panel with the account, the whole error, Sync now and the way to its
 * settings. Nothing is drawn without an account.
 */
export function AccountsStatus({ showDetail, showLabel }: AccountsStatusProps) {
	const [accounts, setAccounts] = useState<MailAccount[]>([]);
	const [sync, setSync] = useState<Record<string, MailSyncStatus>>({});
	const [now, setNow] = useState(() => Date.now());
	const [open, setOpen] = useState<{ id: string; x: number; y: number } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const buttons = useRef(new Map<string, HTMLButtonElement>());

	useEffect(() => {
		let cancelled = false;
		const read = () => {
			void window.juno.mail.accounts
				.list()
				.then((list) => {
					if (!cancelled) setAccounts(list);
				})
				.catch(() => undefined);
		};
		read();
		void window.juno.mail.sync
			.status()
			.then((list) => {
				if (!cancelled) setSync(Object.fromEntries(list.map((s) => [s.accountId, s])));
			})
			.catch(() => undefined);
		const offSync = window.juno.mail.sync.onChange((status) => {
			setSync((current) => ({ ...current, [status.accountId]: status }));
			// A run that ended moved the account's last sync, and may have added or failed one.
			if (status.phase === "done" || status.phase === "failed") read();
		});
		// An account added or removed in Settings arrives here when the window comes back.
		const offChild = window.juno.window.onChildClosed(read);
		const tick = window.setInterval(() => setNow(Date.now()), TICK_MS);
		return () => {
			cancelled = true;
			offSync();
			offChild();
			window.clearInterval(tick);
		};
	}, []);

	if (accounts.length === 0) return null;

	function toggle(id: string) {
		setError(null);
		if (open?.id === id) return setOpen(null);
		const box = buttons.current.get(id)?.getBoundingClientRect();
		if (box) setOpen({ id, x: box.left, y: box.top - 4 });
	}

	const shown = open ? accounts.find((account) => account.id === open.id) : undefined;
	const shownHealth = shown ? accountHealth(shown, sync[shown.id], now) : null;

	return (
		<>
			{accounts.map((account) => {
				const health = accountHealth(account, sync[account.id], now);
				const name = account.label || account.email;
				return (
					<StatusItem
						key={account.id}
						dot={health.tone}
						busy={health.busy}
						label={name}
						detail={health.short}
						detailTone={health.tone === "risk" ? "risk" : "muted"}
						showDetail={showDetail || health.tone === "risk"}
						showLabel={showLabel}
						ariaLabel={`${name}, ${health.short}`}
						expanded={open?.id === account.id}
						onClick={() => toggle(account.id)}
						buttonRef={(element) => {
							if (element) buttons.current.set(account.id, element);
							else buttons.current.delete(account.id);
						}}
					/>
				);
			})}
			{open && shown && shownHealth ? (
				<TitleMenu
					at={open}
					above
					label={shown.label || shown.email}
					width={PANEL_WIDTH}
					onClose={() => setOpen(null)}
					footer={{ label: "Mail account settings", onSelect: () => void window.juno.window.openSettings("mail") }}
				>
					<div className="flex flex-col gap-2 px-2.5 py-2">
						<div className="min-w-0">
							<p className="truncate text-base font-[var(--weight-medium)] text-[var(--ink)]">{shown.label || shown.email}</p>
							<p className="truncate text-sm text-[var(--ink-muted)]">{shown.email}</p>
						</div>
						<p className={["text-sm", shownHealth.tone === "risk" ? "text-[var(--risk)]" : "text-[var(--ink-muted)]"].join(" ")}>
							{shownHealth.long}
						</p>
						{error ? <p className="text-sm text-[var(--risk)]">{error}</p> : null}
						<div className="flex justify-end">
							<Button
								size="dense"
								disabled={shownHealth.busy}
								onClick={() => {
									setError(null);
									void window.juno.mail.sync.run(shown.id).catch((cause: unknown) => setError(messageOf(cause)));
								}}
							>
								{shownHealth.busy ? "Syncing..." : "Sync now"}
							</Button>
						</div>
					</div>
				</TitleMenu>
			) : null}
		</>
	);
}

