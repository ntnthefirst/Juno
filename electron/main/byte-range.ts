/**
 * The part of a file a `Range` header asks for, for the preview addresses a
 * player reads from (decision 95). One range only, which is what Chromium's
 * player sends.
 *
 * No Electron import, so every rule here is covered by a test.
 */

/** The one range a `Range: bytes=` header asks for, clamped to the file. Null for no header or one this does not read. */
export function byteRange(header: string | null, size: number): { start: number; end: number } | "unsatisfiable" | null {
	const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
	if (!match || (match[1] === "" && match[2] === "")) return null;
	let start: number;
	let end: number;
	if (match[1] === "") {
		// "bytes=-500": the last five hundred.
		start = Math.max(0, size - Number(match[2]));
		end = size - 1;
	} else {
		start = Number(match[1]);
		end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
	}
	if (start >= size || start > end) return "unsatisfiable";
	return { start, end };
}
