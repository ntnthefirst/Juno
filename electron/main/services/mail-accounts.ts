/**
 * Mail accounts: the settings row and the credential beside it.
 *
 * The secret takes a one-way trip. A password arrives in `create` or
 * `update`; a Microsoft refresh token arrives with a finished sign-in
 * (`mail-sign-in.ts`). Either goes into the credential store under a key the
 * row remembers, and is read back by `connectionFor` and `smtpConnectionFor`,
 * which only the sync, the sender and the connection tests call. Nothing
 * returned from this module carries it.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { SIGNATURE_MAX } from "../../shared/signature";
import { ASSET_ORIGIN } from "../../shared/types";
import type {
	MailAccount,
	MailAccountInput,
	MailAccountPatch,
	MailAuthKind,
	MailConnectionTest,
	MailConnectResult,
	MailDirectionCheck,
	MailPasswordChange,
	MailSecurity,
} from "../../shared/types";
import { getDb, type Db } from "../db";
import { now, uuidv7 } from "../db/columns";
import { mailAccounts } from "../db/schema";
import { credentialStore } from "./mail-credentials";
import * as signIns from "./mail-sign-in";
import { describeMailError, openMailbox, type MailConnection } from "./mail-source";
import * as settings from "./settings";
import { verifyTransport, type SmtpConnection } from "./mail-transport";
import { SignInExpiredError } from "./microsoft-oauth";

type Row = typeof mailAccounts.$inferSelect;

const SECURITIES: MailSecurity[] = ["tls", "starttls"];

function authKindOf(row: Row): MailAuthKind {
	return row.authKind === "microsoft" ? "microsoft" : "password";
}

function toRecord(row: Row): MailAccount {
	return {
		id: row.id,
		ownerId: row.ownerId,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		deletedAt: row.deletedAt,
		label: row.label,
		email: row.email,
		imapHost: row.imapHost,
		imapPort: row.imapPort,
		imapSecurity: row.imapSecurity as MailSecurity,
		username: row.username,
		horizonDays: row.horizonDays,
		syncIntervalMinutes: row.syncIntervalMinutes,
		syncEnabled: row.syncEnabled,
		lastSyncAt: row.lastSyncAt,
		lastSyncError: row.lastSyncError,
		hasCredential: credentialStore().get(row.credentialKey) !== null,
		smtpHost: row.smtpHost,
		smtpPort: row.smtpPort,
		smtpSecurity: row.smtpSecurity as MailSecurity,
		smtpUsername: row.smtpUsername,
		fromName: row.fromName,
		signature: row.signature,
		pictureUrl: row.picturePath ? `${ASSET_ORIGIN}/account/${row.picturePath}` : null,
		authKind: authKindOf(row),
		needsSignIn: authKindOf(row) === "microsoft" && (row.authExpiredAt !== null || credentialStore().get(row.credentialKey) === null),
	};
}

function validate(input: MailAccountInput | MailAccountPatch): void {
	if (input.email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
		throw new Error("The address has to look like name@example.be.");
	}
	if (input.imapHost !== undefined && !/^[a-z0-9.-]+$/i.test(input.imapHost.trim())) {
		throw new Error("The server has to be a hostname, like imap.example.be.");
	}
	if (input.imapPort !== undefined && (!Number.isInteger(input.imapPort) || input.imapPort < 1 || input.imapPort > 65535)) {
		throw new Error("The port has to be between 1 and 65535.");
	}
	if (input.imapSecurity !== undefined && !SECURITIES.includes(input.imapSecurity)) {
		throw new Error("Security has to be tls or starttls. Juno never connects in the clear.");
	}
	if (input.horizonDays !== undefined && (!Number.isInteger(input.horizonDays) || input.horizonDays < 1 || input.horizonDays > 3650)) {
		throw new Error("The sync horizon has to be between 1 and 3650 days.");
	}
	if (input.syncIntervalMinutes !== undefined && (!Number.isInteger(input.syncIntervalMinutes) || input.syncIntervalMinutes < 1 || input.syncIntervalMinutes > 1440)) {
		throw new Error("The sync interval has to be between 1 and 1440 minutes.");
	}
	if (input.password !== undefined && !input.password) {
		throw new Error("The password cannot be empty.");
	}
	if (input.smtpHost !== undefined && input.smtpHost !== null && input.smtpHost.trim() && !/^[a-z0-9.-]+$/i.test(input.smtpHost.trim())) {
		throw new Error("The SMTP server has to be a hostname, like smtp.example.be.");
	}
	if (input.smtpPort !== undefined && (!Number.isInteger(input.smtpPort) || input.smtpPort < 1 || input.smtpPort > 65535)) {
		throw new Error("The SMTP port has to be between 1 and 65535.");
	}
	if (input.smtpSecurity !== undefined && !SECURITIES.includes(input.smtpSecurity)) {
		throw new Error("SMTP security has to be tls or starttls. Juno never sends in the clear.");
	}
}

/**
 * A signature as it is kept: plain text with line breaks, trimmed, nothing
 * else. Markup typed into it stays text, because the composer and the sender
 * escape it (security.md section 4). Null when there is nothing left.
 */
