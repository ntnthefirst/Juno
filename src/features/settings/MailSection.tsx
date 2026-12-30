import { useCallback, useEffect, useState } from "react";
import type { CalendarAccount, CalendarSubscription, MailAccount, SettingsTarget } from "@shared/types";
import { Avatar } from "../../components/Avatar";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { Icon } from "../../components/Icon";
import { isMac } from "../../lib/platform";
import { PageHeader } from "./PageHeader";
import type { SettingsPage } from "./pages";
import { StatusBadge } from "../../components/StatusBadge";
import { messageOf } from "../../lib/errors";
import { providerOfAccount } from "@shared/mail-providers";
import { AddAccountFlow } from "./add-account/AddAccountFlow";
import { ProviderLogo } from "./add-account/ProviderLogo";
import { MailAccountForm } from "./MailAccountForm";
import { MailAccountPage } from "./mail-account/MailAccountPage";
import { RemovedAccounts } from "./RemovedAccounts";
import { CalendarAccountPage } from "./calendar-accounts/CalendarAccountPage";
import { CalendarAccountsSection } from "./calendar-accounts/CalendarAccountsSection";
import { ConnectCalendarPage } from "./calendar-accounts/ConnectCalendarPage";
import { CalendarSubscriptionPage } from "./calendar-subscriptions/CalendarSubscriptionPage";
import { CalendarSubscriptionsSection } from "./calendar-subscriptions/CalendarSubscriptionsSection";
import { Section, SectionError } from "./Section";
import { PAGE_PADDING } from "./section-layout";
import { RowsSkeleton } from "../../components/RowsSkeleton";

type MailSectionProps = {
	onSaved: (message: string) => void;
	/** The page whose title is drawn here, because the account form replaces the whole page, header included. */
	page: SettingsPage;
	/** Where another screen sent this page: Add account, Add calendar, or a new rule on one account. Others are ignored. */
	target?: { value: SettingsTarget; nonce: number } | null;
};

