/**
 * The agent server in `npm run smoke`. Never loaded outside it.
 *
 * A client with a token calls three tools over the real listener and reads
 * what comes back as a client would: a batch read as one block of text sent
 * once (decision 86), and a PDF, a large picture and an SVG as picture blocks
 * (decision 87). The pictures are drawn by the hidden window in
 * services/picture-raster.ts, which no unit test can start, so this is the one
 * proof that it loads pdf.js from the installed package and draws a page that
 * is not blank.
 *
 * When the run has mail in it (the demo run), the newest message is also kept
 * as a document through the real printer (decision 88), and the PDF is read
 * back for its headers.
 */
import { nativeImage } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { serverStatus } from "./mcp";
import { SMOKE_DXF, SMOKE_STL } from "./smoke-files";
import * as actions from "./services/agent-actions";
import * as connections from "./services/agent-connections";
import { importFile } from "./services/document-import";
import * as documents from "./services/documents";
import * as threads from "./services/mail-threads";
import { readText } from "./services/pdf-text";

type Block = { type: string; text?: string; data?: string; mimeType?: string };
type Reply = { result?: { content?: Block[]; structuredContent?: unknown; isError?: boolean }; error?: { message?: string } };

async function call(url: string, token: string, name: string, args: Record<string, unknown>): Promise<Block[]> {
	const response = await fetch(url, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			Authorization: `Bearer ${token}`,
			"mcp-protocol-version": "2025-06-18",
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
	});
	const reply = (await response.json()) as Reply;
	const result = reply.result;
	if (!result?.content || result.isError) {
		throw new Error(`Smoke: ${name} answered ${JSON.stringify(reply.error ?? result?.content ?? response.status).slice(0, 300)}`);
	}
	if (result.structuredContent !== undefined) throw new Error(`Smoke: ${name} sent its result a second time`);
	return result.content;
}

/** A two-page PDF with large words on each page, so a drawn page is plainly not blank. */
async function scan(): Promise<Uint8Array> {
	const pdf = await PDFDocument.create();
	const font = await pdf.embedFont(StandardFonts.HelveticaBold);
	for (const words of ["Offerte keuken", "Algemene voorwaarden"]) {
		const page = pdf.addPage([595, 842]);
		page.drawText(words, { x: 50, y: 700, size: 40, font });
		page.drawRectangle({ x: 50, y: 300, width: 300, height: 200 });
	}
	return pdf.save();
}

/** A picture wider than anything an agent is sent, so the scaling has work to do. */
function photo(): Uint8Array {
	const width = 2400;
	const height = 1200;
	const pixels = Buffer.alloc(width * height * 4);
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const at = (y * width + x) * 4;
			pixels[at] = (x * 255) / width;
			pixels[at + 1] = (y * 255) / height;
			pixels[at + 2] = 120;
			pixels[at + 3] = 255;
		}
	}
	return new Uint8Array(nativeImage.createFromBitmap(pixels, { width, height }).toPNG());
}

const DRAWING =
	'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><script>window.x = 1</script>' +
	'<rect width="400" height="200" fill="#28456c"/><circle cx="200" cy="100" r="60" fill="#ffffff"/></svg>';

const SMOKE_EML = [
	"From: Jan Janssens <jan@example.be>",
	"To: info@example.be",
	"Subject: Offerte keuken",
	"Date: Tue, 01 Dec 2026 09:00:00 +0100",
	"MIME-Version: 1.0",
	"Content-Type: text/html; charset=utf-8",
	"",
	"<h2>Offerte keuken</h2><p>Dag, hierbij de offerte voor de keuken. Laat gerust weten of het past.</p>",
].join("\r\n");

function isJpeg(bytes: Buffer): boolean {
	return bytes[0] === 0xff && bytes[1] === 0xd8;
}

function isPng(bytes: Buffer): boolean {
	return bytes[0] === 0x89 && bytes.subarray(1, 4).toString("latin1") === "PNG";
}

/** How much of a picture is not white, as a share of the pixels sampled. */
function inked(bytes: Buffer): { width: number; height: number; share: number } {
	const image = nativeImage.createFromBuffer(bytes);
	const { width, height } = image.getSize();
	const bitmap = image.toBitmap();
	let dark = 0;
	let seen = 0;
	for (let at = 0; at + 3 < bitmap.length; at += 4 * 7) {
		seen += 1;
		if (bitmap[at]! < 200 || bitmap[at + 1]! < 200 || bitmap[at + 2]! < 200) dark += 1;
	}
	return { width, height, share: seen === 0 ? 0 : dark / seen };
}

/**
 * Keeps the newest fetched message as a document, the way an agent asks for
 * it: the call parks, a person approves, and the printer makes the PDF.
 */
