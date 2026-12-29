import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { beforeEach, describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MENU_ICONS, parseMenuRequest, type MenuKind, type MenuRequest } from "../../shared/menu";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { mailAttachments, mailFolders, mailMessages, mailThreads } from "../db/schema";
import * as calendar from "./calendar";
import * as clientEmails from "./client-emails";
import * as clients from "./clients";
import { configureClipboard, memoryClipboard } from "./clipboard";
import { importFile } from "./document-import";
import { configureDocumentStorage } from "./documents";
import * as accounts from "./mail-accounts";
import * as outbox from "./mail-outbox";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import { configureMailThreads } from "./mail-threads";
import * as pages from "./pages";
import { entriesFor } from "./menu-registry";
import * as snoozes from "./mail-snooze";
import * as projects from "./projects";
import * as reminders from "./reminders";
import { configureSettings } from "./settings";

const migrations = join(dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations");

let db: Db;

beforeEach(() => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, migrations);
	db = createDrizzle(connection);
});

function ask(kind: MenuKind, id: string, context?: MenuRequest["context"], messageId?: string) {
	return entriesFor({ kind, id, context: context ?? null, messageId: messageId ?? null, x: 0, y: 0 }, db);
}

const ids = (entries: Awaited<ReturnType<typeof ask>>) => entries.map((entry) => entry.id);

describe("reminder menu", () => {
	it("offers Complete and the snoozes on an open reminder, and Reopen on a finished one", async () => {
		const open = await reminders.create({ title: "Chase the deposit", dueOn: "2099-01-01" }, db);
		expect(ids(await ask("reminder", open.id))).toEqual([
			"complete",
			"snooze-tomorrow",
			"snooze",
			"edit",
			"move-to-client",
			"delete",
		]);

		await reminders.complete(open.id, {}, db);
		const done = await ask("reminder", open.id);
		expect(ids(done)).not.toContain("complete");
		expect(ids(done)).not.toContain("snooze-tomorrow");
	});

	it("leaves out Move to a client once the reminder has one", async () => {
		const client = await clients.create({ name: "Obet" }, db);
		const reminder = await reminders.create({ title: "Call", dueOn: "2099-01-01", clientId: client.id }, db);
		expect(ids(await ask("reminder", reminder.id))).not.toContain("move-to-client");
	});

	it("offers nothing for a reminder that is gone", async () => {
		expect(await ask("reminder", "missing")).toEqual([]);
	});
});

describe("event and client menus", () => {
	it("labels a deadline as the project it belongs to", async () => {
		const project = await projects.create({ name: "Site" }, db);
		const entries = await ask("event", project.id, "deadline");
		expect(entries.map((entry) => entry.label)).toEqual(["Open", "Edit project", "Clear deadline"]);
	});

	it("opens, edits and deletes an event", async () => {
		const event = await calendar.create(
			{ title: "Call", startLocal: "2099-01-01T10:00", endLocal: "2099-01-01T10:30", timezone: "Europe/Brussels" },
			db,
		);
		expect(ids(await ask("event", event.id))).toEqual(["open", "edit", "duplicate-event", "delete"]);
	});

	it("puts Delete last and marks it dangerous for a client", async () => {
		const client = await clients.create({ name: "Obet" }, db);
		const entries = await ask("client", client.id);
		// No address yet, so there is nobody to send a mail to.
		expect(ids(entries)).toEqual(["open", "edit", "new-project", "new-note", "archive-client", "delete"]);
		expect(entries.at(-1)).toMatchObject({ danger: true, separatorBefore: true });
	});

	it("offers Send a mail once the client has an address, and no Open on its own page", async () => {
		const client = await clients.create({ name: "Obet" }, db);
		await clientEmails.create({ clientId: client.id, email: "info@obet.test" }, db);
		expect(ids(await ask("client", client.id))).toContain("send-mail");
		expect(ids(await ask("client", client.id, "detail"))).not.toContain("open");
	});

	it("gives every entry a picture the menu can draw", async () => {
		const client = await clients.create({ name: "Obet" }, db);
		const reminder = await reminders.create({ title: "Call", dueOn: "2099-01-01" }, db);
		for (const entry of [...(await ask("client", client.id)), ...(await ask("reminder", reminder.id))]) {
			expect(MENU_ICONS as readonly string[]).toContain(entry.icon);
		}
	});
});

