/**
 * Keeping a mail as a document in `npm run smoke` (decision 103). Never loaded
 * outside it.
 *
 * The right-click menus are the platform's, which a page cannot click, so the
 * walk answers `menu.show` itself while it runs: the request goes through the
 * same check and the same registry, the item has to be on the menu with the
 * label expected, and the page is told it was chosen. Everything after that is
 * the application: the question, the printing and the toast.
 */
import { ipcMain, type WebContents } from "electron";
import { parseMenuRequest } from "../shared/menu";
import type { DocumentRecord } from "../shared/types";
import { registerMenuIpc } from "./ipc/menu";
import * as documents from "./services/documents";
import * as threads from "./services/mail-threads";
import { entriesFor } from "./services/menu-registry";

type KeepMailWalk = {
	contents: WebContents;
	/** The conversation open in the reader, filed under a project. */
	filed: { projectId: string; projectName: string };
	/** A conversation of one message, by its subject. It is filed under nothing for the walk, and put back after it. */
	looseSubject: string;
	shoot: (name: string) => Promise<void>;
};

const HELPERS = `
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	const until = async (find) => {
		for (let at = 0; at < 100; at++) {
			const found = find();
			if (found) return found;
			await wait(100);
		}
		return null;
	};
	const button = (text) => [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === text);
	const toastWith = (text) => [...document.querySelectorAll("[data-toast]")].find((el) => el.textContent.includes(text));
	const page = () => document.querySelector("[data-add-files][aria-label='Keep as document']");
	// "Kept <title> in <place>.": the title the application gave it, which a reply starts with Re:.
	const keptIn = (toast, place) => "kept:" + toast.textContent.slice("Kept ".length, toast.textContent.indexOf(" in " + place + "."));
	const toasts = () => [...document.querySelectorAll("[data-toast]")].map((el) => el.textContent).join(" / ");
	const pick = async (at, value) => {
		const select = page().querySelectorAll("select")[at];
		Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, value);
		select.dispatchEvent(new Event("change", { bubbles: true }));
		await wait(300);
	};
	const more = () => document.querySelector("main[data-shown] button[aria-label='More options']");
`;

