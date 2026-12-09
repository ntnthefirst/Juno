/**
 * Draws a file as pictures small enough to hand to an agent (decision 87).
 *
 * This is the only part of looking at a picture that needs Electron, so it is
 * kept apart from agent-pictures.ts, which decides what may be drawn and how
 * large, and stays testable without a window.
 *
 * The drawing happens in a window nobody sees, because Chromium is the one
 * thing here that can decode every picture format and paint a PDF page, and a
 * native image library is something this project does not build (decision
 * 18). The window is a place for hostile input and is built like one:
 *
 * - sandboxed, isolated, no preload and no node, so the page has no bridge;
 * - a session of its own, kept in memory, whose every request to the network
 *   or the disk is cancelled, and a content policy that names no host, so a
 *   picture or a PDF that points somewhere is never followed;
 * - it cannot navigate, open a window or ask for a permission;
 * - one file, one window: it is destroyed when the file is drawn or the
 *   drawing runs long, so a file that breaks the page takes only itself down.
 *
 * A picture goes in through an `<img>`, where an SVG is only ever a picture
 * and runs nothing. A PDF is drawn by pdf.js, the same legacy build the
 * viewer in the app uses, loaded from the installed package and never from
 * the network.
 */
import { BrowserWindow, session } from "electron";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { RasterJob, RasterResult } from "./agent-pictures";

/** One call is given this long, whatever it was asked to draw. */
const TIMEOUT_MS = 45_000;

const PARTITION = "juno-raster";

const PAGE =
	"<!doctype html><html><head><meta charset=\"utf-8\">" +
	"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src blob:; img-src blob: data:; font-src blob: data:; style-src 'unsafe-inline'\">" +
	"<title>raster</title></head><body></body></html>";

/**
 * What runs in the page. It is this program's own text, never anything read
 * from a file: the bytes to draw arrive as an argument, as base64.
 */
const IN_PAGE = String.raw`
(() => {
	const bytesOf = (base64) => {
		const binary = atob(base64);
		const out = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
		return out;
	};
	const base64Of = (blob) =>
		new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
			reader.onerror = () => reject(new Error("The picture could not be read back."));
			reader.readAsDataURL(blob);
		});
	const blobOf = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
	const scaled = (source, factor, flatten) => {
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(source.width * factor));
		canvas.height = Math.max(1, Math.round(source.height * factor));
		const context = canvas.getContext("2d");
		if (flatten) {
			context.fillStyle = "#ffffff";
			context.fillRect(0, 0, canvas.width, canvas.height);
		}
		context.drawImage(source, 0, 0, canvas.width, canvas.height);
		return canvas;
	};
	// Tries the kinder encodings first, then smaller ones, until the picture fits.
	const encode = async (canvas, keepPng, maxBytes) => {
		let factor = 1;
		for (let round = 0; round < 7; round += 1) {
			if (keepPng) {
				const plain = factor === 1 ? canvas : scaled(canvas, factor, false);
				const png = await blobOf(plain, "image/png");
				if (png && png.size <= maxBytes) {
					return { mimeType: "image/png", data: await base64Of(png), width: plain.width, height: plain.height };
				}
			}
			const flat = scaled(canvas, factor, true);
			for (const quality of [0.85, 0.7, 0.55]) {
				const jpeg = await blobOf(flat, "image/jpeg", quality);
				if (jpeg && jpeg.size <= maxBytes) {
					return { mimeType: "image/jpeg", data: await base64Of(jpeg), width: flat.width, height: flat.height };
				}
			}
			factor *= 0.75;
		}
		throw new Error("This picture could not be made small enough to send.");
	};
	const drawImage = async (job) => {
		const url = URL.createObjectURL(new Blob([bytesOf(job.data)], { type: job.mediaType }));
		try {
			const image = new Image();
			image.src = url;
			await image.decode();
			const width = image.naturalWidth || 1024;
			const height = image.naturalHeight || 1024;
			const factor = Math.min(1, job.maxEdge / Math.max(width, height));
			const canvas = document.createElement("canvas");
			canvas.width = Math.max(1, Math.round(width * factor));
			canvas.height = Math.max(1, Math.round(height * factor));
			canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
			const picture = await encode(canvas, job.mediaType !== "image/jpeg", job.maxBytesEach);
			return { pictures: [{ ...picture, page: null }], totalPages: null };
		} finally {
			URL.revokeObjectURL(url);
		}
	};
	const drawPdf = async (job) => {
		const pdfjs = globalThis.__junoPdf;
		if (!pdfjs) throw new Error("The PDF reader did not load.");
		const task = pdfjs.getDocument({
			data: bytesOf(job.data),
			isEvalSupported: false,
			enableXfa: false,
			verbosity: pdfjs.VerbosityLevel.ERRORS,
		});
		try {
			const pdf = await task.promise;
			const pictures = [];
			const last = Math.min(pdf.numPages, job.firstPage + job.pageCount - 1);
			for (let number = job.firstPage; number <= last; number += 1) {
				const page = await pdf.getPage(number);
				const base = page.getViewport({ scale: 1 });
				const viewport = page.getViewport({ scale: job.maxEdge / Math.max(base.width, base.height) });
				const canvas = document.createElement("canvas");
				canvas.width = Math.max(1, Math.round(viewport.width));
				canvas.height = Math.max(1, Math.round(viewport.height));
				// The print intent draws without waiting for animation frames, which a hidden page never gets.
				await page.render({ canvas, viewport, intent: "print" }).promise;
				pictures.push({ ...(await encode(canvas, false, job.maxBytesEach)), page: number });
				page.cleanup();
			}
			return { pictures, totalPages: pdf.numPages };
		} finally {
			await task.destroy().catch(() => undefined);
		}
	};
	globalThis.__junoRaster = (job) => (job.kind === "pdf" ? drawPdf(job) : drawImage(job));
	return true;
})()
`;