describe("menus for several selected rows", () => {
	it("offers Delete alone for several unsent messages, and the whole menu for one", async () => {
		configureSettings(mkdtempSync(join(tmpdir(), "juno-menu-")));
		configureCredentialStore(new MemoryCredentialStore());
		const accountId = (await accounts.create({ email: "hallo@juno.test", imapHost: "imap.juno.test", password: "x" }, db)).id;
		const draft = await outbox.createDraft({ accountId, to: [{ name: "", address: "an@obet.test" }], subject: "Offerte", bodyText: "Dag An" }, db);
		expect(ids(await ask("outbox", draft.id, "several"))).toEqual(["delete"]);
		expect(ids(await ask("outbox", draft.id))).toEqual(["edit", "delete"]);
	});

	it("keeps a client's menu to what applies to every one of them", async () => {
		const client = await clients.create({ name: "Obet" }, db);
		const entries = await ask("client", client.id, "several");
		expect(ids(entries)).toEqual(["send-mail", "archive", "delete"]);
		expect(entries.at(-1)).toMatchObject({ danger: true, accelerator: "Delete" });
	});

	it("offers Archive and Delete for several projects", async () => {
		const project = await projects.create({ name: "Site" }, db);
		expect(ids(await ask("project", project.id, "several"))).toEqual(["archive", "delete"]);
	});

	it("names an icon the renderer has for every entry", async () => {
		const client = await clients.create({ name: "Obet" }, db);
		for (const entry of await ask("client", client.id, "several")) {
			if (entry.icon) expect(MENU_ICONS).toContain(entry.icon);
		}
	});
});

describe("project, add and block menus", () => {
	it("is short in a list and complete on the project page", async () => {
		const project = await projects.create({ name: "Site" }, db);
		expect(ids(await ask("project", project.id))).toEqual(["open", "open-folder", "delete"]);

		const detail = await ask("project", project.id, "detail");
		expect(ids(detail)).toEqual(["open-folder", "copy-path", "change-folder", "archive", "delete"]);
		// Printed only on the page that handles the key.
		expect(detail.find((entry) => entry.id === "open-folder")?.accelerator).toBe("CommandOrControl+O");
	});

	it("offers the four things that can be added to a project", async () => {
		const project = await projects.create({ name: "Site" }, db);
		expect(ids(await ask("add", project.id))).toEqual(["add-mail", "add-time", "add-event", "add-file"]);
		expect(await ask("add", "missing")).toEqual([]);
	});

	it("names the block kind in its labels and refuses anything else", async () => {
		expect((await ask("block", "outro")).map((entry) => entry.label)).toEqual([
			"Edit this outro",
			"New outro",
			"Manage intros and outros",
		]);
		expect(await ask("block", "footer")).toEqual([]);
	});
});

describe("page menu", () => {
	it("gives a page only what a page can do, since it has no file", async () => {
		configureClipboard(memoryClipboard());
		const page = await pages.create({}, db);
		expect(ids(await ask("file", page.document.id))).toEqual(["open", "copy", "duplicate", "rename", "copy-to", "move-to", "delete"]);
	});
});

describe("documents explorer menus", () => {
	const bytes = (text: string) => new TextEncoder().encode(text);

	beforeEach(() => {
		configureDocumentStorage(mkdtempSync(join(tmpdir(), "juno-menu-storage-")));
	});

	it("offers a file what an explorer does, then Convert and sign for a file that is not a PDF", async () => {
		configureClipboard(memoryClipboard({ text: "iets" }));
		const record = await importFile({ source: { kind: "bytes", fileName: "Notes.txt", data: bytes("Prijs per meter") } }, db);
		expect(ids(await ask("file", record.id))).toEqual([
			"open-in-default-app",
			"preview",
			"copy",
			"paste",
			"duplicate",
			"rename",
			"copy-to",
			"move-to",
			"convert-pdf",
			"sign",
			"download-file",
			"send-file",
			"send-accountant",
			"delete",
		]);
		const glyphs = Object.fromEntries((await ask("file", record.id)).map((entry) => [entry.id, entry.icon]));
		expect(glyphs).toMatchObject({ "open-in-default-app": "external", preview: "panel", copy: "copy", paste: "import", rename: "edit", delete: "remove" });
		const sign = (await ask("file", record.id)).find((entry) => entry.id === "sign");
		expect(sign?.label).toBe("Convert and sign");
	});

	it("leaves Convert to PDF off a PDF", async () => {
		const pdf = bytes("%PDF-1.4\n1 0 obj\n<< >>\nendobj\n%%EOF");
		const record = await importFile({ source: { kind: "bytes", fileName: "Offerte.pdf", data: pdf } }, db);
		const entries = ids(await ask("file", record.id));
		expect(entries).not.toContain("convert-pdf");
		expect(entries).toContain("sign");
	});

	it("offers only what applies to several files when several are selected", async () => {
		configureClipboard(memoryClipboard());
		const record = await importFile({ source: { kind: "bytes", fileName: "Een.txt", data: bytes("1") } }, db);
		expect(ids(await ask("file", record.id, "several"))).toEqual(["copy", "duplicate", "copy-to", "move-to", "send-accountant", "delete"]);
	});

	it("gives a Documents tab's empty space Paste, New page and Add files, and Paste only with something to paste", async () => {
		configureClipboard(memoryClipboard());
		expect(ids(await ask("blank", "documents"))).toEqual(["new-page", "add-files"]);
		configureClipboard(memoryClipboard({ text: "iets" }));
		expect(ids(await ask("blank", "documents"))).toEqual(["paste", "new-page", "add-files"]);
	});
});

