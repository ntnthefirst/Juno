/**
 * The cards in a `.vcf` file, read for a preview: who each one is, where they
 * work, and how to reach them. Versions 2.1, 3.0 and 4.0 are read the same
 * way, by property name, and anything else a card says is left out.
 *
 * A card a stranger sent is text and nothing else here: no picture it carries
 * is decoded and no address it names is fetched.
 *
 * No Electron import, so every rule here is covered by a test.
 */

export interface VcardEntry {
	name: string;
	organisation: string | null;
	title: string | null;
	emails: string[];
	phones: string[];
	addresses: string[];
	note: string | null;
}

/** A file with more cards than this shows the first ones and says so. */
export const MAX_CARDS = 500;

/** Lines joined where the file folded them: a line that starts with a space or a tab continues the one before. */
function unfold(text: string): string[] {
	const lines: string[] = [];
	for (const raw of text.split(/\r\n|\r|\n/)) {
		if ((raw.startsWith(" ") || raw.startsWith("\t")) && lines.length > 0) {
			lines[lines.length - 1] += raw.slice(1);
		} else {
			lines.push(raw);
		}
	}
	// Version 2.1 folds quoted-printable values with a soft break: a line ending in "=".
	const joined: string[] = [];
	for (const line of lines) {
		const previous = joined[joined.length - 1];
		if (previous !== undefined && /QUOTED-PRINTABLE/i.test(previous) && previous.endsWith("=")) {
			joined[joined.length - 1] = previous.slice(0, -1) + line;
		} else {
			joined.push(line);
		}
	}
	return joined;
}

function decodeQuotedPrintable(value: string): string {
	const bytes: number[] = [];
	for (let index = 0; index < value.length; index += 1) {
		const character = value[index]!;
		const hex = value.slice(index + 1, index + 3);
		if (character === "=" && /^[0-9a-f]{2}$/i.test(hex)) {
			bytes.push(parseInt(hex, 16));
			index += 2;
		} else {
			bytes.push(...new TextEncoder().encode(character));
		}
	}
	return new TextDecoder("utf-8").decode(new Uint8Array(bytes));
}

/** A value with the escapes of version 3 and 4 undone. */
function unescape(value: string): string {
	return value.replace(/\\([\\,;nN])/g, (_, character: string) => (character.toLowerCase() === "n" ? "\n" : character));
}

/** The parts of a structured value (N, ADR, ORG), split on the semicolons that are not escaped. */
function parts(value: string): string[] {
	return value.split(/(?<!\\);/).map((part) => unescape(part).trim());
}

interface Property {
	name: string;
	params: string;
	value: string;
}

function propertyOf(line: string): Property | null {
	const colon = line.indexOf(":");
	if (colon <= 0) return null;
	const head = line.slice(0, colon);
	// A group prefix ("item1.EMAIL") names nothing a preview needs.
	const [nameWithGroup, ...params] = head.split(";");
	const name = nameWithGroup!.split(".").pop()!.toUpperCase();
	const paramText = params.join(";");
	let value = line.slice(colon + 1);
	if (/ENCODING=QUOTED-PRINTABLE|(^|;)QUOTED-PRINTABLE/i.test(paramText)) value = decodeQuotedPrintable(value);
	return { name, params: paramText, value };
}

function addressOf(value: string): string {
	// PO box, extended, street, locality, region, postal code, country.
	const [, extended, street, locality, region, postal, country] = parts(value);
	const town = [postal, locality].filter(Boolean).join(" ");
	return [street, extended, town, region, country].filter(Boolean).join(", ");
}

function nameFromN(value: string): string {
	const [family, given, middle, prefix, suffix] = parts(value);
	return [prefix, given, middle, family, suffix].filter(Boolean).join(" ");
}

export interface VcardResult {
	cards: VcardEntry[];
	/** True when the file held more than MAX_CARDS. */
	truncated: boolean;
}

export function parseVcards(text: string): VcardResult {
	const cards: VcardEntry[] = [];
	let truncated = false;
	let current: (VcardEntry & { fromN: string }) | null = null;
	for (const line of unfold(text)) {
		const property = propertyOf(line);
		if (!property) continue;
		if (property.name === "BEGIN" && property.value.trim().toUpperCase() === "VCARD") {
			current = { name: "", fromN: "", organisation: null, title: null, emails: [], phones: [], addresses: [], note: null };
			continue;
		}
		if (!current) continue;
		const value = property.value.trim();
		switch (property.name) {
			case "END": {
				if (property.value.trim().toUpperCase() !== "VCARD") break;
				const { fromN, ...card } = current;
				card.name = card.name || fromN || card.organisation || card.emails[0] || "Unnamed card";
				if (cards.length < MAX_CARDS) cards.push(card);
				else truncated = true;
				current = null;
				break;
			}
			case "FN":
				current.name = unescape(value);
				break;
			case "N":
				current.fromN = nameFromN(value);
				break;
			case "ORG":
				current.organisation = parts(value).filter(Boolean).join(", ") || null;
				break;
			case "TITLE":
				current.title = unescape(value) || null;
				break;
			case "EMAIL":
				if (value) current.emails.push(unescape(value).replace(/^mailto:/i, ""));
				break;
			case "TEL":
				if (value) current.phones.push(unescape(value).replace(/^tel:/i, ""));
				break;
			case "ADR": {
				const address = addressOf(value);
				if (address) current.addresses.push(address);
				break;
			}
			case "NOTE":
				current.note = unescape(value) || null;
				break;
			default:
				break;
		}
	}
	return { cards, truncated };
}

/** The cards as plain lines, for an agent and for recognising a file Juno already has. */
export function vcardsAsText(result: VcardResult): string {
	return result.cards
		.map((card) =>
			[
				card.name,
				[card.title, card.organisation].filter(Boolean).join(", "),
				...card.emails,
				...card.phones,
				...card.addresses,
				card.note ?? "",
			]
				.filter(Boolean)
				.join("\n"),
		)
		.join("\n\n");
}
