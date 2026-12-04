import { useEffect, useRef, useState } from "react";
import type { MailAccount, MailSyncStatus } from "@shared/types";
import { Icon } from "../components/Icon";
import { messageOf } from "../lib/errors";
import { accountHealth, mailLink } from "./account-health";
import { StatusDot } from "./StatusDot";
import { StatusItem } from "./StatusItem";
import { TitleMenu } from "./TitleMenu";

type AccountsStatusProps = {
	/** A tiny window keeps only the dot, and a failure's words. */
	showLabel: boolean;
};

const PANEL_WIDTH = 320;
/** How often "2 min ago" is redrawn while nothing else changes. */
const TICK_MS = 30_000;

/**
 * Mail's one item at the left of the status bar (decision 92): a green dot
 * and "Online", a grey one and "Offline" without a connection, a pulse while
 * an account syncs and a red dot with what went wrong when one failed. When
 * each account last synced is not said in the bar. Clicking the item rises a
 * panel with every account, how it is doing, Sync now for each and the way to
 * their settings. Nothing is drawn without an account.
 */
export function AccountsStatus({ showLabel }: AccountsStatusProps) {
	const [accounts, setAccounts] = useState<MailAccount[]>([]);
	const [sync, setSync] = useState<Record<string, MailSyncStatus>>({});
	const [online, setOnline] = useState(() => navigator.onLine);
	const [now, setNow] = useState(() => Date.now());
	const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const button = useRef<HTMLButtonElement>(null);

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
		const connection = () => setOnline(navigator.onLine);
		window.addEventListener("online", connection);
		window.addEventListener("offline", connection);
		return () => {
			cancelled = true;
			offSync();
			offChild();
			window.clearInterval(tick);
			window.removeEventListener("online", connection);
			window.removeEventListener("offline", connection);
		};
	}, []);

	if (accounts.length === 0) return null;

	function toggle() {
		setError(null);
		if (open) return setOpen(null);
		const box = button.current?.getBoundingClientRect();
		if (box) setOpen({ x: box.left, y: box.top - 4 });
	}

	const rows = accounts.map((account) => ({ account, health: accountHealth(account, sync[account.id], now) }));
	const link = mailLink(
		rows.map((row) => row.health),
		online,
	);

	return (
		<>
			<StatusItem
				navId="mail-status"
				dot={link.tone}
				busy={link.busy}
				label={link.label}
				detail={link.detail}
				detailTone="risk"
				showLabel={showLabel}
				ariaLabel={link.detail ? `Mail, ${link.label.toLowerCase()}, ${link.detail}` : `Mail, ${link.label.toLowerCase()}`}
				expanded={open !== null}
				onClick={toggle}
				buttonRef={button}
			/>
			{open ? (
				<TitleMenu
					at={open}
					above
					label="Mail accounts"
					width={PANEL_WIDTH}
					onClose={() => setOpen(null)}
					footer={{ label: "Mail account settings", onSelect: () => void window.juno.window.openSettings("mail") }}
				>
					{online ? null : (
						<p className="px-2.5 pt-2 pb-1 text-sm text-[var(--ink-muted)]">
							This computer is offline. Mail syncs again when the connection is back.
						</p>
					)}
					<ul className="flex flex-col">
						{rows.map(({ account, health }) => {
							const name = account.label || account.email;
							const syncNow = () => {
								setError(null);
								void window.juno.mail.sync.run(account.id).catch((cause: unknown) => setError(messageOf(cause)));
							};
							return (
								<li key={account.id} className="flex flex-col px-2.5">
									{/* A double click on the account syncs it, as it does on its heading in Mail. The button is the way that is always there. */}
									<div
										className="flex items-center gap-2"
										style={{ minHeight: "var(--row-height)" }}
										onDoubleClick={health.busy ? undefined : syncNow}
									>
										<StatusDot tone={health.tone} busy={health.busy} />
										<span className="min-w-0 flex-1 truncate text-dense text-[var(--ink)]" title={account.email}>
											{name}
										</span>
										<span className={["tabular flex-none text-sm", health.tone === "risk" ? "text-[var(--risk)]" : "text-[var(--ink-muted)]"].join(" ")}>
											{health.short}
										</span>
										<button
											type="button"
											aria-label={`Sync ${name} now`}
											title="Sync now"
											disabled={health.busy}
											onClick={syncNow}
											className="-mr-1.5 flex h-8 w-8 flex-none items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-muted)] transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] hover:text-[var(--ink)] active:scale-90 disabled:hover:bg-transparent"
										>
											<Icon name="sync" size={14} className={health.busy ? "animate-spin" : undefined} />
										</button>
									</div>
									{health.tone === "risk" ? <p className="pb-2 pl-3.5 text-sm text-[var(--risk)]">{health.long}</p> : null}
								</li>
							);
						})}
					</ul>
					{error ? <p className="px-2.5 py-2 text-sm text-[var(--risk)]">{error}</p> : null}
				</TitleMenu>
			) : null}
		</>
	);
}
