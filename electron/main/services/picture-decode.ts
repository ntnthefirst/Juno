/**
 * Pictures the window cannot draw from their own bytes, made into ones it
 * can: a TIFF, a Photoshop file or a HEIC photo decoded to PNG, a camera file
 * reduced to the JPEG it carries. It runs in the file worker (`file-jobs.ts`), because
 * the bytes are a stranger's and decoding holds a thread.
 *
 * No Electron import.
 */
import { extensionOf } from "../../shared/mime";
import { encodePng } from "./png-write";
import { embeddedJpeg } from "./raw-preview";
import { decodePsd, psdThumbnail } from "./psd-read";
import { decodeTiff } from "./tiff-read";

export type PictureFormat = "tiff" | "raw" | "psd" | "heic";

export interface DecodedPicture {
	mime: "image/png" | "image/jpeg";
	bytes: Uint8Array;
}

const RAW_EXTENSIONS = new Set(["dng", "cr2", "cr3", "nef", "arw", "orf", "rw2"]);

/** Which reader a file name is for, or null for a name that is not one of these formats. */
export function pictureFormatOf(fileName: string): PictureFormat | null {
	const extension = extensionOf(fileName);
	if (extension === "tif" || extension === "tiff") return "tiff";
	if (extension === "psd") return "psd";
	if (extension === "heic" || extension === "heif") return "heic";
	return RAW_EXTENSIONS.has(extension) ? "raw" : null;
}

/** The file as a picture the window draws, or null when it cannot be read or is past a limit. */
export async function decodePicture(format: PictureFormat, bytes: Uint8Array): Promise<DecodedPicture | null> {
	try {
		if (format === "heic") {
			// Loaded the first time a photo is read: libheif is two megabytes of WebAssembly.
			const { decodeHeic } = await import("./heic-read");
			const pixels = await decodeHeic(bytes);
			return pixels ? { mime: "image/png", bytes: encodePng(pixels.width, pixels.height, pixels.rgba) } : null;
		}
		if (format === "tiff") {
			const pixels = decodeTiff(bytes);
			return pixels ? { mime: "image/png", bytes: encodePng(pixels.width, pixels.height, pixels.rgba) } : null;
		}
		if (format === "psd") {
			const pixels = decodePsd(bytes);
			if (pixels) return { mime: "image/png", bytes: encodePng(pixels.width, pixels.height, pixels.rgba) };
			const thumbnail = psdThumbnail(bytes);
			return thumbnail ? { mime: "image/jpeg", bytes: new Uint8Array(thumbnail) } : null;
		}
		const jpeg = embeddedJpeg(bytes);
		return jpeg ? { mime: "image/jpeg", bytes: new Uint8Array(jpeg) } : null;
	} catch {
		return null;
	}
}
