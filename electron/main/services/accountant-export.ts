/**
 * The files of a period in one ZIP, with an index, for an accountant who wants
 * them all at once. The folder is picked by a person in a dialog
 * (accountant-export-picker.ts); this file is handed it and knows no dialog.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isNull } from "drizzle-orm";
import JSZip from "jszip";
import { extensionOf } from "../../shared/mime";
import type { AccountantExportQuery, AccountantExportResult } from "../../shared/types";
import { getDb, type Db } from "../db";
import { referenceItems } from "../db/schema";
import * as handoffs from "./accountant-handoffs";
import { writeCsv } from "./csv";
import * as versions from "./document-versions";
import * as documents from "./documents";
import { dayOfInstant, periodBounds } from "./period";

export class ExportError extends Error {
	readonly code = "nothing-to-export";
	constructor(message: string) {
		super(message);
		this.name = "ExportError";
	}
}

const INDEX = "index.csv";

/** A name that is a file and nothing else, and not one already in the ZIP. */
function entryName(title: string, path: string, taken: Set<string>): string {
	const clean =
		[...title]
			.map((character) => (character.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(character) ? "_" : character))
			.join("")
			.replace(/^\.+/, "")
			.trim()
			.slice(0, 120) || "document";
	const extension = extensionOf(path);
	const stem =
		extension && clean.toLowerCase().endsWith(`.${extension.toLowerCase()}`) ? clean.slice(0, -extension.length - 1) : clean;
	const ending = extension ? `.${extension}` : "";
	let name = `${stem}${ending}`;
	for (let number = 2; taken.has(name.toLowerCase()); number += 1) name = `${stem} (${number})${ending}`;
	taken.add(name.toLowerCase());
	return name;
}

export async function buildZip(
	query: AccountantExportQuery,
	db: Db = getDb(),
): Promise<{ bytes: Buffer; files: number; missing: string[] }> {
	const bounds = periodBounds(query);
	const rows = (
		await documents.list(
			{
				...(query.clientId ? { clientId: query.clientId } : {}),
				...(query.projectId ? { projectId: query.projectId } : {}),
				withBody: false,
			},
			db,
		)
	)
		.filter((document) => document.createdAt >= bounds.from && document.createdAt < bounds.until)
		.reverse();
	if (rows.length === 0) {
		throw new ExportError("No document was created in that period. Choose other days or another client.");
	}

	const statuses = new Map(
		db
			.select({ id: referenceItems.id, label: referenceItems.label })
			.from(referenceItems)
			.where(isNull(referenceItems.deletedAt))
			.all()
			.map((item) => [item.id, item.label]),
	);
	const sent = handoffs.lastSentAt(
		rows.map((row) => row.id),
		db,
	);
	const zip = new JSZip();
	const taken = new Set([INDEX]);
	const missing: string[] = [];
	const index: string[][] = [["name", "file", "client", "project", "type", "status", "created", "sent to accountant"]];
	let files = 0;

	for (const document of rows) {
		const path = document.latestVersion ? versions.pathOf(document.latestVersion.id, db) : null;
		let name = "";
		if (path && existsSync(path)) {
			name = entryName(document.title, path, taken);
			zip.file(name, readFileSync(path));
			files += 1;
		} else {
			missing.push(document.title);
		}
		const sentAt = sent.get(document.id);
		index.push([
			document.title,
			name,
			document.clientName ?? "",
			document.projectName ?? "",
			path ? extensionOf(path).toUpperCase() : document.sourceKind === "page" ? "Page" : "",
			document.statusId ? (statuses.get(document.statusId) ?? "") : "",
			dayOfInstant(document.createdAt),
			sentAt ? dayOfInstant(sentAt) : "",
		]);
	}
	zip.file(INDEX, writeCsv(index));
	const bytes = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
	return { bytes, files, missing };
}

/** Writes the ZIP into a folder, beside an earlier one rather than over it. */
export async function writeZip(
	folder: string,
	query: AccountantExportQuery,
	db: Db = getDb(),
): Promise<AccountantExportResult> {
	const { bytes, files, missing } = await buildZip(query, db);
	const stem = `juno-accountant-${query.from}-${query.to}`;
	let path = join(folder, `${stem}.zip`);
	for (let number = 2; existsSync(path); number += 1) path = join(folder, `${stem}-${number}.zip`);
	// Written under another name first, so a full disk leaves no half a ZIP.
	writeFileSync(`${path}.part`, bytes);
	renameSync(`${path}.part`, path);
	return { path, files, missing };
}