export function cleanSignature(value: string | null | undefined): string | null {
	const lines = (value ?? "").replace(/\r\n?/g, "\n");
	// Control characters other than the line break and the tab have no place in a mail.
	const text = Array.from(lines)
		.filter((character) => character === "\n" || character === "\t" || (character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127))
		.join("")
		.trim();
	if (text.length > SIGNATURE_MAX) {
		throw new Error(`The signature can be at most ${SIGNATURE_MAX.toLocaleString("en-US")} characters.`);
	}
	return text || null;
}

function hostOrNull(value: string | null | undefined): string | null {
	const trimmed = value?.trim().toLowerCase() ?? "";
	return trimmed ? trimmed : null;
}

const KEYCHAIN_UNAVAILABLE =
	"The operating system keychain is unavailable, so the password cannot be stored. Juno will not keep it anywhere else.";

export async function list(db: Db = getDb()): Promise<MailAccount[]> {
	return db
		.select()
		.from(mailAccounts)
		.where(isNull(mailAccounts.deletedAt))
		.orderBy(asc(mailAccounts.createdAt), asc(mailAccounts.id))
		.all()
		.map(toRecord);
}

export async function get(id: string, db: Db = getDb()): Promise<MailAccount | null> {
	const row = db
		.select()
		.from(mailAccounts)
		.where(and(eq(mailAccounts.id, id), isNull(mailAccounts.deletedAt)))
		.get();
	return row ? toRecord(row) : null;
}

function requireRow(id: string, db: Db): Row {
	const row = db
		.select()
		.from(mailAccounts)
		.where(and(eq(mailAccounts.id, id), isNull(mailAccounts.deletedAt)))
		.get();
	if (!row) throw new Error("That mail account does not exist.");
	return row;
}

/**
 * Adds an account. With `password`, it signs in with that password. With
 * `signInId`, it takes over a Microsoft sign-in that finished in the browser
 * for the same address, and keeps its refresh token instead.
 */
export async function create(input: MailAccountInput, db: Db = getDb()): Promise<MailAccount> {
	validate(input);
	const microsoft = Boolean(input.signInId);
	if (microsoft && input.password) {
		throw new Error("An account signs in with a password or with Microsoft, not both.");
	}
	if (!microsoft && !input.password) throw new Error("A mail account needs a password.");
	const signature = cleanSignature(input.signature);
	const email = input.email.trim().toLowerCase();
	if (microsoft) {
		// Checked before anything is stored, so a mismatch leaves the sign-in waiting.
		const waiting = signIns.pendingAccess(input.signInId!);
		if (waiting.email !== email) {
			throw new Error(`The Microsoft sign-in was for ${waiting.email}, not ${email}. Sign in again with ${email}.`);
		}
	}
	const store = credentialStore();
	if (!store.isAvailable()) throw new Error(KEYCHAIN_UNAVAILABLE);

	const id = uuidv7();
	const credentialKey = uuidv7();
	const stamp = now();
	const row: typeof mailAccounts.$inferInsert = {
		id,
		label: input.label?.trim() || email,
		email,
		imapHost: input.imapHost.trim().toLowerCase(),
		imapPort: input.imapPort ?? (input.imapSecurity === "starttls" ? 143 : 993),
		imapSecurity: input.imapSecurity ?? "tls",
		username: input.username?.trim() || email,
		credentialKey,
		horizonDays: input.horizonDays ?? 90,
		syncIntervalMinutes: input.syncIntervalMinutes ?? 3,
		syncEnabled: input.syncEnabled ?? true,
		smtpHost: hostOrNull(input.smtpHost),
		smtpPort: input.smtpPort ?? (input.smtpSecurity === "starttls" ? 587 : 465),
		smtpSecurity: input.smtpSecurity ?? "tls",
		smtpUsername: input.smtpUsername?.trim() || null,
		fromName: input.fromName?.trim() || null,
		signature,
		authKind: microsoft ? "microsoft" : "password",
		createdAt: stamp,
		updatedAt: stamp,
	};

	// The secret goes in first. If the row insert then fails, an orphaned
	// credential is harmless; a row with no credential would sync forever with
	// the wrong error.
	const secret = microsoft ? signIns.takeSignIn(input.signInId!, id).refreshToken : input.password!;
	store.set(credentialKey, secret);
	const inserted = db.insert(mailAccounts).values(row).returning().get();

	// An address Juno now reads mail at is one of the owner's own addresses, so
	// it joins the list the profile keeps and the documents print from. Adding
	// one already on the list changes nothing, and this never moves the primary:
	// which address a contract carries is the owner's choice, not a side effect
	// of setting up a mailbox.
	// No label: the settings screen marks an address that has an account of its
	// own, so writing one here would print the same fact twice.
	await settings.addOwnerEmail({ email: inserted.email });

	return toRecord(inserted);
}

