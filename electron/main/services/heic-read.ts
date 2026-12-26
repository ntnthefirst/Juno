/**
 * HEIC and HEIF photos, decoded to pixels by libheif (WebAssembly, LGPL-3.0,
 * see build/third-party-licences) through `heic-decode`.
 *
 * Only the primary image is read, which for a phone photo is the photo and not
 * its thumbnail, depth map or the other frames of a burst. libheif applies the
 * rotation and mirroring the file asks for, and reports the size after it, so
 * the size is checked against the pixel limits before a pixel is decoded. The
 * byte limit is the preview's own, checked before the file gets here.
 *
 * It runs in the file worker, where a decode that runs long is stopped by
 * ending the worker. No Electron import.
 */
import heicDecoder from "heic-decode/lib.js";
import libheif, { type HeifDecoder, type HeifImage } from "libheif-js/wasm-bundle";
import { withinLimits } from "./png-write";
import type { DecodedPixels } from "./tiff-read";

/**
 * libheif's decoder, narrowed to the primary image. `heic-decode` takes the
 * first image a file lists, which need not be the primary one.
 */
class PrimaryImageDecoder implements HeifDecoder {
	private readonly all = new libheif.HeifDecoder();

	get decoder(): unknown {
		return this.all.decoder;
	}

	decode(bytes: Uint8Array): HeifImage[] {
		const images = this.all.decode(bytes);
		const primary = images.find((image) => image.is_primary());
		for (const image of images) if (image !== primary) image.free();
		return primary ? [primary] : [];
	}
}

const reader = heicDecoder({ ready: libheif.ready, HeifDecoder: PrimaryImageDecoder });

/** The primary image as RGBA, or null when it is past a limit. Throws for a file libheif cannot read. */
export async function decodeHeic(bytes: Uint8Array): Promise<DecodedPixels | null> {
	const images = await reader.all({ buffer: bytes });
	try {
		const primary = images[0];
		if (!primary || !withinLimits(primary.width, primary.height)) return null;
		const { width, height, data } = await primary.decode();
		return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
	} finally {
		images.dispose();
	}
}
