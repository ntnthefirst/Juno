/**
 * Types for the two HEIC packages, which ship none for the files Juno loads.
 * Only what `heic-read.ts` calls is declared.
 */
declare module "libheif-js/wasm-bundle" {
	export interface HeifImage {
		get_width(): number;
		get_height(): number;
		is_primary(): boolean;
		free(): void;
	}

	export interface HeifDecoder {
		/** The handle of the container last parsed, which `heic-decode` releases. */
		decoder: unknown;
		/** The top-level images of a file, with nothing decoded yet. Empty for a file it cannot parse. */
		decode(bytes: Uint8Array): HeifImage[];
	}

	const libheif: {
		ready?: Promise<unknown>;
		HeifDecoder: new () => HeifDecoder;
	};
	export default libheif;
}

declare module "heic-decode/lib.js" {
	export interface HeicImage {
		width: number;
		height: number;
		/** Decodes the pixels, as 8-bit RGBA. */
		decode(): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
	}

	export default function heicDecoder(libheif: {
		ready?: Promise<unknown>;
		HeifDecoder: new () => import("libheif-js/wasm-bundle").HeifDecoder;
	}): {
		all(input: { buffer: Uint8Array }): Promise<HeicImage[] & { dispose(): void }>;
	};
}