export async function update(id: string, patch: MailAccountPatch, db: Db = getDb()): Promise<MailAccount> {
	validate(patch);
	const existing = requireRow(id, db);
	// Checked before the password is stored, so a refused signature changes nothing.
	const signature = patch.signature === undefined ? undefined : cleanSignature(patch.signature);

	if (patch.password !== undefined) {
		if (authKindOf(existing) === "microsoft") {
			throw new Error(`${existing.email} signs in with Microsoft and has no password here. Use Sign in again instead.`);
		}
		credentialStore().set(existing.credentialKey, patch.password);
	}

	const values: Partial<typeof mailAccounts.$inferInsert> = { updatedAt: now() };
	if (patch.label !== undefined) values.label = patch.label.trim() || existing.email;
	if (patch.email !== undefined) values.email = patch.email.trim().toLowerCase();
	if (patch.imapHost !== undefined) values.imapHost = patch.imapHost.trim().toLowerCase();
	if (patch.imapPort !== undefined) values.imapPort = patch.imapPort;
	if (patch.imapSecurity !== undefined) values.imapSecurity = patch.imapSecurity;
	if (patch.username !== undefined) values.username = patch.username.trim() || (values.email ?? existing.email);
	if (patch.horizonDays !== undefined) values.horizonDays = patch.horizonDays;
	if (patch.syncIntervalMinutes !== undefined) values.syncIntervalMinutes = patch.syncIntervalMinutes;
	if (patch.syncEnabled !== undefined) values.syncEnabled = patch.syncEnabled;
	if (patch.smtpHost !== undefined) values.smtpHost = hostOrNull(patch.smtpHost);
	if (patch.smtpPort !== undefined) values.smtpPort = patch.smtpPort;
	if (patch.smtpSecurity !== undefined) values.smtpSecurity = patch.smtpSecurity;
	if (patch.smtpUsername !== undefined) values.smtpUsername = patch.smtpUsername?.trim() || null;
	if (patch.fromName !== undefined) values.fromName = patch.fromName?.trim() || null;
	if (signature !== undefined) values.signature = signature;
	// A changed server or password deserves a fresh attempt, and the old
	// failure message would be misleading beside the new settings.
	if (patch.password !== undefined || patch.imapHost !== undefined || patch.username !== undefined) {
		values.lastSyncError = null;
	}

	const updated = db
		.update(mailAccounts)
		.set(values)
		.where(eq(mailAccounts.id, id))
		.returning()
		.get();
	if (!updated) throw new Error("That mail account does not exist.");
	return toRecord(updated);
}

/**
 * Replaces the stored password, after both directions have accepted the new
 * one. A password the server refuses changes nothing. Over IPC only: an agent
 * changes a password with `mail.accounts.update`, which waits for a person.
 */
