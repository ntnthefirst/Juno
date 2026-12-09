/**
 * Letting an agent see a file (decision 87): a picture a client mailed, a
 * photo in a project, a page of a scanned PDF that has no words to read.
 *
 * What leaves this module is never the file. It is a picture made from it,
 * scaled so its longer edge is at most 1568 pixels and encoded again as a
 * JPEG or a PNG, at most three of them in a call and with one ceiling on
 * their bytes together. So a call cannot be used to carry a file out, and a
 * client that limits the size of a reply still gets one.
 *
 * - **By id, never by path.** A source is a document, a version, a mail
 *   attachment or a project file, resolved by services/file-preview.ts the way
 *   every preview is.
 * - **Nothing is fetched.** The bytes are the ones already on this machine. A
 *   picture a mail only points at was never downloaded (security.md section
 *   4) and is not downloaded here; an inline picture that came with the
 *   message is an attachment like any other and is named by its id.
 * - **Raster only.** An SVG is drawn as a picture, which runs nothing, and
 *   what is sent is the drawing.
 *
 * The drawing itself needs a window, so it is handed in at startup
 * (`configureAgentPictures`, from services/picture-raster.ts). This module
 * checks what comes back before it is sent: the type, the first bytes and the
 * size, so a rasteriser that misbehaved cannot widen what an agent receives.
 */
import { agentContent, type AgentContent, type AgentPicture, type AgentPictureType } from "../../shared/agent-content";
import type { FilePreviewSource, PictureRequest, PictureView, PictureViewFile } from "../../shared/types";
import { getDb, type Db } from "../db";
import { fileForView, type ViewableFile } from "./file-preview";

export const PICTURE_LIMITS = {
	/** The longer edge of a picture, in pixels. */
	maxEdge: 1568,
	/** Pages of one PDF in a call. */
	maxPages: 3,
	/** Files in a call. Each gives one picture when there are several. */
	maxFiles: 3,
	/**
	 * Bytes of every picture in a call together, before base64. Chosen to stay
	 * under the megabyte some clients allow a whole reply once it is encoded.
	 */
	maxBytes: 720_000,
};

export type RasterJob =
	| { kind: "image"; data: Uint8Array; mediaType: string; maxEdge: number; maxBytesEach: number }
	| { kind: "pdf"; data: Uint8Array; firstPage: number; pageCount: number; maxEdge: number; maxBytesEach: number }
	/** A whole page made here, with its own content policy. It is drawn as it is laid out, top first. */
	| { kind: "page"; html: string; maxEdge: number; maxBytesEach: number };

export interface RasterPicture {
	mimeType: AgentPictureType;
	data: Buffer;
	width: number;
	height: number;
	/** The page of a PDF, from 1. Null for a picture. */
	page: number | null;
}

export interface RasterResult {
	pictures: RasterPicture[];
	/** How many pages the PDF has. Null for a picture. */
	totalPages: number | null;
}

type Hooks = {
	/** Draws each job, in order. One that cannot be drawn rejects the call. */
	rasterise: (jobs: RasterJob[]) => Promise<RasterResult[]>;
};

let hooks: Hooks | null = null;

export function configureAgentPictures(next: Hooks | null): void {
	hooks = next;
}

/** One call draws at a time: each holds a whole file and a window. */
let queue: Promise<unknown> = Promise.resolve();

function inTurn<T>(work: () => Promise<T>): Promise<T> {
	const run = queue.then(work, work);
	queue = run.catch(() => undefined);
	return run;
}

function wholeNumber(value: unknown, fallback: number, max: number): number {
	const number = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
	return Math.min(Math.max(number, 1), max);
}

const MEDIA_TYPES: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	bmp: "image/bmp",
	ico: "image/x-icon",
	avif: "image/avif",
	svg: "image/svg+xml",
};