async function keepNewestMail(url: string, token: string, kept: string[]): Promise<string> {
	for (const summary of await threads.listThreads({ limit: 20 })) {
		const thread = await threads.getThread(summary.id);
		const message = thread?.messages.find((entry) => entry.bodyFetched && !entry.bodyError);
		if (!message) continue;

		const [block] = await call(url, token, "documents.import_message", { message_id: message.id, client_id: null, project_id: null });
		let result = JSON.parse(block?.text ?? "null") as {
			status?: string;
			actionId?: string;
			document?: { id: string; title: string; pdfPath: string | null };
		};
		if (result.status === "pending" && result.actionId) {
			const approved = await actions.approve(result.actionId);
			result = approved.result as typeof result;
		}
		const document = result.document;
		if (!document?.pdfPath) throw new Error(`Smoke: keeping a mail answered ${JSON.stringify(result).slice(0, 200)}`);
		kept.push(document.id);
		const bytes = readFileSync(document.pdfPath);
		const text = (await readText(new Uint8Array(bytes))) ?? "";
		// The header is what the printer adds, so finding it says the page was laid out before it was printed.
		for (const label of ["From", "Date", "Subject"]) {
			if (!text.includes(label)) throw new Error(`Smoke: a kept mail's PDF has no ${label} line: ${text.slice(0, 200)}`);
		}
		const subject = message.subject.trim().split(/\s+/)[0] ?? "";
		if (subject && !text.includes(subject)) throw new Error(`Smoke: a kept mail's PDF does not name its subject: ${text.slice(0, 200)}`);
		if (process.env.JUNO_SMOKE_SHOT) {
			mkdirSync(process.env.JUNO_SMOKE_SHOT, { recursive: true });
			writeFileSync(join(process.env.JUNO_SMOKE_SHOT, "agent-kept-mail.pdf"), bytes);
		}
		return `pdf/${bytes.length}`;
	}
	return "none in this run";
}