export async function changePassword(id: string, password: string, db: Db = getDb()): Promise<MailPasswordChange> {
	validate({ password });
	const row = requireRow(id, db);
	if (authKindOf(row) === "microsoft") {
		throw new Error(`${row.email} signs in with Microsoft and has no password here. Use Sign in again instead.`);
	}
	if (!credentialStore().isAvailable()) throw new Error(KEYCHAIN_UNAVAILABLE);
	const incoming = await tryImap({
		host: row.imapHost,
		port: row.imapPort,
		security: row.imapSecurity as MailSecurity,
		username: row.username,
		password,
	});
	const outgoing = row.smtpHost
		? await trySmtp({
				host: row.smtpHost,
				port: row.smtpPort,
				security: row.smtpSecurity as MailSecurity,
				username: row.smtpUsername || row.username,
				password,
				fromAddress: row.email,
				fromName: row.fromName,
			})
		: ({ ok: true } as const);
	const failed = !incoming.ok ? incoming.message : !outgoing.ok ? outgoing.message : null;
	if (failed) {
		return { ok: false, message: failed.replace(/ Update it in account settings\.$/, " Check it and try again."), account: null };
	}
	return { ok: true, message: null, account: await update(id, { password }, db) };
}

/**
 * Soft-deletes the account and forgets its password or sign-in. Its mail stays
 * where it is, folders, threads, messages and attachment files alike, because
 * deleting someone's mail is a separate decision. `mail-purge.ts` makes it,
 * and only after the person has confirmed it.
 */
export async function remove(id: string, db: Db = getDb()): Promise<MailAccount> {
	const existing = requireRow(id, db);
	credentialStore().delete(existing.credentialKey);
	signIns.forgetAccessToken(id);
	const stamp = now();
	const updated = db
		.update(mailAccounts)
		.set({ deletedAt: stamp, updatedAt: stamp })
		.where(eq(mailAccounts.id, id))
		.returning()
		.get()!;
	return toRecord(updated);
}

/** Records the outcome of a sync run. Called by the sync engine only. */
export async function recordSync(
	id: string,
	result: { error: string | null },
	db: Db = getDb(),
): Promise<void> {
	const stamp = now();
	db.update(mailAccounts)
		.set({
			lastSyncAt: result.error ? undefined : stamp,
			lastSyncError: result.error,
			updatedAt: stamp,
		})
		.where(eq(mailAccounts.id, id))
		.run();
}

function signInAgainMessage(email: string): string {
	return `Microsoft asks ${email} to sign in again. Open Settings, Mail, Accounts and press Sign in again.`;
}

/**
 * The secret for a row, as a connection signs in with it: the password, or a
 * Microsoft access token renewed from the stored refresh token. A refused
 * refresh marks the account so the list says "Sign in again", and stops the
 * next sync from asking Microsoft until a person has.
 */
async function secretFor(row: Row, db: Db): Promise<{ password: string; accessToken?: string }> {
	const store = credentialStore();
	const stored = store.get(row.credentialKey);
	if (authKindOf(row) === "password") {
		if (stored === null) {
			throw new Error(`No password is stored for ${row.email}. Enter it again in account settings.`);
		}
		return { password: stored };
	}
	if (stored === null || row.authExpiredAt) throw new Error(signInAgainMessage(row.email));
	try {
		const accessToken = await signIns.accessTokenFor(row.id, stored, (next) => store.set(row.credentialKey, next));
		return { password: "", accessToken };
	} catch (error) {
		if (error instanceof SignInExpiredError) {
			const stamp = now();
			db.update(mailAccounts)
				.set({ authExpiredAt: stamp, lastSyncError: signInAgainMessage(row.email), updatedAt: stamp })
				.where(eq(mailAccounts.id, row.id))
				.run();
			throw new Error(signInAgainMessage(row.email));
		}
		throw error;
	}
}

/**
 * The connection details including the secret. With `smtpConnectionFor`, the
 * only functions that read one, and neither is exported through any adapter.
 */
export async function connectionFor(id: string, db: Db = getDb()): Promise<MailConnection> {
	const row = requireRow(id, db);
	const secret = await secretFor(row, db);
	return {
		host: row.imapHost,
		port: row.imapPort,
		security: row.imapSecurity as MailSecurity,
		username: row.username,
		...secret,
	};
}

/**
 * The SMTP side of the same account, with the same secret. Null host means the
 * account was set up for reading only, and the error says what to add.
 */