function isJpeg(bytes: Buffer): boolean {
	return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function isPng(bytes: Buffer): boolean {
	return bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

/** A picture the rasteriser returned, or null when it is not what was asked for. */
function checked(picture: RasterPicture, maxBytesEach: number): RasterPicture | null {
	if (!Buffer.isBuffer(picture.data) || picture.data.length === 0 || picture.data.length > maxBytesEach) return null;
	if (picture.mimeType === "image/jpeg" ? !isJpeg(picture.data) : picture.mimeType === "image/png" ? !isPng(picture.data) : true) {
		return null;
	}
	if (Math.max(picture.width, picture.height) > PICTURE_LIMITS.maxEdge + 1) return null;
	return picture;
}

type Prepared = { file: ViewableFile; job: RasterJob } | { name: string | null; error: string };

function jobFor(file: ViewableFile, firstPage: number, pageCount: number, maxBytesEach: number): RasterJob {
	const maxEdge = PICTURE_LIMITS.maxEdge;
	if (file.kind === "page") return { kind: "page", html: file.html, maxEdge, maxBytesEach };
	if (file.kind === "pdf") return { kind: "pdf", data: file.bytes, firstPage, pageCount, maxEdge, maxBytesEach };
	return { kind: "image", data: file.bytes, mediaType: file.mediaType ?? MEDIA_TYPES[file.meta.extension] ?? "application/octet-stream", maxEdge, maxBytesEach };
}

function describeFile(file: ViewableFile, result: RasterResult, maxBytesEach: number, out: AgentPicture[]): PictureViewFile {
	const shown: PictureViewFile["shown"] = [];
	for (const raw of result.pictures) {
		const picture = checked(raw, maxBytesEach);
		if (!picture) continue;
		shown.push({
			page: picture.page,
			width: picture.width,
			height: picture.height,
			mimeType: picture.mimeType,
			bytes: picture.data.length,
		});
		out.push({ mimeType: picture.mimeType, data: picture.data.toString("base64") });
	}
	return {
		name: file.meta.name,
		mediaType: file.meta.mediaType,
		size: file.meta.size,
		kind: file.kind,
		totalPages: result.totalPages,
		shown,
		...(shown.length === 0 ? { error: "This file could not be drawn as a picture." } : {}),
	};
}

/**
 * A file as pictures. One `source` is a picture, or up to three pages of a
 * PDF from `page` on. `sources` is up to three files, one picture each (a
 * PDF's `page`). The words of the answer say what each picture is, in the
 * order the pictures follow.
 */
export async function view(request: PictureRequest, db: Db = getDb()): Promise<AgentContent<PictureView>> {
	const rasteriser = hooks;
	if (!rasteriser) throw new Error("Juno cannot draw pictures for an agent here. Open the app and try again.");

	const many = request.sources ?? [];
	if (many.length > 0 && request.source) throw new Error("Name one file, or a list of files, not both.");
	const sources: FilePreviewSource[] = many.length > 0 ? many : request.source ? [request.source] : [];
	if (sources.length === 0) {
		throw new Error("Name one of document_id, version_id, attachment_id or asset_id, or a list of them.");
	}
	if (sources.length > PICTURE_LIMITS.maxFiles) {
		throw new Error(`At most ${PICTURE_LIMITS.maxFiles} files at a time. Ask for the others in another call.`);
	}
	const firstPage = wholeNumber(request.page, 1, 100_000);
	const pageCount = sources.length > 1 ? 1 : wholeNumber(request.pages, 1, PICTURE_LIMITS.maxPages);
	// The most pictures this call can make, so the bytes can be shared out before anything is drawn.
	const maxBytesEach = Math.floor(PICTURE_LIMITS.maxBytes / Math.max(sources.length, pageCount));

	return inTurn(async () => {
		const prepared: Prepared[] = [];
		for (const source of sources) {
			try {
				const file = await fileForView(source, db);
				prepared.push({ file, job: jobFor(file, firstPage, pageCount, maxBytesEach) });
			} catch (cause) {
				prepared.push({ name: null, error: cause instanceof Error ? cause.message : "This file could not be read." });
			}
		}
		// A single file that cannot be shown is an error, not an empty answer.
		if (prepared.length === 1 && "error" in prepared[0]!) throw new Error(prepared[0]!.error);

		const pictures: AgentPicture[] = [];
		const files: PictureViewFile[] = [];
		for (const entry of prepared) {
			if ("error" in entry) {
				files.push({ name: entry.name, mediaType: null, size: null, kind: null, totalPages: null, shown: [], error: entry.error });
				continue;
			}
			try {
				// One file a window: a file that hangs or breaks the page takes only itself down.
				const [result] = await rasteriser.rasterise([entry.job]);
				if (!result) throw new Error("Nothing was drawn.");
				if (entry.job.kind === "pdf" && result.totalPages !== null && entry.job.firstPage > result.totalPages) {
					throw new Error(
						`"${entry.file.meta.name}" has ${result.totalPages} ${result.totalPages === 1 ? "page" : "pages"}. Ask for a page it has.`,
					);
				}
				files.push(describeFile(entry.file, result, maxBytesEach, pictures));
			} catch (cause) {
				const message = cause instanceof Error && /page it has|took too long|small enough/.test(cause.message) ? cause.message : null;
				files.push({
					name: entry.file.meta.name,
					mediaType: entry.file.meta.mediaType,
					size: entry.file.meta.size,
					kind: entry.file.kind,
					totalPages: null,
					shown: [],
					error: message ?? "This file could not be drawn as a picture. It may be damaged, or a kind Juno cannot draw.",
				});
			}
		}
		if (pictures.length === 0 && files.length === 1) throw new Error(files[0]!.error ?? "This file could not be drawn as a picture.");
		return agentContent({ files }, pictures);
	});
}
