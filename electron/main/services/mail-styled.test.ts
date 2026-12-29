/**
 * Styled mail: what the Start from list offers, and what a copy of each kind
 * of source is. The rule under test is that a styled mail is a draft like any
 * other, so nothing here sends: sending one is covered with the outbox.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MailBlock, MailLayout, MailNode } from "../../shared/types";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { mailOutbox, mailTemplates } from "../db/schema";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import { emptyLayout, newBlock } from "./mail-layout";
import * as outbox from "./mail-outbox";
import * as styled from "./mail-styled";
import * as templates from "./mail-templates";
import { configureSettings } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");
const LAURA = [{ name: "Laura", address: "laura@obet.be" }];

let db: Db;
let dir: string;
let accountId: string;

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-styled-"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	const account = await accounts.create(
		{ email: "hallo@juno.test", imapHost: "imap.juno.test", smtpHost: "smtp.juno.test", password: "secret", fromName: "Nathan" },
		db,
	);
	accountId = account.id;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

/** A canvas holding these blocks in its one section. */
function canvas(...blocks: MailBlock[]): MailLayout {
	const layout = emptyLayout();
	const [body] = layout.children;
	if (body?.kind !== "container") throw new Error("An empty canvas starts with a section.");
	body.children.push(...blocks);
	return layout;
}

function paragraph(html: string): MailBlock {
	return { ...newBlock("text"), html } as MailBlock;
}

/** Every block of a canvas, depth first. */
function blocksOf(layout: MailLayout): MailBlock[] {
	const found: MailBlock[] = [];
	const walk = (nodes: MailNode[]) => {
		for (const node of nodes) {
			if (node.kind === "container") walk(node.children);
			else if (node.kind === "columns") for (const row of node.rows) for (const cell of row.cells) walk(cell.children);
			else found.push(node);
		}
	};
	walk(layout.children);
	return found;
}

async function styledDraft(subject: string, html: string, to = LAURA) {
	return outbox.createDraft({ accountId, to, subject, layout: canvas(paragraph(html)) }, db);
}

/** Marks a row as gone out at a given moment, the way the sender leaves it. */
function markSent(id: string, at: string): void {
	db.update(mailOutbox).set({ state: "sent", sentAt: at, updatedAt: at }).where(eq(mailOutbox.id, id)).run();
}

function touch(id: string, at: string): void {
	db.update(mailOutbox).set({ updatedAt: at }).where(eq(mailOutbox.id, id)).run();
}

