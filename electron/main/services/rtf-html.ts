/**
 * The HTML an Outlook message keeps inside its compressed RTF body: the LZFu
 * compression (MS-OXRTFCP) and the HTML that is wrapped in RTF groups
 * (MS-OXRTFEX). Outlook writes this body for a message whose HTML it does not
 * store as HTML.
 *
 * The decompressor is bounded by the size its header gives, which is itself
 * capped, and the HTML is read with one pass over the text and no recursion.
 *
 * No Electron import, so every rule here is covered by a test.
 */

/** The dictionary every LZFu stream starts from, 207 bytes. */
export const LZFU_PREBUF =
	"{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx";

const MAX_RTF_BYTES = 16 * 1024 * 1024;
const COMPRESSED = 0x75465a4c;
const UNCOMPRESSED = 0x414c454d;

/** The RTF inside a compressed RTF body, or null when the bytes are not one. */
export function decompressRtf(data: Uint8Array): Uint8Array | null {
	if (data.length < 16) return null;
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const compressedSize = view.getUint32(0, true);
	const rawSize = view.getUint32(4, true);
	const kind = view.getUint32(8, true);
	if (rawSize > MAX_RTF_BYTES) return null;
	if (kind === UNCOMPRESSED) return data.slice(16, 16 + rawSize);
	if (kind !== COMPRESSED) return null;

	const dictionary = new Uint8Array(4096);
	for (let index = 0; index < LZFU_PREBUF.length; index += 1) dictionary[index] = LZFU_PREBUF.charCodeAt(index);
	let write = LZFU_PREBUF.length;
	const out = new Uint8Array(rawSize);
	let produced = 0;
	let position = 16;
	// The size counts from after its own four bytes.
	const end = Math.min(data.length, compressedSize + 4);
	function emit(value: number): void {
		out[produced] = value;
		produced += 1;
		dictionary[write] = value;
		write = (write + 1) & 4095;
	}
	while (position < end && produced < rawSize) {
		const control = data[position]!;
		position += 1;
		for (let bit = 0; bit < 8 && produced < rawSize; bit += 1) {
			if (control & (1 << bit)) {
				if (position + 2 > end) return out.subarray(0, produced);
				const reference = (data[position]! << 8) | data[position + 1]!;
				position += 2;
				const offset = (reference >> 4) & 0xfff;
				const length = (reference & 0xf) + 2;
				// A reference to the place about to be written marks the end.
				if (offset === write) return out.subarray(0, produced);
				for (let step = 0; step < length && produced < rawSize; step += 1) emit(dictionary[(offset + step) & 4095]!);
			} else {
				if (position >= end) return out.subarray(0, produced);
				emit(data[position]!);
				position += 1;
			}
		}
	}
	return out.subarray(0, produced);
}

/** Named characters RTF has for punctuation. */
const SYMBOLS: Record<string, string> = {
	bullet: "\u2022",
	endash: "\u2013",
	emdash: "\u2014",
	lquote: "\u2018",
	rquote: "\u2019",
	ldblquote: "\u201c",
	rdblquote: "\u201d",
	emspace: " ",
	enspace: " ",
};

/** Destinations whose text is never part of the document. */
const SKIPPED = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "footer", "generator"]);

interface GroupState {
	/** Text the RTF would draw but that HTML makes itself. */
	htmlrtf: boolean;
	/** Inside a group that carries a piece of the HTML. */
	html: boolean;
	skip: boolean;
	unicodeSkip: number;
}

const WINDOWS_1252 = new TextDecoder("windows-1252");

/**
 * The HTML in an RTF body that wraps it, or null when the RTF holds none. Only
 * what Outlook marks as HTML is kept: the `\htmltag` groups and the text that
 * is not switched off by `\htmlrtf`.
 */
export function htmlFromRtf(rtf: string): string | null {
	if (!/\\fromhtml/.test(rtf)) return null;
	const stack: GroupState[] = [];
	let state: GroupState = { htmlrtf: false, html: false, skip: false, unicodeSkip: 1 };
	let pendingSkip = 0;
	let star = false;
	let out = "";
	const emitting = () => state.html || (!state.htmlrtf && !state.skip);
	function text(value: string): void {
		if (pendingSkip > 0) {
			pendingSkip -= 1;
			return;
		}
		if (emitting()) out += value;
	}

	for (let index = 0; index < rtf.length; ) {
		const char = rtf[index]!;
		if (char === "{") {
			stack.push({ ...state });
			// A group begins with no pending fallback and no star from outside it.
			star = false;
			index += 1;
		} else if (char === "}") {
			state = stack.pop() ?? state;
			star = false;
			index += 1;
		} else if (char === "\\") {
			const next = rtf[index + 1] ?? "";
			if (next === "\\" || next === "{" || next === "}") {
				text(next);
				index += 2;
			} else if (next === "'") {
				const hex = rtf.slice(index + 2, index + 4);
				if (/^[0-9a-f]{2}$/i.test(hex)) text(WINDOWS_1252.decode(Uint8Array.of(Number.parseInt(hex, 16))));
				index += 4;
			} else if (next === "*") {
				star = true;
				index += 2;
			} else if (next === "~") {
				text(" ");
				index += 2;
			} else if (/[a-z]/i.test(next)) {
				const match = /^\\([a-z]+)(-?\d+)?[ ]?/i.exec(rtf.slice(index, index + 40));
				if (!match) {
					index += 2;
					continue;
				}
				index += match[0].length;
				const word = match[1]!.toLowerCase();
				const parameter = match[2] === undefined ? undefined : Number.parseInt(match[2], 10);
				if (star) {
					star = false;
					if (word === "htmltag") {
						state.html = true;
						state.skip = false;
					} else if (word !== "htmlrtf") {
						state.skip = true;
					}
				}
				if (word === "htmlrtf") state.htmlrtf = parameter !== 0;
				else if (word === "mhtmltag") state.skip = true;
				else if (SKIPPED.has(word)) state.skip = true;
				else if (word === "par" || word === "line") text("\n");
				else if (word === "tab") text("\t");
				else if (word === "uc") state.unicodeSkip = parameter ?? 1;
				else if (word === "u" && parameter !== undefined) {
					text(String.fromCharCode(parameter < 0 ? parameter + 65536 : parameter));
					pendingSkip = state.unicodeSkip;
				} else if (SYMBOLS[word]) text(SYMBOLS[word]!);
			} else {
				index += 2;
			}
		} else {
			// A line break in the file is not one in the text.
			if (char !== "\r" && char !== "\n") text(char);
			index += 1;
		}
	}
	return out.includes("<") ? out : null;
}