export function MailSection({ onSaved, page, target = null }: MailSectionProps) {
	const [accounts, setAccounts] = useState<MailAccount[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [form, setForm] = useState<{ account: MailAccount | null } | null>(null);
	// The account being signed in to Microsoft again, while the browser is open.
	const [signingIn, setSigningIn] = useState<string | null>(null);
	const [removing, setRemoving] = useState<MailAccount | null>(null);
	// The account whose page is open: details, rules, history and folders.
	const [opened, setOpened] = useState<string | null>(null);
	// Bumped when an account is removed, so the removed list fetches again.
	const [removedVersion, setRemovedVersion] = useState(0);
	// The Add calendar page, or one subscription's, which takes the whole pane like the account form.
	const [calendarPage, setCalendarPage] = useState<{ subscription: CalendarSubscription | null } | null>(null);
	const [calendarsVersion, setCalendarsVersion] = useState(0);
	// Connecting a calendar account, or one account's page.
	const [accountPage, setAccountPage] = useState<{ account: CalendarAccount | null } | null>(null);
	// A new rule asked for from outside, handed to the account page it opens.
	const [ruleStart, setRuleStart] = useState(0);
	// A target is acted on once, while rendering, so the page it asks for paints
	// on the same frame rather than after an effect.
	const [seenTarget, setSeenTarget] = useState(0);
	if (target && target.nonce !== seenTarget) {
		setSeenTarget(target.nonce);
		if (target.value.kind === "add-account") {
			setCalendarPage(null);
			setOpened(null);
			setForm({ account: null });
		} else if (target.value.kind === "add-calendar") {
			setForm(null);
			setOpened(null);
			setCalendarPage({ subscription: null });
		} else if (target.value.kind === "new-rule") {
			setForm(null);
			setCalendarPage(null);
			setOpened(target.value.accountId);
			setRuleStart(target.nonce);
		}
	}

	const refresh = useCallback(() => {
		window.juno.mail.accounts
			.list()
			.then(setAccounts)
			.catch((cause: unknown) => setError(messageOf(cause)));
	}, []);

	useEffect(() => {
		let cancelled = false;
		window.juno.mail.accounts
			.list()
			.then((rows) => {
				if (!cancelled) setAccounts(rows);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, []);

	async function remove() {
		if (!removing) return;
		const account = removing;
		setRemoving(null);
		try {
			await window.juno.mail.accounts.remove(account.id);
			onSaved(`${account.label} removed.`);
			refresh();
			setRemovedVersion((version) => version + 1);
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
	}

	async function signInAgain(account: MailAccount) {
		setSigningIn(account.id);
		setError(null);
		try {
			await window.juno.mail.accounts.signInAgain(account.id);
			onSaved(`${account.label} signed in again.`);
			refresh();
		} catch (cause: unknown) {
			setError(messageOf(cause));
		} finally {
			setSigningIn(null);
		}
	}

	async function toggleSync(account: MailAccount) {
		try {
			await window.juno.mail.accounts.update(account.id, { syncEnabled: !account.syncEnabled });
			refresh();
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
	}

	if (accountPage) {
		const done = (message: string) => {
			setAccountPage(null);
			setCalendarsVersion((version) => version + 1);
			onSaved(message);
		};
		const close = () => {
			setAccountPage(null);
			setCalendarsVersion((version) => version + 1);
		};
		return accountPage.account ? (
			<CalendarAccountPage account={accountPage.account} onClose={close} onSaved={done} />
		) : (
			<ConnectCalendarPage onClose={close} onSaved={done} />
		);
	}

	if (calendarPage) {
		return (
			<CalendarSubscriptionPage
				subscription={calendarPage.subscription}
				onClose={() => setCalendarPage(null)}
				onSaved={(message) => {
					setCalendarPage(null);
					setCalendarsVersion((version) => version + 1);
					onSaved(message);
				}}
			/>
		);
	}

	const openedAccount = opened ? accounts?.find((account) => account.id === opened) : undefined;
	if (openedAccount && !form) {
		return (
			<MailAccountPage
				account={openedAccount}
				onBack={() => setOpened(null)}
				onEdit={() => setForm({ account: openedAccount })}
				onSaved={onSaved}
				onChanged={refresh}
				startNewRule={ruleStart}
			/>
		);
	}

	// Adding an account is a sequence, so it takes the settings pane rather
	// than stacking a dialog inside a window that is already a fixed size.
	if (form && !form.account) {
		return (
			<AddAccountFlow
				onClose={() => {
					setForm(null);
					refresh();
				}}
				onSaved={(saved) => {
					setForm(null);
					onSaved(`${saved.label} added.`);
					refresh();
				}}
			/>
		);
	}

	if (form) {
		return (
			<MailAccountForm
				account={form.account}
				onClose={() => setForm(null)}
				onSaved={(saved) => {
					setForm(null);
					onSaved(`${saved.label} saved.`);
					refresh();
				}}
			/>
		);
	}

	// The list keeps its own padding, because the form above reaches the edges.
	return (
		<div className={PAGE_PADDING}>
			<PageHeader
				page={page}
				action={
					<Button variant="primary" size="dense" onClick={() => setForm({ account: null })}>
						<Icon name="add" size={14} />
						Add account
					</Button>
				}
			/>
			{/* Wrapped, so the first section is the first child and drops its rule. */}
			<div>
				<Section
					title="Accounts"
					anchor="mail-accounts"
					lead
					description={`Passwords are stored by ${isMac ? "macOS" : "Windows"} and never shown again. Open an account for its folders, its rules and what they did.`}
				>
					{accounts === null ? (
						<RowsSkeleton rows={2} />
					) : accounts.length === 0 ? (
						<p className="text-[var(--ink-muted)]">No accounts yet.</p>
					) : (
						<ul className="flex flex-col gap-3">
							{accounts.map((account) => {
								const status = accountStatus(account);
								const provider = providerOfAccount(account);
								return (
									<li
										key={account.id}
										className="flex items-center gap-3 rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] px-5 py-3.5"
									>
										{account.pictureUrl ? (
											<Avatar name={account.label} src={account.pictureUrl} size={32} />
										) : (
											<ProviderLogo provider={provider} name={provider ? null : account.email} />
										)}
										<button
											type="button"
											aria-label={`Open ${account.label}`}
											data-account={account.id}
											onClick={() => setOpened(account.id)}
											className="min-w-0 flex-1 rounded-[var(--radius-md)] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
										>
											<span className="block truncate text-base font-[var(--weight-medium)]">
												{account.email}
											</span>
											{provider ? (
												<span className="mt-0.5 block truncate text-sm text-[var(--ink-muted)]">
													{provider.name} · mail
												</span>
											) : (
												<span className="mt-0.5 block truncate font-mono text-sm text-[var(--ink-muted)]">
													{account.imapHost}:{account.imapPort}
													{account.smtpHost ? ` · ${account.smtpHost}:${account.smtpPort}` : " · read only"}
												</span>
											)}
											{account.lastSyncError ? (
												<span className="mt-0.5 block truncate text-sm text-[var(--risk)]">
													{account.lastSyncError}
												</span>
											) : null}
										</button>
										{/* The button says it when Microsoft wants a sign-in, so the badge would repeat it. */}
										{account.needsSignIn ? null : <StatusBadge label={status.label} tone={status.tone} />}
										{account.needsSignIn ? (
											<Button
												size="dense"
												variant="primary"
												disabled={signingIn !== null}
												onClick={() => void signInAgain(account)}
											>
												{signingIn === account.id ? "Waiting for the browser" : "Sign in again"}
											</Button>
										) : null}
										<Button size="dense" onClick={() => void toggleSync(account)}>
											{account.syncEnabled ? "Pause" : "Resume"}
										</Button>
										<Button size="dense" onClick={() => setForm({ account })}>
											Edit
										</Button>
										<Button size="dense" variant="danger" onClick={() => setRemoving(account)}>
											Remove
										</Button>
									</li>
								);
							})}
						</ul>
					)}
					<SectionError message={error} />

					{removing ? (
						<Dialog title="Remove account" onClose={() => setRemoving(null)} width="narrow">
							<p className="mt-4 text-[var(--ink-muted)]">
								Remove {removing.label} and forget its password? The mail already on this machine
								stays. Nothing changes on the server.
							</p>
							<div className="mt-6 flex justify-end gap-2">
								<Button onClick={() => setRemoving(null)}>Cancel</Button>
								<Button variant="danger" onClick={() => void remove()}>
									Remove
								</Button>
							</div>
						</Dialog>
					) : null}
				</Section>
				<CalendarAccountsSection refreshKey={calendarsVersion} onOpen={(account) => setAccountPage({ account })} />
				<CalendarSubscriptionsSection
					refreshKey={calendarsVersion}
					onOpen={(subscription) => setCalendarPage({ subscription })}
				/>
				<RemovedAccounts refreshKey={removedVersion} onDone={onSaved} />
			</div>
		</div>
	);
}

/** What the badge on an account row says, from what the last sync left behind. */
function accountStatus(account: MailAccount): { label: string; tone: string } {
	if (account.needsSignIn) return { label: "Sign in again", tone: "warn" };
	if (account.lastSyncError) {
		return /password|auth|credential|login/i.test(account.lastSyncError)
			? { label: "Password rejected", tone: "risk" }
			: { label: "Sync failed", tone: "risk" };
	}
	if (!account.hasCredential) return { label: "No password", tone: "warn" };
	if (!account.syncEnabled) return { label: "Paused", tone: "neutral" };
	if (account.lastSyncAt) return { label: `Synced ${formatClock(account.lastSyncAt)}`, tone: "ok" };
	return { label: "Not synced yet", tone: "neutral" };
}

function formatClock(iso: string): string {
	return new Intl.DateTimeFormat("nl-BE", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}