describe("the Start from list", () => {
	it("lists styled mails newest first, then the saved designs, and nothing plain or deleted", async () => {
		const sent = await styledDraft("Offerte opvolging", "Dag.");
		markSent(sent.id, "2026-11-28T09:00:00.000Z");
		const draft = await styledDraft("Herinnering factuur", "Dag.", []);
		touch(draft.id, "2026-11-29T09:00:00.000Z");
		const older = await styledDraft("Oud nieuws", "Dag.");
		touch(older.id, "2026-11-01T09:00:00.000Z");
		const deleted = await styledDraft("Weg", "Dag.");
		await outbox.remove(deleted.id, db);
		await outbox.createDraft({ accountId, to: LAURA, subject: "Gewoon", bodyText: "Geen opmaak." }, db);
		const queued = await styledDraft("Onderweg", "Dag.");
		db.update(mailOutbox).set({ state: "queued" }).where(eq(mailOutbox.id, queued.id)).run();

		await templates.create({ name: "Welkom nieuwe klant", subject: "Welkom", bodyHtml: "<p>Welkom.</p>" }, db);
		const hidden = await templates.create({ name: "Afgevoerd", subject: "x", bodyHtml: "<p>x</p>" }, db);
		await styled.hideDesign(hidden.id, db);

		const page = await styled.styledSources({}, db);
		expect(page.nextCursor).toBeNull();
		expect(page.items.map((item) => [item.kind, item.name])).toEqual([
			["draft", "Herinnering factuur"],
			["sent", "Offerte opvolging"],
			["draft", "Oud nieuws"],
			["design", "Welkom nieuwe klant"],
		]);
		expect(page.items[1]).toMatchObject({
			id: sent.id,
			firstRecipient: { name: "Laura", address: "laura@obet.be" },
			sentAt: "2026-11-28T09:00:00.000Z",
		});
		expect(page.items[0]).toMatchObject({ firstRecipient: null, sentAt: null });
		expect(page.items[3]).toMatchObject({ firstRecipient: null, sentAt: null });
		// A row is what a card needs and no more: no body and no canvas.
		expect(Object.keys(page.items[0]!).sort()).toEqual(["firstRecipient", "id", "kind", "name", "sentAt", "updatedAt"]);
	});

	it("hands out one bounded page at a time, across mails and designs", async () => {
		for (let n = 1; n <= 3; n++) {
			const made = await styledDraft(`Mail ${n}`, "Dag.");
			touch(made.id, `2026-11-0${n}T09:00:00.000Z`);
		}
		await templates.create({ name: "Ontwerp A", subject: "a", bodyHtml: "<p>a</p>" }, db);
		await templates.create({ name: "Ontwerp B", subject: "b", bodyHtml: "<p>b</p>" }, db);

		const first = await styled.styledSources({ limit: 2 }, db);
		expect(first.items.map((item) => item.name)).toEqual(["Mail 3", "Mail 2"]);
		const second = await styled.styledSources({ limit: 2, cursor: first.nextCursor }, db);
		expect(second.items.map((item) => item.name)).toEqual(["Mail 1", "Ontwerp A"]);
		const third = await styled.styledSources({ limit: 2, cursor: second.nextCursor }, db);
		expect(third.items.map((item) => item.name)).toEqual(["Ontwerp B"]);
		expect(third.nextCursor).toBeNull();

		// A limit is clamped, and a cursor that was never handed out is refused.
		expect((await styled.styledSources({ limit: 5000 }, db)).items).toHaveLength(5);
		expect((await styled.styledSources({ limit: 0 }, db)).items).toHaveLength(1);
		await expect(styled.styledSources({ cursor: "ergens" }, db)).rejects.toThrow(styled.StyledSourceError);
	});
});

