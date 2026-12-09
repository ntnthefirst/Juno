/**
 * An Outlook message (`.msg`): a compound file whose streams are MAPI
 * properties. Read for a preview into the same summary a saved `.eml` gives
 * (`MessageSummary`), so one page draws both.
 *
 * Only what a preview shows is read: the subject, who sent it and to whom, the
 * date, the plain text and HTML bodies, the names of the attachments and the
 * pictures the HTML names by content id. An attachment's bytes are read only
 * for such a picture, and only when it is small. Nothing in the message is
 * executed, and a link or a picture it points at elsewhere is never fetched.
 *
 * No Electron import, so every rule here is covered by a test.
 */
import { mimeTypeOf } from "../../shared/mime";
import { referencesContentId, INLINE_PICTURE, MAX_INLINE_PICTURE, withInlinePictures, type CidPicture } from "./cid-pictures";
import { readCompound, type CompoundFile } from "./cfb-read";
import type { MessageSummary } from "./file-pages";
import { decompressRtf, htmlFromRtf } from "./rtf-html";

const MAX_RECIPIENTS = 500;
const MAX_ATTACHMENTS = 200;
/** What of a body is read. Past this the text is cut. */
const MAX_BODY_BYTES = 8 * 1024 * 1024;

interface Person {
	name: string | null;
	address: string | null;
}

/* ------------------------------------------------------------ properties */

/** The fixed-size properties of a message, a recipient or an attachment, by property id and type. */
class FixedProperties {
	private readonly view: DataView | null;
	constructor(
		bytes: Uint8Array | null,
		private readonly headerSize: number,
	) {
		this.view = bytes ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
	}

	private find(id: number, type: number): number | null {
		const view = this.view;
		if (!view) return null;
		const tag = ((id << 16) | type) >>> 0;
		for (let at = this.headerSize; at + 16 <= view.byteLength; at += 16) {
			if (view.getUint32(at, true) === tag) return at + 8;
		}
		return null;
	}

	long(id: number): number | null {
		const at = this.find(id, 0x0003);
		return at === null ? null : this.view!.getUint32(at, true);
	}

	boolean(id: number): boolean | null {
		const at = this.find(id, 0x000b);
		return at === null ? null : this.view!.getUint16(at, true) !== 0;
	}

	/** A FILETIME as UTC ISO-8601, or null when it is empty or not a plausible date. */
	time(id: number): string | null {
		const at = this.find(id, 0x0040);
		if (at === null) return null;
		const ticks = BigInt(this.view!.getUint32(at, true)) + (BigInt(this.view!.getUint32(at + 4, true)) << 32n);
		const milliseconds = Number(ticks / 10_000n - 11_644_473_600_000n);
		if (!Number.isFinite(milliseconds) || milliseconds < 0 || milliseconds > 7_258_118_400_000) return null;
		return new Date(milliseconds).toISOString();
	}
}

function hex(id: number): string {
	return id.toString(16).toUpperCase().padStart(4, "0");
}

function decoderFor(codepage: number | null): { decode(input: Uint8Array): string } {
	if (codepage === 65001) return new TextDecoder("utf-8");
	for (const label of codepage ? [`windows-${codepage}`, `iso-8859-${codepage - 28590}`] : []) {
		try {
			return new TextDecoder(label);
		} catch {
			// An unknown label: the next one, then Windows-1252.
		}
	}
	return new TextDecoder("windows-1252");
}

class Branch {
	constructor(
		private readonly file: CompoundFile,
		/** "" for the message, or the storage of one recipient or attachment. */
		readonly path: string,
		private readonly codepage: number | null,
	) {}

	private stream(id: number, type: number): Uint8Array | null {
		const name = `__substg1.0_${hex(id)}${hex(type)}`;
		return this.file.read(this.path ? `${this.path}/${name}` : name);
	}

	size(id: number, type: number): number {
		const name = `__substg1.0_${hex(id)}${hex(type)}`.toLowerCase();
		const full = (this.path ? `${this.path}/${name}` : name).toLowerCase();
		return this.file.entries.find((entry) => entry.path.toLowerCase() === full)?.size ?? 0;
	}

	text(id: number): string | null {
		const wide = this.stream(id, 0x001f);
		const bytes = wide ?? this.stream(id, 0x001e);
		if (!bytes) return null;
		const limited = bytes.subarray(0, MAX_BODY_BYTES);
		const value = wide
			? new TextDecoder("utf-16le").decode(limited.subarray(0, limited.length - (limited.length % 2)))
			: decoderFor(this.codepage).decode(limited);
		const clean = value.replace(/\0+$/, "").trim();
		return clean === "" ? null : clean;
	}

	binary(id: number): Uint8Array | null {
		return this.stream(id, 0x0102);
	}
}

/* ------------------------------------------------------------------ read */

export interface MsgRead {
	subject: string | null;
	from: Person;
	to: Person[];
	cc: Person[];
	date: string | null;
	text: string | null;
	html: string | null;
	attachments: { filename: string; mimeType: string; contentId: string | null; content: Uint8Array | null }[];
}

function person(name: string | null, address: string | null): Person {
	return { name: name && name !== address ? name : null, address };
}

/** The address a recipient or a sender has, preferring SMTP over an Exchange path. */
function smtpAddress(branch: Branch, smtpId: number, typeId: number, addressId: number): string | null {
	const smtp = branch.text(smtpId);
	if (smtp?.includes("@")) return smtp;
	const address = branch.text(addressId);
	return branch.text(typeId)?.toUpperCase() === "SMTP" && address ? address : null;
}

