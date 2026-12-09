import { describe, expect, it } from "vitest";
import { jpegHead } from "./picture-fixtures";
import { embeddedJpeg, jpegInfo } from "./raw-preview";

/** A little-endian TIFF-like file: header, then the IFDs and blobs laid out by the caller. */
function tiffWith(build: (put: Writer) => void, size = 4096): Uint8Array {
	const out = new Uint8Array(size);
	const view = new DataView(out.buffer);
	out.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
	build({ out, view });
	return out;
}
interface Writer {
	out: Uint8Array;
	view: DataView;
}

function ifd(w: Writer, at: number, entries: [number, number, number, number][], next = 0): void {
	w.view.setUint16(at, entries.length, true);
	entries.forEach(([tag, type, count, value], i) => {
		const base = at + 2 + i * 12;
		w.view.setUint16(base, tag, true);
		w.view.setUint16(base + 2, type, true);
		w.view.setUint32(base + 4, count, true);
		w.view.setUint32(base + 8, value, true);
	});
	w.view.setUint32(at + 2 + entries.length * 12, next, true);
}

describe("jpegInfo", () => {
	it("reads the size of a baseline JPEG and refuses a lossless one", () => {
		expect(jpegInfo(jpegHead(640, 480))).toEqual({ width: 640, height: 480 });
		expect(jpegInfo(jpegHead(640, 480, 0xc2))).toEqual({ width: 640, height: 480 });
		expect(jpegInfo(jpegHead(640, 480, 0xc3))).toBeNull();
		expect(jpegInfo(new Uint8Array([1, 2, 3, 4]))).toBeNull();
	});
});

describe("embeddedJpeg", () => {
	it("takes the largest preview from IFD1 and a SubIFD, ignoring a lossless raw strip", () => {
		const thumb = jpegHead(160, 120);
		const preview = jpegHead(1620, 1080);
		const lossless = jpegHead(6000, 4000, 0xc3);
		const bytes = tiffWith((w) => {
			// IFD0 -> IFD1 (thumbnail via 513/514) and a SubIFD with a full-size preview and a lossless strip.
			ifd(w, 8, [[330, 4, 2, 200]], 100);
			ifd(w, 100, [[513, 4, 1, 600], [514, 4, 1, thumb.length]]);
			w.view.setUint32(200, 300, true);
			w.view.setUint32(204, 400, true);
			ifd(w, 300, [[259, 3, 1, 7], [273, 4, 1, 700], [279, 4, 1, preview.length]]);
			ifd(w, 400, [[259, 3, 1, 7], [273, 4, 1, 1000], [279, 4, 1, lossless.length]]);
			w.out.set(thumb, 600);
			w.out.set(preview, 700);
			w.out.set(lossless, 1000);
		});
		const found = embeddedJpeg(bytes)!;
		expect(jpegInfo(found)).toEqual({ width: 1620, height: 1080 });
	});

	it("reads Panasonic's JpgFromRaw under the 0x55 header", () => {
		const jpeg = jpegHead(3000, 2000);
		const bytes = tiffWith((w) => {
			w.out.set([0x49, 0x49, 0x55, 0]);
			ifd(w, 8, [[0x2e, 7, jpeg.length, 500]]);
			w.out.set(jpeg, 500);
		});
		expect(jpegInfo(embeddedJpeg(bytes)!)).toEqual({ width: 3000, height: 2000 });
	});

	it("reads the PRVW and THMB pictures of a CR3 and takes the larger", () => {
		const preview = jpegHead(1620, 1080);
		const thumb = jpegHead(160, 120);
		const box = (type: string, payload: Uint8Array): Uint8Array => {
			const out = new Uint8Array(8 + payload.length);
			new DataView(out.buffer).setUint32(0, out.length, false);
			out.set(Buffer.from(type, "latin1"), 4);
			out.set(payload, 8);
			return out;
		};
		const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => [...part]));
		const uuid = (inner: Uint8Array) => box("uuid", join(new Uint8Array(16), inner));
		const file = join(
			box("ftyp", Buffer.from("crx \x00\x00\x00\x01crx isom")),
			box("moov", uuid(join(box("THMB", join(new Uint8Array(12), thumb))))),
			uuid(join(box("PRVW", join(new Uint8Array(12), preview)))),
		);
		expect(jpegInfo(embeddedJpeg(file)!)).toEqual({ width: 1620, height: 1080 });
	});

	it("answers null for a file with no JPEG, a lying length and garbage", () => {
		expect(embeddedJpeg(tiffWith((w) => ifd(w, 8, [[513, 4, 1, 900], [514, 4, 1, 50]])))).toBeNull();
		expect(embeddedJpeg(tiffWith((w) => ifd(w, 8, [[513, 4, 1, 100], [514, 4, 1, 99_999_999]])))).toBeNull();
		expect(embeddedJpeg(new Uint8Array(100))).toBeNull();
	});

	it("survives an IFD loop", () => {
		const bytes = tiffWith((w) => ifd(w, 8, [[330, 4, 1, 8]], 8));
		expect(embeddedJpeg(bytes)).toBeNull();
	});
});
