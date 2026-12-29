/**
 * A project with what belongs to it, read in one call (decision 86): the row,
 * its client's name, its links, where its files are kept, the files
 * themselves by name, what the client still owes on it, and how many documents
 * and conversations are filed under it. What `projects.get`,
 * `projects.list_links`, `projects.get_storage`, `projects.list_assets` and
 * `projects.amounts_due.list` say between them.
 *
 * Start commands are counted and not listed: `projects.list_commands` reads
 * them, and nothing an agent can call runs one (decision 35).
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { ProjectProfile } from "../../shared/types";
import { getDb, type Db } from "../db";
import { clients, documents, mailThreads, projectCommands, referenceItems } from "../db/schema";
import * as amountsDue from "./amounts-due";
import * as assets from "./project-assets";
import * as links from "./project-links";
import * as projects from "./projects";

/** How many of a project's files the full read names. The count is always the real one. */
export const PROFILE_FILES = 25;

function count(db: Db, table: typeof documents | typeof mailThreads | typeof projectCommands, projectId: string): number {
	const row = db
		.select({ n: sql<number>`count(*)` })
		.from(table)
		.where(and(eq(table.projectId, projectId), isNull(table.deletedAt)))
		.get();
	return Number(row?.n ?? 0);
}

export async function full(projectId: string, db: Db = getDb()): Promise<ProjectProfile | null> {
	if (typeof projectId !== "string" || projectId.trim() === "") throw new Error("Name the project with its id.");
	const project = await projects.get(projectId, db);
	if (!project) return null;
	const client = project.clientId
		? db.select({ name: clients.name }).from(clients).where(eq(clients.id, project.clientId)).get()
		: undefined;
	const status = project.statusId
		? db.select({ label: referenceItems.label }).from(referenceItems).where(eq(referenceItems.id, project.statusId)).get()
		: undefined;
	const files = await assets.listForProject(projectId, db);
	return {
		project,
		clientName: client?.name ?? null,
		status: status?.label ?? null,
		links: await links.listForProject(projectId, db),
		storage: await projects.storage(projectId, db),
		amountsDue: await amountsDue.listForProject(projectId, db),
		files: {
			total: files.length,
			items: files.slice(0, PROFILE_FILES).map((file) => ({
				id: file.id,
				fileName: file.fileName,
				kind: file.kind,
				mimeType: file.mimeType,
				byteSize: file.byteSize,
				caption: file.caption,
				exists: file.exists,
			})),
		},
		counts: {
			documents: count(db, documents, projectId),
			threads: count(db, mailThreads, projectId),
			commands: count(db, projectCommands, projectId),
		},
	};
}