function matching(file: CompoundFile, pattern: RegExp): string[] {
	return file
		.children("")
		.filter((entry) => entry.kind === "storage" && pattern.test(entry.path))
		.map((entry) => entry.path)
		.sort();
}

export function readMsg(bytes: Uint8Array): MsgRead {
	const file = readCompound(bytes);
	const topProperties = new FixedProperties(file.read("__properties_version1.0"), 32);
	const codepage = topProperties.long(0x3fde) ?? topProperties.long(0x3ffd);
	const message = new Branch(file, "", codepage);
	if (file.entries.length === 0 || !file.read("__properties_version1.0")) {
		throw new Error("This is not an Outlook message Juno can read.");
	}

	const sender = person(
		message.text(0x0c1a) ?? message.text(0x0042),
		smtpAddress(message, 0x5d01, 0x0c1e, 0x0c1f) ?? smtpAddress(message, 0x5d02, 0x0064, 0x0065),
	);

	const to: Person[] = [];
	const cc: Person[] = [];
	for (const path of matching(file, /^__recip_version1\.0_#[0-9a-f]{8}$/i).slice(0, MAX_RECIPIENTS)) {
		const branch = new Branch(file, path, codepage);
		const properties = new FixedProperties(file.read(`${path}/__properties_version1.0`), 8);
		const who = person(branch.text(0x3001), smtpAddress(branch, 0x39fe, 0x3002, 0x3003));
		if (!who.name && !who.address) continue;
		const kind = properties.long(0x0c15);
		if (kind === 1) to.push(who);
		else if (kind === 2) cc.push(who);
	}
	// A message with no recipient storages still says whom it went to.
	if (to.length === 0) {
		for (const name of (message.text(0x0e04) ?? "").split(";")) if (name.trim()) to.push(person(name.trim(), null));
	}
	if (cc.length === 0) {
		for (const name of (message.text(0x0e03) ?? "").split(";")) if (name.trim()) cc.push(person(name.trim(), null));
	}

	let html: string | null = null;
	const htmlBytes = message.binary(0x1013);
	if (htmlBytes) html = decoderFor(codepage).decode(htmlBytes.subarray(0, MAX_BODY_BYTES));
	html ??= message.text(0x1013);
	if (!html?.trim()) {
		html = null;
		const compressed = message.binary(0x1009);
		const rtf = compressed ? decompressRtf(compressed) : null;
		if (rtf) html = htmlFromRtf(new TextDecoder("latin1").decode(rtf));
	}

	const attachments: MsgRead["attachments"] = [];
	for (const path of matching(file, /^__attach_version1\.0_#[0-9a-f]{8}$/i).slice(0, MAX_ATTACHMENTS)) {
		const branch = new Branch(file, path, codepage);
		const properties = new FixedProperties(file.read(`${path}/__properties_version1.0`), 8);
		const filename = branch.text(0x3707) ?? branch.text(0x3704) ?? branch.text(0x3001) ?? "attachment";
		const contentId = branch.text(0x3712);
		const mimeType = branch.text(0x370e) ?? mimeTypeOf(filename);
		const hidden = properties.boolean(0x7ffe) === true;
		// Only a picture the HTML names is read: the rest of an attachment is its name.
		const named = contentId && html ? referencesContentId(html, contentId) : false;
		const wanted = INLINE_PICTURE.test(mimeType) && (named || (hidden && contentId !== null));
		const content =
			wanted && branch.size(0x3701, 0x0102) <= MAX_INLINE_PICTURE ? branch.binary(0x3701) : null;
		attachments.push({ filename, mimeType, contentId, content });
	}

	return {
		subject: message.text(0x0037),
		from: sender,
		to,
		cc,
		date: topProperties.time(0x0039) ?? topProperties.time(0x0e06),
		text: message.text(0x1000),
		html,
		attachments,
	};
}

function addressList(people: Person[]): string | null {
	const shown = people.map((entry) =>
		entry.name && entry.address ? `${entry.name} <${entry.address}>` : (entry.address ?? entry.name ?? ""),
	);
	const kept = shown.filter((value) => value !== "");
	return kept.length > 0 ? kept.join(", ") : null;
}

/**
 * The message as the summary a saved `.eml` gives. `sanitise` is the document
 * sanitiser: the HTML it is given has had its `cid:` pictures put in place and
 * keeps nothing a link points at.
 */
export function msgSummary(bytes: Uint8Array, sanitise: (html: string) => string): MessageSummary {
	const read = readMsg(bytes);
	let html = read.html;
	if (html) {
		const pictures: CidPicture[] = read.attachments.flatMap((attachment) =>
			attachment.content ? [{ contentId: attachment.contentId, mimeType: attachment.mimeType, content: attachment.content }] : [],
		);
		html = sanitise(withInlinePictures(html, pictures)).trim() || null;
	}
	const inline = new Set(read.attachments.filter((attachment) => attachment.content).map((attachment) => attachment));
	return {
		subject: read.subject,
		from: addressList([read.from]),
		to: addressList(read.to),
		cc: addressList(read.cc),
		date: read.date,
		html,
		text: read.text,
		attachments: read.attachments.filter((attachment) => !inline.has(attachment)).map((attachment) => attachment.filename),
	};
}