export async function smtpConnectionFor(id: string, db: Db = getDb()): Promise<SmtpConnection> {
	const row = requireRow(id, db);
	if (!row.smtpHost) {
		throw new Error(`${row.email} has no outgoing server. Add one in account settings.`);
	}
	const secret = await secretFor(row, db);
	return {
		host: row.smtpHost,
		port: row.smtpPort,
		security: row.smtpSecurity as MailSecurity,
		// A Microsoft token is for the mailbox, so it signs in as the mailbox for both.
		username: (secret.accessToken ? null : row.smtpUsername) || row.username,
		...secret,
		fromAddress: row.email,
		fromName: row.fromName,
	};
}

async function tryImap(connection: MailConnection): Promise<{ ok: true; folderCount: number } | { ok: false; message: string }> {
	let source: Awaited<ReturnType<typeof openMailbox>> | null = null;
	try {
		source = await openMailbox(connection);
		const folders = await source.listFolders();
		return { ok: true, folderCount: folders.length };
	} catch (error) {
		return { ok: false, message: describeMailError(error, connection) };
	} finally {
		await source?.close();
	}
}

async function trySmtp(connection: SmtpConnection): Promise<{ ok: true } | { ok: false; message: string }> {
	try {
		await verifyTransport(connection);
		return { ok: true };
	} catch (error) {
		return { ok: false, message: describeMailError(error, connection) };
	}
}

/**
 * Tries the settings without storing anything. Used by the account form before
 * saving, so a typo is caught while the person is still looking at the field.
 * With `password` left out, the stored credential of an existing account is
 * used, which is how "test the saved account" works without echoing it back.
 */
export async function test(
	input: { id?: string; imapHost?: string; imapPort?: number; imapSecurity?: MailSecurity; username?: string; password?: string },
	db: Db = getDb(),
): Promise<MailConnectionTest> {
	let connection: MailConnection;
	if (input.id && !input.password) {
		let stored: MailConnection;
		try {
			stored = await connectionFor(input.id, db);
		} catch (error) {
			return { ok: false, message: (error as Error).message, folderCount: 0 };
		}
		connection = {
			...stored,
			host: input.imapHost?.trim().toLowerCase() || stored.host,
			port: input.imapPort ?? stored.port,
			security: input.imapSecurity ?? stored.security,
			username: input.username?.trim() || stored.username,
		};
	} else {
		if (!input.imapHost || !input.username || !input.password) {
			return { ok: false, message: "A server, a username and a password are needed to test.", folderCount: 0 };
		}
		connection = {
			host: input.imapHost.trim().toLowerCase(),
			port: input.imapPort ?? (input.imapSecurity === "starttls" ? 143 : 993),
			security: input.imapSecurity ?? "tls",
			username: input.username.trim(),
			password: input.password,
		};
	}

	const result = await tryImap(connection);
	return result.ok
		? { ok: true, message: null, folderCount: result.folderCount }
		: { ok: false, message: result.message, folderCount: 0 };
}

/** Tries the outgoing settings without sending anything. */
export async function testSmtp(
	input: { id?: string; smtpHost?: string | null; smtpPort?: number; smtpSecurity?: MailSecurity; smtpUsername?: string | null; username?: string; password?: string },
	db: Db = getDb(),
): Promise<MailConnectionTest> {
	let connection: SmtpConnection;
	if (input.id && !input.password) {
		const row = requireRow(input.id, db);
		const host = input.smtpHost !== undefined ? hostOrNull(input.smtpHost) : row.smtpHost;
		if (!host) return { ok: false, message: "An outgoing server is needed to test.", folderCount: 0 };
		let secret: { password: string; accessToken?: string };
		try {
			secret = await secretFor(row, db);
		} catch (error) {
			return { ok: false, message: (error as Error).message, folderCount: 0 };
		}
		connection = {
			host,
			port: input.smtpPort ?? row.smtpPort,
			security: input.smtpSecurity ?? (row.smtpSecurity as MailSecurity),
			username: (input.smtpUsername !== undefined ? input.smtpUsername?.trim() : row.smtpUsername) || row.username,
			...secret,
			fromAddress: row.email,
			fromName: row.fromName,
		};
	} else {
		const host = hostOrNull(input.smtpHost);
		const username = input.smtpUsername?.trim() || input.username?.trim();
		if (!host || !username || !input.password) {
			return { ok: false, message: "An outgoing server, a username and a password are needed to test.", folderCount: 0 };
		}
		connection = {
			host,
			port: input.smtpPort ?? (input.smtpSecurity === "starttls" ? 587 : 465),
			security: input.smtpSecurity ?? "tls",
			username,
			password: input.password,
			fromAddress: username,
			fromName: null,
		};
	}
	const result = await trySmtp(connection);
	return result.ok ? { ok: true, message: null, folderCount: 0 } : { ok: false, message: result.message, folderCount: 0 };
}

