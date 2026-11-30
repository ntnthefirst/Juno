/**
 * Turns a rendered document into a PDF.
 *
 * This is the only part of document generation that needs Electron, so it is
 * kept apart from documents.ts, which stays testable in plain Node. Signing
 * lives in pdf-sign.ts for the same reason.
 */
import { BrowserWindow, session } from "electron";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { documentShell } from "./document-style";

let documentsDir = "";

export function configureDocuments(directory: string): void {
	documentsDir = directory;
}

/** Where a file with this name is written. Only ever a name the service built. */
export function outputPathFor(fileName: string): string {
	return join(outputDir(), fileName);
}

function outputDir(): string {
	if (!documentsDir) {
		throw new Error("configureDocuments() was not called before a document was rendered.");
	}
	if (!existsSync(documentsDir)) mkdirSync(documentsDir, { recursive: true });
	return documentsDir;
}

/**
 * The document faces, inlined as data URIs. An offscreen window cannot see the
 * renderer's bundled assets, and a contract that falls back to a system font
 * looks different on every machine.
 */
let fontCss: string | null = null;

function embeddedFontCss(): string {
	if (fontCss !== null) return fontCss;
	const dir = join(__dirname, "..", "..", "fonts");
	const face = (file: string, weight: number) => {
		const path = join(dir, file);
		if (!existsSync(path)) return "";
		const base64 = readFileSync(path).toString("base64");
		return `@font-face{font-family:"Inter";font-style:normal;font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${base64}) format("woff2");}`;
	};
	fontCss =
		face("inter-latin-400-normal.woff2", 400) + face("inter-latin-600-normal.woff2", 600);
	return fontCss;
}

export interface RenderOptions {
	title: string;
	bodyHtml: string;
	isSpecimen: boolean;
	language?: string;
	fileName: string;
}

/**
 * Prints a rendered body to PDF bytes, in a window nobody sees.
 *
 * The waiting matters. printToPDF on a window that has not finished loading
 * produces a blank or half-rendered page and does not error, which is the single
 * most likely way for this to fail silently. See .claude/rules/verify.md.
 */
export async function printPdf(options: Omit<RenderOptions, "fileName">): Promise<Buffer> {
	const html = documentShell({
		title: options.title,
		bodyHtml: options.bodyHtml,
		isSpecimen: options.isSpecimen,
		language: options.language,
	}).replace("<style>", `<style>${embeddedFontCss()}`);
	return printHtmlPage(html);
}

let offlineReady = false;

/** A session that reaches nothing but the page it was handed: for printing what somebody else wrote. */
function offlineSession() {
	const own = session.fromPartition("juno-print-offline");
	if (!offlineReady) {
		offlineReady = true;
		own.webRequest.onBeforeRequest((details, callback) => {
			callback({ cancel: !/^(data|file|about):/i.test(details.url) });
		});
		own.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
	}
	return own;
}

/**
 * Prints a whole page that is not a document of the owner's own: a received
 * mail (services/mail-document.ts). The page is already sanitised and carries
 * its own policy; the window adds that it runs no script and its session
 * cancels every request to the network, so a picture or a stylesheet the
 * sanitiser somehow let through is still never fetched (security.md section 4).
 */
export async function printForeignPage(html: string): Promise<Buffer> {
	return printHtmlPage(html.replace("<style>", `<style>${embeddedFontCss()}`), { offline: true });
}

async function printHtmlPage(html: string, options: { offline?: boolean } = {}): Promise<Buffer> {
	const window = new BrowserWindow({
		show: false,
		width: 900,
		height: 1200,
		webPreferences: {
			...(options.offline ? { session: offlineSession() } : {}),
			offscreen: true,
			// Nothing in a document may run. The body is rendered from the operator's
			// own template, but it quotes client data, and a contract has no reason
			// to execute anything.
			javascript: false,
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
		},
	});

	// A data: address has a length limit in Chromium of about two megabytes, and
	// a converted Word file or a picture inline passes it easily. Past a safe
	// size the page is written to a file of its own and loaded from there.
	const viaFile = html.length > 1_500_000;
	const folder = viaFile ? mkdtempSync(join(tmpdir(), "juno-print-")) : null;
	try {
		if (folder) {
			const page = join(folder, "page.html");
			writeFileSync(page, html, "utf8");
			await window.loadFile(page);
		} else {
			await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
		}
		// loadURL resolves on did-finish-load, but layout with a just-decoded font
		// settles a frame later. Without this the first page can print in the
		// fallback face.
		await new Promise((resolve) => setTimeout(resolve, 350));

		return await window.webContents.printToPDF({
			// The paper is the document's own `@page` size: A4 for a template
			// written as HTML, whatever its paper says for one laid out on a
			// canvas. A4 is what is used when a document names none.
			pageSize: "A4",
			preferCSSPageSize: true,
			printBackground: true,
			// The stylesheet owns the margins through @page, so Electron adds none.
			margins: { marginType: "none" },
		});
	} finally {
		// An offscreen window that is never closed leaks a renderer process, and
		// generating a few documents in a row would leave several running.
		if (!window.isDestroyed()) window.destroy();
		if (folder) rmSync(folder, { recursive: true, force: true });
	}
}

/** Renders HTML to a PDF file and returns its path. */
export async function renderPdf(options: RenderOptions): Promise<string> {
	const pdf = await printPdf(options);
	const path = join(outputDir(), options.fileName);
	writeFileSync(path, pdf);
	return path;
}

export function hashFile(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}
