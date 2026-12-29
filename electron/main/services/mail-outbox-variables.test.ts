/**
 * Variables in a draft. The composer keeps them as chips, the service puts the
 * values in when the message is sent, and nothing of a chip or a brace may
 * reach a client. A variable with no value stops the send.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MailLayout } from "../../shared/types";
import { chipHtml, fillVariables, tokensToLabels } from "../../shared/mail-variables";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { mailFolders } from "../db/schema";
import * as clientsService from "./clients";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import { emptyLayout, newBlock } from "./mail-layout";
import * as outbox from "./mail-outbox";
import * as sender from "./mail-send";
import { configureMailTransport, type OutgoingMessage } from "./mail-transport";
import { configureSettings, setOwner } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

let db: Db;
let dir: string;
let accountId: string;
let sent: OutgoingMessage[];

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-variables-"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	sent = [];
	configureMailTransport(
		{
			async verify() {
				return;
			},
			async send(_connection, message) {
				sent.push(message);
				return { raw: Buffer.from("raw"), accepted: message.to.map((a) => a.address), rejected: [] };
			},
		},
		async () => undefined,
	);
	sender.resetForTests();
	const account = await accounts.create(
		{
			email: "hallo@juno.test",
			imapHost: "imap.juno.test",
			smtpHost: "smtp.juno.test",
			password: "secret",
			fromName: "Nathan",
		},
		db,
	);
	accountId = account.id;
	db.insert(mailFolders)
		.values({ accountId, path: "Sent", name: "Sent", specialUse: "sent", syncEnabled: false })
		.run();
	await setOwner({ firstName: "Nathan", lastName: "Peeters" });
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function draftWithChips(to: { name: string | null; address: string }[]) {
	const html =
		`<div data-juno-block="intro" style="margin:0 0 16px 0;">Dag ${chipHtml("first_name")},</div>` +
		`<p>Hierbij de offerte.</p>` +
		`<div data-juno-block="outro" style="margin:16px 0 0 0;">Groeten,<br>${chipHtml("my_name")}</div>`;
	return outbox.createDraft(
		{
			accountId,
			to,
			subject: "Offerte",
			bodyText: "Dag {{first_name}},\n\nHierbij de offerte.\n\nGroeten,\n{{my_name}}",
			bodyHtml: html,
		},
		db,
	);
}

describe("fillVariables", () => {
	const values = {
		client_name: "obet",
		first_name: "Laura",
		project: "",
		date: "7 november 2026",
		my_name: "Nathan Peeters",
	};

	it("replaces chips and tokens and leaves neither behind", () => {
		const filled = fillVariables(
			{ text: "Dag {{first_name}}", html: `<p>Dag ${chipHtml("first_name")} {{my_name}}</p>` },
			values,
		);
		expect(filled.text).toBe("Dag Laura");
		expect(filled.html).toBe("<p>Dag Laura Nathan Peeters</p>");
		expect(filled.missing).toEqual([]);
	});

	it("escapes a value so it cannot add markup", () => {
		const filled = fillVariables(
			{ text: "", html: chipHtml("client_name") },
			{ ...values, client_name: "<b>x</b> & co" },
		);
		expect(filled.html).toBe("&lt;b&gt;x&lt;/b&gt; &amp; co");
	});

	it("reports a variable with no value, in either part", () => {
		expect(fillVariables({ text: "{{project}}", html: null }, values).missing).toEqual(["project"]);
		expect(fillVariables({ text: "", html: chipHtml("project") }, values).missing).toEqual(["project"]);
	});

	it("reads a token as the label of its chip", () => {
		expect(tokensToLabels("Dag {{first_name}},")).toBe("Dag First name,");
	});
});

describe("sending a draft with variables", () => {
	it("keeps the chips in the draft, so it reopens as chips", async () => {
		const draft = await draftWithChips([{ name: "Laura Janssens", address: "laura@obet.be" }]);
		expect(draft.bodyHtml).toContain('data-juno-variable="first_name"');
		const reopened = (await outbox.get(draft.id, db))!;
		expect(reopened.bodyHtml).toContain('data-juno-variable="my_name"');
		expect(reopened.bodyText).toContain("{{first_name}}");
	});

	it("sends the values, in the HTML and in the plain text, and no chip or brace", async () => {
		const draft = await draftWithChips([{ name: "Laura Janssens", address: "laura@obet.be" }]);
		await outbox.requestSend(draft.id, db);
		expect(await sender.processQueue(db)).toBe(1);
		const message = sent[0]!;
		expect(message.text).toContain("Dag Laura,");
		expect(message.text).toContain("Nathan Peeters");
		expect(message.html).toContain("Dag Laura,");
		for (const part of [message.text, message.html ?? ""]) {
			expect(part).not.toContain("{{");
			expect(part).not.toContain("}}");
			expect(part).not.toContain("data-juno-variable");
			expect(part).not.toContain("First name");
		}
	});

	it("keeps a saved draft's chips through an edit, and resolves only at the send", async () => {
		const draft = await draftWithChips([{ name: "Laura Janssens", address: "laura@obet.be" }]);
		const edited = await outbox.updateDraft(draft.id, { bodyText: draft.bodyText, bodyHtml: draft.bodyHtml }, db);
		expect(edited.bodyHtml).toContain('data-juno-variable="first_name"');
		expect(edited.bodyText).toContain("{{first_name}}");
	});

	it("writes the plain text from the chips when only the HTML was given", async () => {
		const draft = await outbox.createDraft(
			{
				accountId,
				to: [{ name: "Laura", address: "laura@obet.be" }],
				subject: "Offerte",
				bodyText: "",
				bodyHtml: `<p>Dag ${chipHtml("first_name")}</p>`,
			},
			db,
		);
		expect(draft.bodyText).toBe("Dag {{first_name}}");
		await outbox.requestSend(draft.id, db);
		await sender.processQueue(db);
		expect(sent[0]!.text).toBe("Dag Laura");
	});

	it("refuses to send when a variable has no value, and leaves the draft as it was", async () => {
		const draft = await draftWithChips([{ name: null, address: "info@obet.be" }]);
		await expect(outbox.requestSend(draft.id, db)).rejects.toThrow(/First name has no value/);
		const after = (await outbox.get(draft.id, db))!;
		expect(after.state).toBe("draft");
		expect(after.bodyHtml).toContain('data-juno-variable="first_name"');
		expect(sent).toHaveLength(0);
	});

	it("fills for whoever it goes to now after it was taken back from the queue", async () => {
		const draft = await draftWithChips([{ name: "Laura Janssens", address: "laura@obet.be" }]);
		await outbox.requestSend(draft.id, db);
		const back = await outbox.returnToDraft(draft.id, db);
		expect(back.bodyText).toContain("{{first_name}}");
		expect(back.bodyHtml).toContain('data-juno-variable="first_name"');

		await outbox.updateDraft(draft.id, { to: [{ name: "Peter Maes", address: "peter@maes.be" }] }, db);
		await outbox.requestSend(draft.id, db);
		await sender.processQueue(db);
		expect(sent[0]!.text).toContain("Dag Peter,");
		expect(sent[0]!.html).not.toContain("Laura");
	});

	it("keeps the chips on a failed send, and the values on a sent one", async () => {
		const draft = await draftWithChips([{ name: "Laura Janssens", address: "laura@obet.be" }]);
		await outbox.requestSend(draft.id, db);
		configureMailTransport(
			{
				async verify() {
					return;
				},
				async send() {
					throw Object.assign(new Error("550 no such user"), { responseCode: 550 });
				},
			},
			async () => undefined,
		);
		await sender.processQueue(db);
		const failed = (await outbox.get(draft.id, db))!;
		expect(failed.state).toBe("failed");
		expect(failed.bodyText).toContain("{{first_name}}");

		configureMailTransport(
			{
				async verify() {
					return;
				},
				async send(_connection, message) {
					return { raw: Buffer.from("raw"), accepted: message.to.map((a) => a.address), rejected: [] };
				},
			},
			async () => undefined,
		);
		await outbox.retry(draft.id, db);
		await sender.processQueue(db);
		const done = (await outbox.get(draft.id, db))!;
		expect(done.state).toBe("sent");
		expect(done.bodyText).toContain("Dag Laura,");
		expect(done.bodyHtml).not.toContain("data-juno-variable");
	});

	it("takes the client's name when the draft is filed under one", async () => {
		const client = await clientsService.create({ name: "obet" }, db);
		const draft = await outbox.createDraft(
			{
				accountId,
				to: [{ name: null, address: "info@obet.be" }],
				subject: "Offerte",
				bodyText: "Geachte {{client_name}},",
				bodyHtml: `<p>Geachte ${chipHtml("client_name")},</p>`,
			},
			db,
		);
		await outbox.updateDraft(draft.id, { clientId: client.id }, db);
		await outbox.requestSend(draft.id, db);
		await sender.processQueue(db);
		expect(sent[0]!.text).toBe("Geachte obet,");
		expect(sent[0]!.html).toContain("Geachte obet,");
	});

	it("shows the filled message when its preview is drawn, and refuses the gap there too", async () => {
		const ok = await draftWithChips([{ name: "Laura Janssens", address: "laura@obet.be" }]);
		const review = await outbox.reviewForSend(ok.id, db);
		expect(review.preview).toContain("Dag Laura,");
		expect(review.preview).not.toContain("{{");
		const gap = await draftWithChips([{ name: null, address: "info@obet.be" }]);
		await expect(outbox.reviewForSend(gap.id, db)).rejects.toThrow(/no value/);
	});
});

/**
 * The canvas draws its tokens as chips and writes them back as tokens
 * (src/features/templates/mail/canvas/variable-chips.ts), so what a styled
 * mail holds and what it sends is what it was before there were chips.
 */
