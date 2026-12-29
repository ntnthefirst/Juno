/**
 * An agent suggesting that a document be signed.
 *
 * **Nothing here signs.** The suggestion waits under Agent like any request
 * that needs a person. When the owner accepts it, Juno opens the signing page,
 * and signing is the owner's own act there, through the flow that always
 * records it.
 */
import { extensionOf } from "../../shared/mime";
import type { SignatureSuggestionInput, SignatureSuggestionResult } from "../../shared/types";
import { getDb, type Db } from "../db";
import { assertSignable, get } from "./documents";
import { familyOf, isPdfMediaType } from "./file-kind";

export class SignatureSuggestionError extends Error {
	readonly code: "NOT_FOUND" | "NOT_SIGNABLE" | "BAD_HINT";
	constructor(code: SignatureSuggestionError["code"], message: string) {
		super(message);
		this.name = "SignatureSuggestionError";
		this.code = code;
	}
}

const MAX_NOTE = 1000;
const MAX_POSITION = 200;

/** The kinds a PDF can be made of, which the signing page does before it shows the page. */
const CONVERTIBLE = new Set([
	"word",
	"legacy-word",
	"presentation",
	"sheet",
	"legacy-sheet",
	"csv",
	"text",
	"markdown",
	"calendar",
	"contacts",
	"image",
	"svg",
]);

async function signable(input: SignatureSuggestionInput, db: Db) {
	if ((input.note?.length ?? 0) > MAX_NOTE) {
		throw new SignatureSuggestionError("BAD_HINT", `The note is longer than ${MAX_NOTE} characters. Shorten it.`);
	}
	if ((input.position?.length ?? 0) > MAX_POSITION) {
		throw new SignatureSuggestionError("BAD_HINT", `The position is longer than ${MAX_POSITION} characters. Shorten it.`);
	}
	if (input.page !== undefined && (!Number.isInteger(input.page) || input.page < 1)) {
		throw new SignatureSuggestionError("BAD_HINT", "The page is a whole number, 1 or higher.");
	}
	const record = await get(input.documentId, db);
	if (!record) {
		throw new SignatureSuggestionError("NOT_FOUND", "That document no longer exists. Look it up with documents.list.");
	}
	if (record.isSpecimen) assertSignable(record);
	const latest = record.latestVersion;
	const usable =
		record.sourceKind !== "page" &&
		latest &&
		(isPdfMediaType(latest.mediaType) ||
			CONVERTIBLE.has(familyOf(latest.fileName ?? `file.${extensionOf(latest.mediaType)}`)));
	if (!usable) {
		throw new SignatureSuggestionError(
			"NOT_SIGNABLE",
			`"${record.title}" cannot be signed: it has no PDF and nothing Juno can turn into one. Add a PDF version first.`,
		);
	}
	return record;
}

/** What a person reads under Agent, and the refusal of a suggestion that could never be followed. */
export async function reviewSignature(input: SignatureSuggestionInput, db: Db = getDb()) {
	const record = await signable(input, db);
	return {
		summary: `Sign "${record.title}"`,
		preview: "Open to sign takes you to the signing page. Nothing is signed until you sign it there.",
	};
}

/**
 * What runs once the owner accepts: it only says the owner was taken to the
 * signing page. The window opens it.
 */
export async function openForSigning(
	input: SignatureSuggestionInput,
	db: Db = getDb(),
): Promise<SignatureSuggestionResult> {
	const record = await signable(input, db);
	return {
		id: record.id,
		title: record.title,
		signed: false,
		message: "The owner was taken to the signing page. Whether it was signed shows in documents.signatures.",
	};
}