/**
 * The connection errors point at account settings, which an account being
 * added does not have yet. While adding, the same fields are the password and
 * Server settings on the screen the person is looking at.
 */
function whileAdding(message: string): string {
	return message
		.replace(/ Update it in account settings\.$/, " Check it, then go back and connect again.")
		.replace(/ in account settings\.$/, " under Server settings.");
}

/**
 * Tries both directions with the settings and the secret given, and adds the
 * account only when both work. This is what the Add account screen's Ready
 * step and "Test and connect" call: an account that cannot receive or cannot
 * send is not saved, so the list never holds one that fails on its first sync.
 *
 * The secret is the password typed, or the Microsoft sign-in waiting under
 * `signInId`. Nothing is stored when either check fails.
 */
export async function connect(input: MailAccountInput, db: Db = getDb()): Promise<MailConnectResult> {
	validate(input);
	const email = input.email.trim().toLowerCase();
	const imapHost = input.imapHost.trim().toLowerCase();
	const smtpHost = hostOrNull(input.smtpHost);
	if (!smtpHost) throw new Error("An outgoing server is needed. Juno sends from every account it reads.");

	let secret: { password: string; accessToken?: string };
	if (input.signInId) {
		secret = { password: "", accessToken: signIns.pendingAccess(input.signInId).accessToken };
	} else {
		if (!input.password) throw new Error("Enter the password first.");
		secret = { password: input.password };
	}

	const username = input.username?.trim() || email;
	const imap: MailConnection = {
		host: imapHost,
		port: input.imapPort ?? (input.imapSecurity === "starttls" ? 143 : 993),
		security: input.imapSecurity ?? "tls",
		username,
		...secret,
	};
	const smtp: SmtpConnection = {
		host: smtpHost,
		port: input.smtpPort ?? (input.smtpSecurity === "starttls" ? 587 : 465),
		security: input.smtpSecurity ?? "tls",
		username: (secret.accessToken ? null : input.smtpUsername?.trim()) || username,
		...secret,
		fromAddress: email,
		fromName: null,
	};

	const [incoming, outgoing] = await Promise.all([tryImap(imap), trySmtp(smtp)]);
	const receiving: MailDirectionCheck = {
		ok: incoming.ok,
		host: imapHost,
		message: incoming.ok ? null : whileAdding(incoming.message),
	};
	const sending: MailDirectionCheck = {
		ok: outgoing.ok,
		host: smtpHost,
		message: outgoing.ok ? null : whileAdding(outgoing.message),
	};
	if (!receiving.ok || !sending.ok) return { receiving, sending, account: null };

	const account = await create({ ...input, email, imapHost, smtpHost }, db);
	return { receiving, sending, account };
}

/**
 * Signs a Microsoft account in again after Microsoft stopped renewing it, in
 * the browser like the first time. Over IPC only: a person does this.
 */
export async function signInAgain(id: string, db: Db = getDb()): Promise<MailAccount> {
	const row = requireRow(id, db);
	if (authKindOf(row) !== "microsoft") {
		throw new Error(`${row.email} signs in with a password. Change it in account settings instead.`);
	}
	const store = credentialStore();
	if (!store.isAvailable()) throw new Error(KEYCHAIN_UNAVAILABLE);
	const refreshToken = await signIns.signInAgain(row.id, row.email);
	store.set(row.credentialKey, refreshToken);
	const stamp = now();
	const updated = db
		.update(mailAccounts)
		.set({ authExpiredAt: null, lastSyncError: null, updatedAt: stamp })
		.where(eq(mailAccounts.id, id))
		.returning()
		.get()!;
	return toRecord(updated);
}
