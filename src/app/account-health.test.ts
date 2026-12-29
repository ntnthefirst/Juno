import { describe, expect, it } from "vitest";
import type { MailAccount, MailSyncStatus } from "@shared/types";
import { accountHealth, mailLink } from "./account-health";

const NOW = Date.parse("2026-12-04T10:00:00.000Z");

function account(patch: Partial<MailAccount> = {}): MailAccount {
	return {
		id: "a1",
		ownerId: "o",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		deletedAt: null,
		label: "Studio",
		email: "hallo@example.be",
		imapHost: "imap.example.be",
		imapPort: 993,
		imapSecurity: "tls",
		username: "hallo@example.be",
		horizonDays: 90,
		syncIntervalMinutes: 5,
		syncEnabled: true,
		lastSyncAt: "2026-12-04T09:58:00.000Z",
		lastSyncError: null,
		hasCredential: true,
		smtpHost: null,
		smtpPort: 465,
		smtpSecurity: "tls",
		smtpUsername: null,
		fromName: null,
		signature: null,
		pictureUrl: null,
		authKind: "password",
		needsSignIn: false,
		...patch,
	};
}

function status(patch: Partial<MailSyncStatus>): MailSyncStatus {
	return {
		accountId: "a1",
		phase: "idle",
		folderPath: null,
		done: 0,
		total: 0,
		startedAt: null,
		finishedAt: null,
		error: null,
		newMessages: 0,
		fetchedBodies: 0,
		pending: 0,
		...patch,
	};
}

describe("accountHealth", () => {
	it("says when it last synced", () => {
		expect(accountHealth(account(), undefined, NOW)).toMatchObject({ tone: "ok", short: "synced 2 min ago", busy: false });
	});

	it("pulses while a run is under way", () => {
		expect(accountHealth(account(), status({ phase: "headers" }), NOW)).toMatchObject({ busy: true, short: "syncing" });
	});

	it("tells a refused sign-in from another failure", () => {
		expect(accountHealth(account({ lastSyncError: "Authentication failed." }), undefined, NOW).short).toBe("sign-in failed");
		expect(accountHealth(account({ lastSyncError: "Could not reach imap.example.be." }), undefined, NOW).short).toBe("sync failed");
		expect(accountHealth(account(), status({ phase: "failed", error: "Invalid password" }), NOW)).toMatchObject({ tone: "risk" });
	});

	it("asks for a sign-in when there is no credential", () => {
		expect(accountHealth(account({ hasCredential: false }), undefined, NOW).short).toBe("sign-in needed");
		expect(accountHealth(account({ needsSignIn: true }), undefined, NOW).short).toBe("sign-in failed");
	});

	it("uses the run that just finished over the stored time", () => {
		const finished = status({ phase: "done", finishedAt: "2026-12-04T09:59:50.000Z" });
		expect(accountHealth(account(), finished, NOW).short).toBe("synced just now");
	});
});

describe("mailLink", () => {
	const fine = accountHealth(account(), undefined, NOW);
	const running = accountHealth(account(), status({ phase: "headers" }), NOW);
	const refused = accountHealth(account({ lastSyncError: "Authentication failed." }), undefined, NOW);
	const unreachable = accountHealth(account({ lastSyncError: "Could not reach imap.example.be." }), undefined, NOW);

	it("says Online and nothing about when", () => {
		expect(mailLink([fine, fine], true)).toEqual({ tone: "ok", busy: false, label: "Online", detail: null });
	});

	it("pulses while any account syncs", () => {
		expect(mailLink([fine, running], true)).toMatchObject({ tone: "accent", busy: true, label: "Online", detail: null });
	});

	it("keeps a failure in the bar, by its words for one and by count for more", () => {
		expect(mailLink([fine, refused], true)).toMatchObject({ tone: "risk", label: "Online", detail: "sign-in failed" });
		expect(mailLink([refused, unreachable, fine], true)).toMatchObject({ tone: "risk", detail: "2 accounts failed" });
	});

	it("says Offline and leaves the failures that follow from it unsaid", () => {
		expect(mailLink([unreachable, unreachable], false)).toEqual({ tone: "muted", busy: false, label: "Offline", detail: null });
	});
});