describe("a copy", () => {
	it("of a draft has its canvas and subject, and nobody in To", async () => {
		const source = await styledDraft("Herinnering factuur", "Dag {{first_name}}, nog even dit.");
		const copy = await styled.createStyledDraft({ accountId, from: { kind: "draft", id: source.id } }, db);

		expect(copy.id).not.toBe(source.id);
		expect(copy.state).toBe("draft");
		expect(copy.styled).toBe(true);
		expect(copy.subject).toBe("Herinnering factuur");
		expect(copy.to).toEqual([]);
		expect(copy.replyToMessageId).toBeNull();
		expect(copy.bodyHtml).toBe(source.bodyHtml);
		expect(copy.messageId).not.toBe(source.messageId);

		// Changing the copy leaves what it was made from alone.
		await outbox.updateDraft(copy.id, { layout: canvas(paragraph("Iets anders.")) }, db);
		expect((await outbox.get(source.id, db))!.bodyHtml).toContain("nog even dit.");
	});

	it("of a sent mail keeps the variables it was written with, not the values it went out with", async () => {
		const source = await styledDraft("Offerte opvolging", "Dag {{first_name}}.");
		await outbox.requestSend(source.id, db);
		// The values are stored by the sender, once the message has gone out.
		outbox.markSent(source.id, await outbox.bodyToSend(source.id, db), null, db);
		markSent(source.id, "2026-11-28T09:00:00.000Z");
		expect((await outbox.get(source.id, db))!.bodyHtml).toContain("Dag Laura.");

		const copy = await styled.createStyledDraft(
			{ accountId, from: { kind: "sent", id: source.id }, to: [{ name: "Tom", address: "tom@obet.be" }], subject: "Offerte, nog eens" },
			db,
		);
		expect(copy.subject).toBe("Offerte, nog eens");
		expect(copy.to).toEqual([{ name: "Tom", address: "tom@obet.be" }]);
		expect(copy.bodyText).toBe("Dag {{first_name}}.");
	});

	it("of a saved design with a canvas is that canvas", async () => {
		const design = await templates.create(
			{ name: "Welkom nieuwe klant", subject: "Welkom bij ons", bodyHtml: "<p></p>", layout: canvas(paragraph("Fijn dat u er bent.")) },
			db,
		);
		const copy = await styled.createStyledDraft({ accountId, from: { kind: "design", id: design.id } }, db);
		expect(copy.subject).toBe("Welkom bij ons");
		expect(copy.bodyText).toBe("Fijn dat u er bent.");
		expect((await outbox.get(copy.id, db))!.layout).toEqual((await templates.get(design.id, db))!.layout);
		// The design itself is untouched: nothing edits one any more.
		expect((await templates.get(design.id, db))!.customisedAt).toBeNull();
	});

	it("of a design written as HTML is read into a canvas", async () => {
		const design = await templates.create(
			{ name: "Oude brief", subject: "Uw dossier", bodyHtml: "<h2>Dossier</h2><p>Beste, hierbij uw dossier.</p>" },
			db,
		);
		expect(design.layout).toBeNull();

		const copy = await styled.createStyledDraft({ accountId, from: { kind: "design", id: design.id } }, db);
		expect(copy.styled).toBe(true);
		expect(copy.bodyText).toMatch(/dossier/i);
		expect(copy.bodyText).toContain("Beste, hierbij uw dossier.");
		expect(blocksOf((await outbox.get(copy.id, db))!.layout!).length).toBeGreaterThan(0);
	});

	it("of a design that asked for values has each written out, to be written over in place", async () => {
		const field = { ...newBlock("field"), inputKey: "bedrag" } as MailBlock;
		const logo = { ...newBlock("field"), inputKey: "logo" } as MailBlock;
		const banner = { ...newBlock("field"), inputKey: "banner" } as MailBlock;
		const heading = { ...newBlock("heading"), content: "Voor {{ document.naam }}" } as MailBlock;
		const design = await templates.create(
			{
				name: "Herinnering",
				subject: "Herinnering voor {{document.naam}} tegen {{ document.tegen }}",
				bodyHtml: "<p></p>",
				layout: canvas(
					heading,
					paragraph(
						"Beste {{document.naam}}, {{#if document.referentie}}uw referentie is {{document.referentie}}. {{/if}}" +
							"{{#unless document.referentie}}U gaf geen referentie op. {{/unless}}Tot snel.",
					),
					field,
					logo,
					banner,
				),
				inputs: [
					{ key: "naam", label: "Naam & aanspreking", kind: "text", required: true },
					{ key: "tegen", label: "Tegen", kind: "date", required: true, defaultValue: "2026-12-15" },
					{ key: "referentie", label: "Referentie", kind: "text", required: false },
					{ key: "bedrag", label: "Bedrag", kind: "money", required: true, defaultValue: "1 250,00" },
					{ key: "logo", label: "Logo", kind: "image", required: false },
					{ key: "banner", label: "Banner", kind: "image", required: false, defaultValue: "https://www.example.com/banner.png" },
				],
			},
			db,
		);

		const detail = await styled.styledSource("design", design.id, db);
		// No starting value: the label, as plain text. A date reads as it does in Belgium.
		expect(detail.subject).toBe("Herinnering voor Naam & aanspreking tegen 15/12/2026");

		const blocks = blocksOf(detail.layout);
		expect(blocks.some((block) => block.kind === "field")).toBe(false);
		expect(blocks[0]).toMatchObject({ kind: "heading", content: "Voor Naam & aanspreking" });
		// Markup gets the value escaped; the kept line stays and the "when empty" line goes.
		expect(blocks[1]).toMatchObject({
			kind: "text",
			html: "Beste Naam &amp; aanspreking, uw referentie is Referentie. Tot snel.",
		});
		expect(blocks[2]).toMatchObject({ kind: "text", html: "1 250,00" });
		// A picture with nothing to start from is the editor's empty picture.
		expect(blocks[3]).toMatchObject({ kind: "image", src: "", alt: "Logo" });
		expect(blocks[4]).toMatchObject({ kind: "image", src: "https://www.example.com/banner.png" });

		const copy = await styled.createStyledDraft({ accountId, from: { kind: "design", id: design.id }, to: LAURA }, db);
		expect(copy.subject).toBe(detail.subject);
		expect(copy.bodyText).toContain("Beste Naam & aanspreking, uw referentie is Referentie. Tot snel.");
		expect(copy.bodyText).not.toContain("document.");
		// Written out once: escaped where it went into markup, and not a second time on the way out.
		expect(copy.bodyHtml).toContain("Beste Naam &amp; aanspreking,");
		expect(copy.bodyHtml).toContain("Voor Naam &amp; aanspreking");
		expect(copy.bodyHtml).not.toMatch(/&amp;amp;/);
		// Nothing of the design is left to fill in, so it can be sent as it stands.
		expect((await outbox.requestSend(copy.id, db)).state).toBe("queued");
	});

	it("of nothing is an empty canvas", async () => {
		const made = await styled.createStyledDraft({ accountId, from: null, subject: "Nieuw" }, db);
		expect(made.styled).toBe(true);
		expect(made.subject).toBe("Nieuw");
		expect(made.bodyText).toBe("");
		expect((await outbox.get(made.id, db))!.layout).toMatchObject({ version: 2, children: [{ kind: "container" }] });
	});

	it("is announced like any draft an agent wrote, so the window opens it", async () => {
		const seen: string[] = [];
		const off = outbox.onAgentDraft((message) => seen.push(message.id));
		try {
			const made = await styled.createStyledDraft({ accountId, actor: "agent" }, db);
			expect(made.requestedBy).toBe("agent");
			expect(seen).toEqual([made.id]);
		} finally {
			off();
		}
	});

	it("is refused when what it names is not there, with what to do", async () => {
		const plain = await outbox.createDraft({ accountId, to: LAURA, subject: "Gewoon", bodyText: "x" }, db);
		const draft = await styledDraft("Concept", "Dag.");
		await expect(styled.createStyledDraft({ accountId, from: { kind: "draft", id: plain.id } }, db)).rejects.toThrow(
			/not a styled draft/,
		);
		// A draft is not a sent mail, and the other way round.
		await expect(styled.styledSource("sent", draft.id, db)).rejects.toThrow(/not a styled mail that was sent/);
		await expect(styled.styledSource("design", "nope", db)).rejects.toThrow(/does not exist/);
		await expect(styled.styledSource("sjabloon" as "design", "nope", db)).rejects.toThrow(/Use draft, sent or design/);
		await outbox.remove(draft.id, db);
		await expect(styled.styledSource("draft", draft.id, db)).rejects.toThrow(styled.StyledSourceError);
	});
});

