import type { MailAccount, MailSyncStatus } from "@shared/types";
import { timeAgo } from "../features/agent/format";
import type { StatusTone } from "./StatusItem";

export type AccountHealth = {
	tone: StatusTone;
	/** A sync is running. */
	busy: boolean;
	/** A few words for the account's row in the panel: "synced 2 min ago", "sign-in failed". */
	short: string;
	/** The panel's sentence, with the server's own words when it failed. */
	long: string;
};

/** Words a server uses when it refused the name or the password, rather than failing to answer. */
const SIGN_IN = /auth|password|credential|login|log in|sign[- ]?in|invalid user|token/i;

/**
 * How one mail account is doing, for its row in the status bar's panel
 * (decision 92). A run under way wins, then a missing password, then the last
 * failure, then the last time it finished. Kept apart from the panel so it
 * can be tested without a window.
 */
export function accountHealth(account: MailAccount, sync: MailSyncStatus | undefined, nowMs: number): AccountHealth {
	const running = sync !== undefined && sync.phase !== "idle" && sync.phase !== "done" && sync.phase !== "failed";
	if (running) {
		return { tone: "accent", busy: true, short: "syncing", long: "Syncing now." };
	}
	if (account.needsSignIn) {
		return {
			tone: "risk",
			busy: false,
			short: "sign-in failed",
			long: "Microsoft asked for the sign-in again. Sign in from Mail account settings.",
		};
	}
	if (!account.hasCredential) {
		return {
			tone: "risk",
			busy: false,
			short: "sign-in needed",
			long: "Juno has no password or sign-in for this account. Add it in Mail account settings.",
		};
	}
	const failure = sync?.phase === "failed" ? (sync.error ?? account.lastSyncError) : account.lastSyncError;
	if (failure) {
		const signIn = SIGN_IN.test(failure);
		return {
			tone: "risk",
			busy: false,
			short: signIn ? "sign-in failed" : "sync failed",
			long: signIn ? `The server refused the sign-in: ${failure}` : `The last sync failed: ${failure}`,
		};
	}
	const last = sync?.finishedAt ?? account.lastSyncAt;
	if (!last) {
		return { tone: "muted", busy: false, short: "not synced yet", long: "This account has not synced yet." };
	}
	const ago = timeAgo(last, nowMs);
	return { tone: "ok", busy: false, short: `synced ${ago}`, long: `Synced ${ago}.` };
}

export type MailLink = {
	tone: StatusTone;
	/** A sync is running on some account. */
	busy: boolean;
	label: "Online" | "Offline";
	/** Said only when an account needs a person: "sync failed", "2 accounts failed". */
	detail: string | null;
};

/**
 * The one thing the status bar says about mail: Online or Offline. When each
 * account last synced is in its panel and in Mail, not here. A failure is the
 * exception and stays in the bar, because a password that stopped working
 * should not wait for somebody to open a panel. Offline says nothing more:
 * every sync fails without a connection, and that is not news.
 */
export function mailLink(accounts: AccountHealth[], online: boolean): MailLink {
	if (!online) return { tone: "muted", busy: false, label: "Offline", detail: null };
	const failed = accounts.filter((health) => health.tone === "risk");
	const busy = accounts.some((health) => health.busy);
	const detail = failed.length === 0 ? null : failed.length === 1 ? failed[0]!.short : `${failed.length} accounts failed`;
	return { tone: failed.length > 0 ? "risk" : busy ? "accent" : "ok", busy, label: "Online", detail };
}