export async function checkKeepMail({ contents, filed, looseSubject, shoot }: KeepMailWalk): Promise<void> {
	let expected = "";
	let wrong: string | null = null;
	ipcMain.removeHandler("menu.show");
	ipcMain.handle("menu.show", async (_event, raw: unknown) => {
		const entries = await entriesFor(parseMenuRequest(raw));
		const item = entries.find((entry) => entry.id === "keep-document");
		if (item?.label !== expected) {
			wrong = `the menu offered ${entries.map((entry) => entry.label).join(" | ")}, not ${expected}`;
			return { type: "none" };
		}
		return { type: "ui", action: "keep-document" };
	});

	async function step(what: string, label: string, script: string): Promise<string> {
		expected = label;
		const result: unknown = await contents.executeJavaScript(`(async () => { ${HELPERS} ${script} })()`);
		if (wrong) throw new Error(`Smoke: ${what}: ${wrong}`);
		if (typeof result !== "string" || !(result === "ok" || result.startsWith("kept:"))) throw new Error(`Smoke: ${what}: ${String(result)}`);
		return result.replace(/^kept:/, "");
	}

	async function takeKept(title: string, rows: DocumentRecord[]): Promise<void> {
		const kept = rows.find((row) => row.title === title);
		if (kept?.latestVersion?.mediaType !== "application/pdf") throw new Error(`Smoke: "${title}" was not kept as a PDF where it was said to be`);
		// What comes after counts files, so the walk leaves none behind.
		await documents.remove(kept.id);
	}

	// By the row on show: the sample mailbox is synced into several accounts, so one subject is several conversations.
	const looseId: unknown = await contents.executeJavaScript(
		`[...document.querySelectorAll("main[data-shown] li[data-row-id]")].find((el) => el.textContent.includes(${JSON.stringify(looseSubject)}))?.dataset.rowId ?? null`,
	);
	const loose = typeof looseId === "string" ? (await threads.getThread(looseId))?.summary : undefined;
	if (!loose) throw new Error(`Smoke: no conversation "${looseSubject}" to keep a mail from`);

	try {
		await threads.linkProject(loose.id, null);
		await threads.unlinkClient(loose.id);

		const filedTitle = await step(
			"keeping the open mail",
			"Keep as document",
			`if (!more()) return "no More options over the mail";
			more().click();
			const toast = await until(() => toastWith("Kept "));
			if (!toast) return "no toast, only " + toasts();
			if (page()) return "a filed conversation was asked where it goes";
			if (!toast.textContent.includes(${JSON.stringify(` in ${filed.projectName}. Its attachment is not in the PDF.`)})) return "the toast reads " + toast.textContent;
			if (![...toast.querySelectorAll("button")].some((el) => el.textContent.trim() === "Show")) return "the toast has no Show";
			return keptIn(toast, ${JSON.stringify(filed.projectName)});`,
		);
		await shoot("mail-keep-filed");
		await takeKept(filedTitle, await documents.list({ projectId: filed.projectId }));

		await step(
			"keeping a mail from the list",
			"Keep as document...",
			`const row = document.querySelector(${JSON.stringify(`main[data-shown] li[data-row-id="${loose.id}"]`)});
			if (!row) return "no row for the unfiled conversation";
			const box = row.getBoundingClientRect();
			row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.left + 40, clientY: box.top + 20 }));
			if (!(await until(page))) return "it was not asked where it goes";
			if (!page().textContent.includes(${JSON.stringify(`${looseSubject}, from `)})) return "the question does not name the mail";
			await until(() => page().querySelectorAll("select")[0]?.options.length > 1);
			return "ok";`,
		);
		await shoot("mail-keep-question");
		const filesTitle = await step(
			"keeping it in Files",
			"",
			`await pick(1, "");
			await pick(0, "");
			if (button("Keep the mail").disabled) return "Files is not an answer";
			button("Keep the mail").click();
			const toast = await until(() => toastWith(" in Files."));
			if (!toast) return "no toast, only " + toasts();
			return page() ? "the question stayed open" : keptIn(toast, "Files");`,
		);
		await takeKept(filesTitle, await documents.listUnfiled());

		// Filed in the same step, the open conversation shows its client at once.
		const clientTitle = await step(
			"keeping it under a client",
			"Keep as document...",
			`const row = document.querySelector(${JSON.stringify(`main[data-shown] li[data-row-id="${loose.id}"]`)});
			row.click();
			if (!(await until(() => [...document.querySelectorAll("main[data-shown] h2")].some((el) => el.textContent === ${JSON.stringify(looseSubject)})))) return "the conversation did not open";
			await wait(600);
			more().click();
			if (!(await until(page))) return "it was not asked where it goes";
			const client = await until(() => { const el = page().querySelectorAll("select")[0]; return el?.options.length > 1 ? el : null; });
			if (!client) return "no clients to choose from";
			const name = client.options[1].textContent;
			await pick(1, "");
			await pick(0, client.options[1].value);
			if (!page().textContent.includes("Also link this conversation to the client")) return "it does not offer to link the conversation";
			button("Keep the mail").click();
			const toast = await until(() => toastWith(" in " + name + "."));
			if (!toast) return "no toast naming " + name + ", only " + toasts();
			const title = keptIn(toast, name);
			return (await until(() => document.querySelector("main[data-shown] button[title='Open the client']"))) ? title : "the open conversation does not show its client";`,
		);
		const linked = (await threads.getThread(loose.id))?.summary;
		if (!linked?.clientId) throw new Error("Smoke: the conversation was not linked to the client the mail was kept under");
		await takeKept(clientTitle, await documents.list({ clientId: linked.clientId }));
		// Back to how the walk found it.
		if (loose.clientId) await threads.linkClient(loose.id, loose.clientId);
		else await threads.unlinkClient(loose.id);
		if (loose.projectId) await threads.linkProject(loose.id, loose.projectId);
		console.log("SMOKE_DEMO mail kept as a document from the reader and from the list, in a project, in Files and under a client");
	} finally {
		ipcMain.removeHandler("menu.show");
		ipcMain.removeHandler("menu.setIcons");
		registerMenuIpc();
	}
}