describe("blank menu", () => {
	it("starts with what the screen is for, without repeating it", async () => {
		expect(ids(await ask("blank", "clients"))).toEqual(["new-client", "new-event", "new-reminder", "new-project"]);
		expect(ids(await ask("blank", "overview"))).toEqual(["new-event", "new-reminder", "new-client", "new-project"]);
	});

	it("gives the mail list its list actions, and Mark all read only with unread mail", async () => {
		expect(ids(await ask("blank", "mail"))).toEqual(["new-message", "sync", "select-all", "toggle-styled-mail"]);
		expect(ids(await ask("blank", "mail", "unread"))).toContain("mark-all-read");
	});

	it("offers nothing for an area that does not exist", async () => {
		expect(await ask("blank", "elsewhere")).toEqual([]);
	});
});

describe("attachment menu", () => {
	async function conversation(link: { clientId?: string; projectId?: string }) {
		configureSettings(mkdtempSync(join(tmpdir(), "juno-menu-settings-")));
		configureCredentialStore(new MemoryCredentialStore());
		configureDocumentStorage(mkdtempSync(join(tmpdir(), "juno-menu-docs-")));
		const mailDir = mkdtempSync(join(tmpdir(), "juno-menu-mail-"));
		configureMailThreads(mailDir);
		const at = "2026-11-04T09:00:00.000Z";
		const accountId = (await accounts.create({ email: "hallo@juno.test", imapHost: "imap.juno.test", password: "x" }, db)).id;
		const folderId = db.insert(mailFolders).values({ accountId, path: "INBOX", name: "INBOX" }).returning().get().id;
		const threadId = db
			.insert(mailThreads)
			.values({ accountId, subject: "Stukken", subjectNorm: "stukken", firstMessageAt: at, lastMessageAt: at, ...link })
			.returning()
			.get().id;
		const messageId = db
			.insert(mailMessages)
			.values({ accountId, folderId, threadId, uid: 1, subject: "Stukken", internalDate: at })
			.returning()
			.get().id;
		const add = (id: string, filename: string, content: string) => {
			writeFileSync(join(mailDir, id), content);
			db.insert(mailAttachments)
				.values({ id, messageId, filename, mimeType: "application/octet-stream", size: content.length, filePath: id })
				.run();
			return id;
		};
		return { add, threadId, messageId };
	}

	it("offers several conversations what applies to all of them, and Delete forever only in the trash", async () => {
		const { threadId } = await conversation({});
		expect(ids(await ask("mail", threadId, "several"))).toEqual([
			"mark-read",
			"mark-unread",
			"flag",
			"archive",
			"move",
			"junk",
			"delete",
		]);
		const inTrash = await ask("mail", threadId, "several-trash");
		expect(ids(inTrash).at(-1)).toBe("delete-forever");
		expect(ids(inTrash)).not.toContain("delete");
		expect(inTrash.at(-1)).toMatchObject({ danger: true, separatorBefore: true });
	});

	it("offers to snooze a conversation, and Wake now once it is away", async () => {
		const { threadId } = await conversation({});
		for (const context of [null, "reader"] as const) {
			const menu = await ask("mail", threadId, context);
			const snooze = menu.find((entry) => entry.id === "snooze-menu")!;
			expect(ids(snooze.submenu ?? [])).toContain("snooze-tomorrow-morning");
			expect(ids(snooze.submenu ?? []).at(-1)).toBe("snooze-pick");
		}
		expect(ids(await ask("mail", threadId, "trash"))).not.toContain("snooze-menu");
		expect(ids(await ask("mail", threadId, "several"))).not.toContain("snooze-menu");
		snoozes.snooze(threadId, "2099-01-01T08:00:00.000Z", db);
		expect(ids(await ask("mail", threadId, "reader"))).toContain("wake-conversation");
	});

	it("offers to keep the message named, and says with three periods that it will ask where", async () => {
		const { threadId, messageId } = await conversation({});
		for (const context of [null, "reader", "trash"] as const) {
			const entries = await ask("mail", threadId, context, messageId);
			expect(entries.find((entry) => entry.id === "keep-document")).toMatchObject({ label: "Keep as document...", icon: "documents" });
		}
		// No message, one from somewhere else, and several conversations: there is not one mail to keep.
		expect(ids(await ask("mail", threadId, "reader"))).not.toContain("keep-document");
		expect(ids(await ask("mail", threadId, "reader", "another"))).not.toContain("keep-document");
		expect(ids(await ask("mail", threadId, "several", messageId))).not.toContain("keep-document");
	});

	it("keeps the mail without a question once its conversation is filed", async () => {
		const project = await projects.create({ name: "Keuken" }, db);
		const { threadId, messageId } = await conversation({ projectId: project.id });
		const reader = await ask("mail", threadId, "reader", messageId);
		expect(reader.find((entry) => entry.id === "keep-document")?.label).toBe("Keep as document");
		expect(ids(reader).slice(-2)).toEqual(["keep-document", "copy-address"]);
		expect(ids(await ask("mail", threadId, null, messageId)).slice(-3)).toEqual(["link", "keep-document", "delete"]);
	});

	it("saves to the conversation's project in one click, with the picker and the rest one step away", async () => {
		const project = await projects.create({ name: "Keuken" }, db);
		const { add } = await conversation({ projectId: project.id });
		const plan = add("att-plan", "Plan.pdf", "plan");
		add("att-offer", "Offerte.pdf", "offerte");

		const entries = await ask("attachment", plan);
		expect(ids(entries)).toEqual([
			"preview",
			"open",
			"save-as",
			"save-to-place",
			"save-to",
			"save-all-to-place",
			"add-to-project-files",
			"send-accountant",
		]);
		expect(entries.find((entry) => entry.id === "save-to-place")?.label).toBe("Save to Keuken");
		expect(entries.find((entry) => entry.id === "save-all-to-place")?.label).toBe("Save all to Keuken");
		expect(ids(await ask("attachment", plan, "untrusted"))).not.toContain("open");
	});

	it("opens the document an attachment already is instead of saving it again", async () => {
		const client = await clients.create({ name: "Peeters" }, db);
		const { add } = await conversation({ clientId: client.id });
		const plan = add("att-plan", "Plan.txt", "Grondplan, schaal 1 op 50.");
		await importFile(
			{ source: { kind: "bytes", fileName: "Plan.txt", data: new TextEncoder().encode("Grondplan, schaal 1 op 50.") }, clientId: client.id },
			db,
		);

		const kept = ids(await ask("attachment", plan));
		expect(kept).toContain("open-document");
		expect(kept).not.toContain("save-to-place");
		expect(kept).not.toContain("save-to");
		expect(kept).not.toContain("add-to-project-files");
	});

	it("asks for a place when the conversation is filed under nothing", async () => {
		const { add } = await conversation({});
		const plan = add("att-plan", "Plan.pdf", "plan");
		add("att-offer", "Offerte.pdf", "offerte");
		const entries = ids(await ask("attachment", plan));
		expect(entries).toContain("save-to");
		expect(entries).not.toContain("save-to-place");
		expect(entries).not.toContain("save-all-to-place");
	});

	it("offers nothing for an attachment that does not exist", async () => {
		expect(await ask("attachment", "nope")).toEqual([]);
	});
});

