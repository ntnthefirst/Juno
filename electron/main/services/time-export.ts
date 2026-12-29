/**
 * Hours as CSV. Times stay UTC ISO-8601, because showing them in local time is
 * the reader's business; the days that pick the period are Belgian ones. A
 * timer that is still running has no end and is left out.
 */
import { and, asc, eq, gte, isNotNull, isNull, lt } from "drizzle-orm";
import type { HoursExportQuery } from "../../shared/types";
import { getDb, type Db } from "../db";
import { clients, projects, timeEntries } from "../db/schema";
import { writeCsv } from "./csv";
import { periodBounds } from "./period";

export function exportCsv(query: HoursExportQuery, db: Db = getDb()): string {
	const bounds = periodBounds(query);
	const rows = db
		.select({ entry: timeEntries, project: projects.name, client: clients.name })
		.from(timeEntries)
		.innerJoin(projects, eq(projects.id, timeEntries.projectId))
		.leftJoin(clients, eq(clients.id, timeEntries.clientId))
		.where(
			and(
				isNull(timeEntries.deletedAt),
				isNull(projects.deletedAt),
				isNotNull(timeEntries.endedAt),
				gte(timeEntries.startedAt, bounds.from),
				lt(timeEntries.startedAt, bounds.until),
				query.projectId ? eq(timeEntries.projectId, query.projectId) : undefined,
				query.clientId ? eq(timeEntries.clientId, query.clientId) : undefined,
			),
		)
		.orderBy(asc(timeEntries.startedAt), asc(timeEntries.id))
		.all();
	return writeCsv([
		["start", "end", "minutes", "client", "project", "note"],
		...rows.map(({ entry, project, client }) => [
			entry.startedAt,
			entry.endedAt!,
			entry.durationMinutes ?? 0,
			client ?? "",
			project,
			entry.note ?? "",
		]),
	]);
}