let sources: { library: string; worker: string } | null = null;

/** pdf.js as text, read once from the installed package. */
function pdfSources(): { library: string; worker: string } {
	if (sources) return sources;
	const resolve = createRequire(__filename).resolve;
	sources = {
		library: readFileSync(resolve("pdfjs-dist/legacy/build/pdf.min.mjs"), "utf8"),
		worker: readFileSync(resolve("pdfjs-dist/legacy/build/pdf.worker.min.mjs"), "utf8"),
	};
	return sources;
}

let sessionReady = false;

function rasterSession() {
	const own = session.fromPartition(PARTITION);
	if (!sessionReady) {
		sessionReady = true;
		// Nothing this window draws may fetch. What it needs it is handed.
		own.webRequest.onBeforeRequest((details, callback) => {
			callback({ cancel: !/^(data|blob|about):/i.test(details.url) });
		});
		own.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
	}
	return own;
}

/**
 * Loads pdf.js into the page as two modules from memory. The worker module is
 * handed to the library directly, so it parses on the page and starts no
 * worker of its own.
 */
async function loadPdfJs(window: BrowserWindow): Promise<void> {
	const { library, worker } = pdfSources();
	const loaded = (await window.webContents.executeJavaScript(
		`new Promise((resolve) => {
			const module = (text) => URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
			const boot =
				"import * as library from " + JSON.stringify(module(${JSON.stringify(library)})) + ";" +
				"import * as worker from " + JSON.stringify(module(${JSON.stringify(worker)})) + ";" +
				"globalThis.pdfjsWorker = worker; globalThis.__junoPdf = library; globalThis.__junoPdfLoaded();";
			globalThis.__junoPdfLoaded = () => resolve(true);
			const script = document.createElement("script");
			script.type = "module";
			script.src = module(boot);
			script.onerror = () => resolve(false);
			document.head.append(script);
		})`,
	)) as boolean;
	if (!loaded) throw new Error("The PDF reader could not be loaded.");
}

/** The size of the window a page is laid out in. What is below the fold is not drawn. */
const PAGE_WIDTH = 960;
const PAGE_HEIGHT = 1280;

/**
 * Draws a page made here (a message, a calendar, a font's specimen) and
 * returns its first screenful. The page runs no script and its policy loads
 * nothing; the window runs none either, so it is the page's own layout that is
 * captured, never anything it was handed. A font that is carried inside the
 * page loads from its data address, so it is given a moment to arrive.
 */