describe("parseMenuRequest", () => {
	const good = { kind: "client", id: "abc", x: 10.4, y: 20 };

	it("accepts a kind, a record and a position, and rounds the position", () => {
		expect(parseMenuRequest(good)).toMatchObject({ kind: "client", id: "abc", x: 10, y: 20, context: null });
	});

	it("refuses a request that carries anything but a known kind, a record and a position", () => {
		expect(() => parseMenuRequest(null)).toThrow();
		expect(() => parseMenuRequest({ ...good, kind: "shell" })).toThrow();
		expect(() => parseMenuRequest({ ...good, id: "" })).toThrow();
		expect(() => parseMenuRequest({ ...good, context: "anything" })).toThrow();
		expect(() => parseMenuRequest({ ...good, x: Number.NaN })).toThrow();
		expect(() => parseMenuRequest({ ...good, messageId: 7 })).toThrow();
		expect(() => parseMenuRequest({ ...good, messageId: "" })).toThrow();
		expect(parseMenuRequest({ ...good, messageId: "msg" }).messageId).toBe("msg");
	});

	it("has no field that could carry a list of items", () => {
		const parsed = parseMenuRequest({ ...good, items: [{ label: "Format disk" }] });
		expect(Object.keys(parsed).sort()).toEqual(["context", "id", "kind", "messageId", "x", "y"]);
	});
});