describe("sending a styled mail with variables", () => {
	const to = [{ name: "Laura Janssens", address: "laura@obet.be" }];

	/** A canvas with one text and one heading. The ids are fixed, so two of them compile to the same markup. */
	function canvas(html: string, title: string): MailLayout {
		const layout = emptyLayout();
		const [body] = layout.children;
		if (body?.kind !== "container") throw new Error("An empty canvas starts with a section.");
		body.id = "section";
		body.children.push(
			{ ...newBlock("text"), id: "text", html } as (typeof body.children)[number],
			{ ...newBlock("heading"), id: "heading", content: title } as (typeof body.children)[number],
		);
		return layout;
	}

	async function send(html: string, title: string): Promise<OutgoingMessage> {
		const draft = await outbox.createDraft({ accountId, to, subject: "Offerte", layout: canvas(html, title) }, db);
		expect(JSON.stringify(draft.layout)).toContain(JSON.stringify(html).slice(1, -1));
		expect(draft.bodyHtml).not.toContain("data-juno-variable");
		await outbox.requestSend(draft.id, db);
		await sender.processQueue(db);
		return sent.pop()!;
	}

	it("sends the very message the values typed out would be", async () => {
		const variables = await send('Dag <b>{{first_name}}</b>, <a href="https://juno.test">van {{my_name}}</a>', "Voor {{first_name}}");
		const typed = await send('Dag <b>Laura</b>, <a href="https://juno.test">van Nathan Peeters</a>', "Voor Laura");
		expect(variables.html).toBe(typed.html);
		// The text twin writes a heading in capitals. The value goes in after that.
		expect(typed.text).toContain("VOOR LAURA");
		expect(variables.text).toBe(typed.text.replace("VOOR LAURA", "VOOR Laura"));
		expect(variables.html).toContain("Dag <b>Laura</b>");
	});

	it("still stops a send for braces that name nothing", async () => {
		const draft = await outbox.createDraft({ accountId, to, subject: "Offerte", layout: canvas("Dag {{voornaam}}", "Titel") }, db);
		await expect(outbox.requestSend(draft.id, db)).rejects.toThrow(/voornaam/);
		const shouted = await outbox.createDraft({ accountId, to, subject: "Offerte", layout: canvas("Dag {{FIRST_NAME}}", "Titel") }, db);
		await expect(outbox.requestSend(shouted.id, db)).rejects.toThrow(/FIRST_NAME/);
		expect(sent).toHaveLength(0);
	});
});