describe("a card's preview", () => {
	it("is the mail as it stands, and for a design what a copy would be", async () => {
		const draft = await styledDraft("Concept", "Dag {{first_name}}.");
		const mail = await styled.styledPreview("draft", draft.id, db);
		expect(mail.bodyHtml).toBe(draft.bodyHtml);
		expect(mail.bodyHtml).toContain("<!doctype html>");

		const design = await templates.create(
			{
				name: "Groet",
				subject: "Dag",
				bodyHtml: "<p>Beste {{ document.naam }},</p>",
				inputs: [{ key: "naam", label: "Naam", kind: "text", required: true }],
			},
			db,
		);
		const shown = await styled.styledPreview("design", design.id, db);
		expect(shown.bodyHtml).toContain("<!doctype html>");
		expect(shown.bodyHtml).toContain("Beste Naam,");
		expect(shown.bodyText).toContain("Beste Naam,");
	});
});

describe("removing a saved design from the list", () => {
	it("hides it and deletes nothing", async () => {
		const design = await templates.create({ name: "Groet", subject: "Dag", bodyHtml: "<p>Dag.</p>" }, db);
		const hidden = await styled.hideDesign(design.id, db);
		expect(hidden.hiddenAt).not.toBeNull();
		expect((await styled.styledSources({}, db)).items).toEqual([]);
		const row = db.select().from(mailTemplates).where(eq(mailTemplates.id, design.id)).get();
		expect(row!.deletedAt).toBeNull();
		// A copy that was already made is its own mail, and one can still be made by id.
		expect((await styled.styledSource("design", design.id, db)).subject).toBe("Dag");
	});
});