export async function checkAgentReads(): Promise<void> {
	const status = await serverStatus();
	if (!status.running) throw new Error(`Smoke: the agent server is not running: ${status.error ?? "no reason given"}`);
	const made = connections.createToken("Smoke agent");
	const kept: string[] = [];
	try {
		const keep = async (fileName: string, data: Uint8Array) => {
			const record = await importFile({ source: { kind: "bytes", fileName, data }, clientId: null });
			kept.push(record.id);
			return record.id;
		};
		const pdfId = await keep("Smoke agent scan.pdf", await scan());
		const photoId = await keep("Smoke agent foto.png", photo());
		const drawingId = await keep("Smoke agent logo.svg", new Uint8Array(Buffer.from(DRAWING)));

		// A batch read: one block of text, compact, with both files in it.
		const words = await call(status.url, made.token, "documents.preview", { document_ids: [pdfId, photoId] });
		if (words.length !== 1 || words[0]!.type !== "text") {
			throw new Error(`Smoke: a batch read came back as ${words.map((block) => block.type).join(",")}`);
		}
		const text = words[0]!.text ?? "";
		const batch = JSON.parse(text) as { items: { kind: string; text: string | null }[] };
		if (text.includes("\n\t") || batch.items.length !== 2 || !batch.items[0]!.text?.includes("Offerte keuken")) {
			throw new Error(`Smoke: a batch read said ${text.slice(0, 200)}`);
		}

		// Two pages of a PDF: words first, then a picture for each page.
		const pages = await call(status.url, made.token, "documents.view", { document_id: pdfId, pages: 2 });
		if (pages.map((block) => block.type).join(",") !== "text,image,image") {
			throw new Error(`Smoke: two PDF pages came back as ${pages.map((block) => block.type).join(",")}`);
		}
		const sizes: string[] = [];
		for (const [index, block] of pages.slice(1).entries()) {
			const bytes = Buffer.from(block.data ?? "", "base64");
			if (block.mimeType !== "image/jpeg" || !isJpeg(bytes)) throw new Error(`Smoke: page ${index + 1} is a ${block.mimeType}`);
			const drawn = inked(bytes);
			if (Math.max(drawn.width, drawn.height) !== 1568) {
				throw new Error(`Smoke: page ${index + 1} was drawn ${drawn.width} by ${drawn.height}`);
			}
			// The words and the rectangle cover a few percent of the page. A blank page has none.
			if (drawn.share < 0.01) throw new Error(`Smoke: page ${index + 1} was drawn blank`);
			sizes.push(`${drawn.width}x${drawn.height}/${bytes.length}`);
			if (process.env.JUNO_SMOKE_SHOT && process.env.JUNO_SMOKE_DEMO) {
				mkdirSync(process.env.JUNO_SMOKE_SHOT, { recursive: true });
				writeFileSync(join(process.env.JUNO_SMOKE_SHOT, `agent-view-page-${index + 1}.jpg`), bytes);
			}
		}

		// A large picture comes back scaled down, and an SVG as a drawing of it.
		const pictures = await call(status.url, made.token, "documents.view", { document_ids: [photoId, drawingId] });
		if (pictures.map((block) => block.type).join(",") !== "text,image,image") {
			throw new Error(`Smoke: two pictures came back as ${pictures.map((block) => block.type).join(",")}`);
		}
		const scaled = inked(Buffer.from(pictures[1]!.data ?? "", "base64"));
		if (scaled.width !== 1568 || scaled.height !== 784) {
			throw new Error(`Smoke: a 2400 by 1200 picture came back ${scaled.width} by ${scaled.height}`);
		}
		const logo = Buffer.from(pictures[2]!.data ?? "", "base64");
		if (pictures[2]!.mimeType !== "image/png" || !isPng(logo) || logo.includes("<svg")) {
			throw new Error(`Smoke: an SVG came back as ${pictures[2]!.mimeType}`);
		}
		const drawnLogo = inked(logo);
		if (drawnLogo.width !== 400 || drawnLogo.share < 0.5) {
			throw new Error(`Smoke: the SVG was drawn ${drawnLogo.width} wide with ${Math.round(drawnLogo.share * 100)}% of it painted`);
		}
		// A saved message and a font are drawn from their preview pages (decision 95).
		const messageId = await keep("Smoke agent bericht.eml", new Uint8Array(Buffer.from(SMOKE_EML)));
		// The copy the build puts beside the main process, since node_modules is not
		// what a packaged app ships for the renderer's fonts.
		const fontPath = join(__dirname, "..", "fonts", "inter-latin-400-normal.woff2");
		const fontId = await keep("Smoke agent Inter.woff2", new Uint8Array(readFileSync(fontPath)));
		const looks = await call(status.url, made.token, "documents.view", { document_ids: [messageId, fontId] });
		if (looks.map((block) => block.type).join(",") !== "text,image,image") {
			throw new Error(`Smoke: a message and a font came back as ${looks.map((block) => block.type).join(",")}`);
		}
		const pageSizes: string[] = [];
		for (const [index, label] of ["message", "font"].entries()) {
			const block = looks[index + 1]!;
			const bytes = Buffer.from(block.data ?? "", "base64");
			if (!(block.mimeType === "image/png" ? isPng(bytes) : isJpeg(bytes))) throw new Error(`Smoke: the ${label} came back as a ${block.mimeType}`);
			const drawn = inked(bytes);
			const longer = Math.max(drawn.width, drawn.height);
			if (longer > 1568 || longer < 800) throw new Error(`Smoke: the ${label} was drawn ${drawn.width} by ${drawn.height}`);
			// Text on a white page paints a few percent of it. A page that never laid out paints none.
			if (drawn.share < 0.005) throw new Error(`Smoke: the ${label} was drawn blank`);
			pageSizes.push(`${drawn.width}x${drawn.height}/${bytes.length}`);
			if (process.env.JUNO_SMOKE_SHOT && process.env.JUNO_SMOKE_DEMO) {
				mkdirSync(process.env.JUNO_SMOKE_SHOT, { recursive: true });
				writeFileSync(join(process.env.JUNO_SMOKE_SHOT, `agent-view-${label}.${block.mimeType === "image/png" ? "png" : "jpg"}`), bytes);
			}
		}
		// A 3D model and a CAD drawing are drawn in the file worker (decision 101).
		const stlId = await keep("Smoke agent beugel.stl", new Uint8Array(Buffer.from(SMOKE_STL)));
		const dxfId = await keep("Smoke agent plan.dxf", new Uint8Array(Buffer.from(SMOKE_DXF)));
		const shapes = await call(status.url, made.token, "documents.view", { document_ids: [stlId, dxfId] });
		if (shapes.map((block) => block.type).join(",") !== "text,image,image") {
			throw new Error(`Smoke: a model and a drawing came back as ${shapes.map((block) => block.type).join(",")}`);
		}
		for (const [index, label] of ["model", "drawing"].entries()) {
			const drawn = inked(Buffer.from(shapes[index + 1]!.data ?? "", "base64"));
			if (drawn.share < 0.001) throw new Error(`Smoke: the ${label} was drawn blank`);
			pageSizes.push(`${drawn.width}x${drawn.height}`);
		}
		const total = pages.concat(pictures, looks, shapes).reduce((sum, block) => sum + (block.data?.length ?? 0), 0);
		const mail = await keepNewestMail(status.url, made.token, kept);
		console.log(
			`SMOKE_AGENT batch=text pdf=${sizes.join(",")} picture=${scaled.width}x${scaled.height} svg=png page=${pageSizes.join(",")} base64=${total} mail=${mail}`,
		);
	} finally {
		for (const id of kept) await documents.remove(id).catch(() => undefined);
		connections.revoke(made.connection.id);
	}
}
