/**
 * A whole mail kept as a document (decision 88), with a printer that is not
 * one: what page is handed to it, where the document lands and what it is
 * called. The printing itself is checked by the smoke run.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import * as clients from "./clients";
import * as documents from "./documents";
import { textPdf } from "./file-fixtures";
import { configureMailDocuments, keepMessage } from "./mail-document";
import * as threads from "./mail-threads";
import { extractText } from "./pdf-text";
import * as projects from "./projects";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

let db: Db;
let run: (statement: string, ...values: unknown[]) => void;
let dir: string;
let printed: string[];
let pdf: Buffer;

beforeAll(async () => {
	await extractText(new Uint8Array());
	pdf = Buffer.from(await textPdf(["Een mail"]));
}, 60_000);

beforeEach(() => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	run = (statement, ...values) => {
		connection.prepare(statement).run(...(values as never[]));
	};
	dir = mkdtempSync(join(tmpdir(), "juno-mail-document-"));
	documents.configureDocumentStorage(join(dir, "documents"));
	mkdirSync(join(dir, "mail"), { recursive: true });
	threads.configureMailThreads(join(dir, "mail"));
	printed = [];
	configureMailDocuments({
		printPage: async (html) => {
			printed.push(html);
			return pdf;
		},
	});
	const stamp = "2026-10-01T09:00:00.000Z";
	run(
		"INSERT INTO mail_accounts (id, owner_id, created_at, updated_at, email, label, imap_host, username, credential_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
		"account", "owner", stamp, stamp, "hallo@juno.test", "Juno", "imap.juno.test", "hallo@juno.test", "key",
	);
	run(
		"INSERT INTO mail_folders (id, owner_id, created_at, updated_at, account_id, path, name) VALUES (?, ?, ?, ?, ?, ?, ?)",
		"inbox", "owner", stamp, stamp, "account", "INBOX", "Inbox",
	);
});

afterEach(() => configureMailDocuments(null));

const HTML =
	'<p>Dag, hierbij de <b>offerte</b>. <a href="https://obet.be/plan">Planning</a></p>' +
	'<img src="https://track.example/pixel.gif"><img src="cid:logo"><script>alert(1)</script>';

function received(input: { clientId?: string | null; projectId?: string | null; html?: string | null; text?: string | null; fetched?: boolean } = {}) {
	const stamp = "2026-10-02T12:00:00.000Z";
	run(
		"INSERT INTO mail_threads (id, owner_id, created_at, updated_at, account_id, subject, subject_norm, client_id, project_id, first_message_at, last_message_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		"thread", "owner", stamp, stamp, "account", "Offerte keuken", "offerte keuken", input.clientId ?? null, input.projectId ?? null, stamp, stamp,
	);
	run(
		"INSERT INTO mail_messages (id, owner_id, created_at, updated_at, account_id, folder_id, thread_id, uid, message_id, from_name, from_address, to_json, cc_json, subject, sent_at, internal_date, body_text, body_html, body_fetched_at, has_attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		"msg", "owner", stamp, stamp, "account", "inbox", "thread", 1, "<msg@obet.be>", 'Laura <b>"Obet"</b>', "laura@obet.be",
		JSON.stringify([{ name: null, address: "hallo@juno.test" }]), JSON.stringify([{ name: "Jan", address: "jan@obet.be" }]),
		"Offerte keuken", stamp, stamp,
		input.text === undefined ? "Dag, hierbij de offerte." : input.text,
		input.html === undefined ? HTML : input.html,
		input.fetched === false ? null : stamp,
		1,
	);
}

function attach(id: string, name: string, body: string, inline = false) {
	const stamp = "2026-10-02T12:00:00.000Z";
	writeFileSync(join(dir, "mail", id), body);
	run(
		"INSERT INTO mail_attachments (id, owner_id, created_at, updated_at, message_id, filename, mime_type, size, file_path, is_inline, content_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		id, "owner", stamp, stamp, "msg", name, inline ? "image/png" : "text/plain", body.length, id, inline ? 1 : 0, inline ? "logo" : null,
	);
}

describe("keeping a mail as a document", () => {
	it("prints the headers and the sanitised body, with the inline picture and without the remote one", async () => {
		received();
		attach("logo", "logo.png", "png-bytes", true);
		attach("plan", "plan.txt", "het plan");

		const kept = await keepMessage({ messageId: "msg" }, db);
		expect(printed).toHaveLength(1);
		const page = printed[0]!;

		expect(page).toContain("<th>From</th><td>Laura &lt;b&gt;&quot;Obet&quot;&lt;/b&gt; &lt;laura@obet.be&gt;</td>");
		expect(page).toContain("<th>To</th><td>hallo@juno.test</td>");
		expect(page).toContain("<th>Cc</th><td>Jan &lt;jan@obet.be&gt;</td>");
		expect(page).toContain("<th>Subject</th><td>Offerte keuken</td>");
		expect(page).toMatch(/<th>Date<\/th><td>[^<]*2026[^<]*<\/td>/);
		expect(page).toContain("<th>Attachments</th><td>plan.txt</td>");
		expect(page).toContain("1 remote picture was not loaded.");
		expect(page).toContain("<b>offerte</b>");
		// The picture that came with the message is in the page; the one it points at is not.
		expect(page).toContain(`data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`);
		expect(page).not.toContain("track.example");
		// Nothing runs and nothing loads: no script, no link that navigates, and a policy that names no host.
		expect(page).not.toMatch(/<script|alert\(1\)| href=/);
		expect(page).toContain("default-src 'none'");
		expect(page).not.toMatch(/img-src[^;"]*https/);
		expect(kept.remoteImagesLeftOut).toBe(1);
	});

	it("files the PDF under the conversation's project, then its client, then Files, named by subject and day", async () => {
		const acme = await clients.create({ name: "Acme" }, db);
		const kitchen = await projects.create({ name: "Keuken", clientId: acme.id }, db);
		received({ clientId: acme.id, projectId: kitchen.id });

		const kept = await keepMessage({ messageId: "msg" }, db);
		expect(kept.document).toMatchObject({ title: "Offerte keuken (2026-10-02)", clientId: acme.id, projectId: kitchen.id, sourceKind: "imported" });
		expect("bodyHtml" in kept.document).toBe(false);
		expect(kept.document.latestVersion).toMatchObject({ mediaType: "application/pdf", fileName: "Offerte keuken (2026-10-02).pdf" });
		expect(readFileSync(kept.document.pdfPath!).equals(pdf)).toBe(true);
		expect(kept.attachments).toBeNull();

		// Kept again, it does not replace the first: the title gets a number.
		const again = await keepMessage({ messageId: "msg" }, db);
		expect(again.document.title).toBe("Offerte keuken (2026-10-02) (2)");

		// A place named, even none, is the place. A title given is the title.
		const own = await keepMessage({ messageId: "msg", clientId: null, projectId: null, title: " Mail van Laura " }, db);
		expect(own.document).toMatchObject({ title: "Mail van Laura", clientId: null, projectId: null });
		expect((await documents.listUnfiled(db)).map((row) => row.title)).toEqual(["Mail van Laura"]);
	});

	it("keeps a plain text mail, and one with no conversation place goes to Files", async () => {
		received({ html: null, text: "Regel een\nRegel <twee>" });
		const kept = await keepMessage({ messageId: "msg" }, db);
		expect(kept.document).toMatchObject({ clientId: null, projectId: null });
		expect(printed[0]).toContain("Regel &lt;twee&gt;");
		expect(printed[0]).toContain("white-space: pre-wrap");
		expect(kept.remoteImagesLeftOut).toBe(0);
	});

	it("keeps the attachments as documents of their own when asked, in the same place, and leaves the inline one", async () => {
		const acme = await clients.create({ name: "Acme" }, db);
		received({ clientId: acme.id });
		attach("logo", "logo.png", "png-bytes", true);
		attach("plan", "plan.txt", "het plan");

		const kept = await keepMessage({ messageId: "msg", includeAttachments: true }, db);
		expect(kept.attachments!.outcomes).toMatchObject([{ attachmentId: "plan", fileName: "plan.txt", status: "saved" }]);
		expect((await documents.list({ clientId: acme.id }, db)).map((row) => row.title).sort()).toEqual([
			"Offerte keuken (2026-10-02)",
			"plan",
		]);
	});

	it("files the conversation in the same step when asked, and says what is not in the PDF", async () => {
		const acme = await clients.create({ name: "Acme" }, db);
		const kitchen = await projects.create({ name: "Keuken", clientId: acme.id }, db);
		received();
		attach("logo", "logo.png", "png-bytes", true);
		attach("plan", "plan.txt", "het plan");

		// Kept in Files there is nothing to file the conversation under.
		const loose = await keepMessage({ messageId: "msg", clientId: null, projectId: null, linkThread: true }, db);
		expect(loose.thread).toMatchObject({ clientId: null, projectId: null });
		expect(loose.attachmentsLeftOut).toBe(1);

		const unlinked = await keepMessage({ messageId: "msg", clientId: acme.id }, db);
		expect(unlinked.document.clientId).toBe(acme.id);
		expect(unlinked.thread.clientId).toBeNull();

		const linked = await keepMessage({ messageId: "msg", clientId: acme.id, linkThread: true }, db);
		expect(linked.thread).toMatchObject({ clientId: acme.id, projectId: null });

		const filed = await keepMessage({ messageId: "msg", projectId: kitchen.id, linkThread: true, includeAttachments: true }, db);
		expect(filed.thread.projectId).toBe(kitchen.id);
		expect(filed.attachmentsLeftOut).toBe(0);
	});

	it("leaves the conversation where it was when the mail cannot be printed", async () => {
		const acme = await clients.create({ name: "Acme" }, db);
		received();
		configureMailDocuments({ printPage: async () => Buffer.from("not a pdf") });
		await expect(keepMessage({ messageId: "msg", clientId: acme.id, linkThread: true }, db)).rejects.toThrow(/could not be printed/);
		expect((await threads.getThread("thread", db))?.summary.clientId).toBeNull();
	});

	it("refuses a message nobody has, one not downloaded yet, a place that does not exist and a printer that fails", async () => {
		await expect(keepMessage({ messageId: "missing" }, db)).rejects.toThrow(/does not exist/);
		received({ fetched: false, html: null, text: null });
		await expect(keepMessage({ messageId: "msg" }, db)).rejects.toThrow(/not been downloaded yet/);
		run("UPDATE mail_messages SET body_text = 'x', body_fetched_at = created_at WHERE id = 'msg'");
		await expect(keepMessage({ messageId: "msg", clientId: "missing" }, db)).rejects.toThrow(/client no longer exists/);

		configureMailDocuments({ printPage: async () => Buffer.from("not a pdf") });
		await expect(keepMessage({ messageId: "msg" }, db)).rejects.toThrow(/could not be printed/);
		expect(await documents.listUnfiled(db)).toEqual([]);
	});
});
