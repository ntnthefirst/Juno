/**
 * The picture an owner chooses for a mail account (decision 114). It is shown
 * in Juno and nowhere else: it is never attached to a mail and never uploaded.
 *
 * The file sits in a folder per account under the user data root, and the row
 * keeps its relative path. A caller hands over bytes, never a path: the name on
 * disk is built here, the type is read from the bytes themselves, and an SVG,
 * which can carry script, is not a type this accepts. A new picture gets a new
 * name, so the address the window shows changes with it.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import type { MailAccount } from "../../shared/types";
import { getDb, type Db } from "../db";
import { now, uuidv7 } from "../db/columns";
import { mailAccounts } from "../db/schema";
import * as accounts from "./mail-accounts";
import { sniffImage } from "./page-images";

export const MAX_PICTURE_BYTES = 5 * 1024 * 1024;

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

const PICTURE_PATH = /^([a-z0-9-]+)\/(picture-[a-z0-9-]+\.(?:png|jpg|gif|webp))$/;

let directory: string | null = null;

export function configureAccountPictures(path: string): void {
	directory = path;
}

function root(): string {
	if (!directory) throw new Error("configureAccountPictures() was not called before a picture was used.");
	return resolve(directory);
}

/** The absolute path of a stored picture, checked to stay inside the pictures folder. */
function absolute(relative: string): string {
	const match = PICTURE_PATH.exec(relative);
	if (!match) throw new Error("That is not a picture Juno keeps for an account.");
	const file = resolve(root(), match[1]!, match[2]!);
	if (!file.startsWith(root() + sep)) throw new Error("That is not a picture Juno keeps for an account.");
	return file;
}

function rowOf(id: string, db: Db) {
	const row = db
		.select({ id: mailAccounts.id, picturePath: mailAccounts.picturePath })
		.from(mailAccounts)
		.where(and(eq(mailAccounts.id, id), isNull(mailAccounts.deletedAt)))
		.get();
	if (!row) throw new Error("That mail account does not exist.");
	return row;
}

function point(id: string, picturePath: string | null, db: Db): void {
	db.update(mailAccounts).set({ picturePath, updatedAt: now() }).where(eq(mailAccounts.id, id)).run();
}

/** Best effort: a file another program holds open is left, and no row names it. */
function removeQuietly(relative: string | null): void {
	if (!relative) return;
	try {
		rmSync(absolute(relative), { force: true });
	} catch {
		// Left on disk.
	}
}

async function read(id: string, db: Db): Promise<MailAccount> {
	const account = await accounts.get(id, db);
	if (!account) throw new Error("That mail account does not exist.");
	return account;
}

export async function store(id: string, data: Uint8Array, db: Db = getDb()): Promise<MailAccount> {
	const row = rowOf(id, db);
	if (data.byteLength > MAX_PICTURE_BYTES) throw new Error("That picture is larger than 5 MB. Shrink it first.");
	const kind = sniffImage(data);
	if (!kind) throw new Error("An account picture is a PNG, JPEG, GIF or WebP file. That file is none of them.");
	const relative = `${row.id}/picture-${uuidv7()}.${kind.extension}`;
	mkdirSync(join(root(), row.id), { recursive: true });
	writeFileSync(absolute(relative), data);
	point(row.id, relative, db);
	removeQuietly(row.picturePath);
	return read(row.id, db);
}

export async function remove(id: string, db: Db = getDb()): Promise<MailAccount> {
	const row = rowOf(id, db);
	point(row.id, null, db);
	removeQuietly(row.picturePath);
	return read(row.id, db);
}

/**
 * Forgets the pictures of an account whose stored mail is deleted. False when a
 * file could not be removed.
 */
export function discard(id: string, db: Db = getDb()): boolean {
	point(id, null, db);
	if (!directory) return true;
	const folder = resolve(root(), id);
	if (!folder.startsWith(root() + sep)) return false;
	try {
		rmSync(folder, { recursive: true, force: true });
		return true;
	} catch {
		return false;
	}
}

/** The file behind app://asset/account/<id>/<name>, with its type. Throws for anything else. */
export function serve(id: string, name: string): { path: string; mimeType: string } {
	const path = absolute(`${id}/${name}`);
	if (!existsSync(path)) throw new Error("That picture is no longer on this machine.");
	return { path, mimeType: MIME[name.slice(name.lastIndexOf(".") + 1)] ?? "application/octet-stream" };
}