async function drawPage(job: Extract<RasterJob, { kind: "page" }>): Promise<RasterResult> {
	const window = new BrowserWindow({
		show: false,
		width: PAGE_WIDTH,
		height: PAGE_HEIGHT,
		useContentSize: true,
		webPreferences: {
			session: rasterSession(),
			sandbox: true,
			contextIsolation: true,
			nodeIntegration: false,
			webSecurity: true,
			javascript: false,
			backgroundThrottling: false,
			spellcheck: false,
		},
	});
	window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	window.webContents.on("will-navigate", (event) => event.preventDefault());

	let timer: NodeJS.Timeout | null = null;
	const expired = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => reject(new Error("Drawing this file took too long, so Juno stopped.")), TIMEOUT_MS);
	});
	const work = async (): Promise<RasterResult> => {
		await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(job.html)}`);
		await new Promise((resolve) => setTimeout(resolve, 600));
		const shot = await window.webContents.capturePage({ x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT });
		const size = shot.getSize();
		if (size.width === 0 || size.height === 0) throw new Error("Nothing was drawn.");
		let factor = Math.min(1, job.maxEdge / Math.max(size.width, size.height));
		for (let round = 0; round < 7; round += 1) {
			const width = Math.max(1, Math.round(size.width * factor));
			const height = Math.max(1, Math.round(size.height * factor));
			const fitted = factor === 1 ? shot : shot.resize({ width, height, quality: "best" });
			const png = fitted.toPNG();
			if (png.length <= job.maxBytesEach) {
				return { totalPages: null, pictures: [{ mimeType: "image/png", data: png, width, height, page: null }] };
			}
			for (const quality of [85, 70, 55]) {
				const jpeg = fitted.toJPEG(quality);
				if (jpeg.length <= job.maxBytesEach) {
					return { totalPages: null, pictures: [{ mimeType: "image/jpeg", data: jpeg, width, height, page: null }] };
				}
			}
			factor *= 0.75;
		}
		throw new Error("This picture could not be made small enough to send.");
	};
	try {
		return await Promise.race([work(), expired]);
	} finally {
		if (timer) clearTimeout(timer);
		if (!window.isDestroyed()) window.destroy();
	}
}

/** Draws each job in turn in one hidden window, and closes it. A page is drawn in a window of its own. */
export async function rasterise(jobs: RasterJob[]): Promise<RasterResult[]> {
	const first = jobs[0];
	if (first && first.kind === "page") {
		const results: RasterResult[] = [];
		for (const job of jobs) {
			if (job.kind !== "page") throw new Error("A page is drawn on its own.");
			results.push(await drawPage(job));
		}
		return results;
	}
	const window = new BrowserWindow({
		show: false,
		width: 800,
		height: 600,
		webPreferences: {
			session: rasterSession(),
			sandbox: true,
			contextIsolation: true,
			nodeIntegration: false,
			webSecurity: true,
			backgroundThrottling: false,
			spellcheck: false,
		},
	});
	window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	window.webContents.on("will-navigate", (event) => event.preventDefault());

	let timer: NodeJS.Timeout | null = null;
	const expired = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => reject(new Error("Drawing this file took too long, so Juno stopped.")), TIMEOUT_MS);
	});

	const work = async (): Promise<RasterResult[]> => {
		await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`);
		await window.webContents.executeJavaScript(IN_PAGE);
		if (jobs.some((job) => job.kind === "pdf")) await loadPdfJs(window);
		const results: RasterResult[] = [];
		for (const job of jobs) {
			if (job.kind === "page") throw new Error("A page is drawn on its own.");
			const payload = JSON.stringify({ ...job, data: Buffer.from(job.data).toString("base64") });
			const drawn = (await window.webContents.executeJavaScript(`globalThis.__junoRaster(${payload})`)) as {
				pictures: { mimeType: string; data: string; width: number; height: number; page: number | null }[];
				totalPages: number | null;
			};
			results.push({
				totalPages: drawn.totalPages,
				pictures: drawn.pictures.map((picture) => ({
					mimeType: picture.mimeType === "image/png" ? "image/png" : "image/jpeg",
					data: Buffer.from(picture.data, "base64"),
					width: picture.width,
					height: picture.height,
					page: picture.page,
				})),
			});
		}
		return results;
	};

	try {
		return await Promise.race([work(), expired]);
	} finally {
		if (timer) clearTimeout(timer);
		// A hidden window that is never closed leaks a renderer process.
		if (!window.isDestroyed()) window.destroy();
	}
}
