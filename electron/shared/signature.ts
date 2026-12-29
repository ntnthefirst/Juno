/**
 * An account's signature (decision 114): plain text the owner types, put under
 * a new message, a reply and a forward with one empty line above it. The window
 * and the service that writes an agent's drafts both build it here, so the two
 * cannot lay it out differently or add it twice.
 */
import { EMPTY_LINE, lineOf } from "./mail-lines";

export const SIGNATURE_MAX = 2000;

/** Marks the signature in a message, so the composer can find it and swap it. */
export const SIGNATURE_ATTRIBUTE = "data-juno-signature";

function escapeLine(line: string): string {
	return line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The signature as markup: an empty line, then a line for each line typed. */
export function signatureHtml(signature: string): string {
	const lines = signature.split("\n").map((line) => (line.trim() ? lineOf(escapeLine(line)) : EMPTY_LINE));
	return `<div ${SIGNATURE_ATTRIBUTE}="">${EMPTY_LINE}${lines.join("")}</div>`;
}

/** Two texts read the same when only their spacing differs. */
export function sameText(a: string, b: string): boolean {
	return a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
}

function filledLines(text: string): string[] {
	return text
		.split(/\r?\n/)
		.map((line) => line.replace(/\s+/g, " ").trim())
		.filter(Boolean);
}

/**
 * Whether a text already closes with the signature, line for line. An outro
 * that ends with it, or a body somebody signed by hand, is not signed again.
 */
export function endsWithSignature(text: string, signature: string): boolean {
	const wanted = filledLines(signature);
	const have = filledLines(text);
	if (wanted.length === 0 || have.length < wanted.length) return false;
	const tail = have.slice(have.length - wanted.length);
	return wanted.every((line, index) => tail[index] === line);
}

/** A message body signed: the text twin and the markup, each with the signature after it. */
export function signBody(
	body: { text: string; html: string },
	signature: string | null,
): { text: string; html: string } {
	if (!signature || endsWithSignature(body.text, signature)) return body;
	const text = body.text.trimEnd();
	return {
		text: text ? `${text}\n\n${signature}` : signature,
		html: `${body.html}${signatureHtml(signature)}`,
	};
}

export type SignatureSwap = {
	/** The signature as it reads in the message now, or null when there is none. */
	current: string | null;
	/** What the composer last put there, or null when it put nothing or took it out itself. */
	put: string | null;
	/** What the account now sending would have, or null for none. */
	next: string | null;
};

/**
 * What the composer does when the sending account or its signature changes.
 * `keep` leaves the message alone, which is what happens to a signature the
 * person edited or deleted.
 */
export function swapSignature({ current, put, next }: SignatureSwap): { action: "keep" } | { action: "set"; signature: string | null } {
	if (put !== null && (current === null || !sameText(current, put))) return { action: "keep" };
	if (put === null && current !== null) return { action: "keep" };
	if (next === null ? put === null : put !== null && sameText(next, put)) return { action: "keep" };
	return { action: "set", signature: next };
}
