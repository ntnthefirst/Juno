import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { standardColumns } from "../columns";

/**
 * A calendar account Juno syncs with over CalDAV, both ways (decision 118).
 *
 * The password is not here. It is kept by the credential store under
 * `credential_key`, like a mail password (security.md section 1).
 */
export const calendarAccounts = sqliteTable(
	"calendar_accounts",
	{
		...standardColumns,

		/** The address the owner typed, without a login in it. */
		serverUrl: text("server_url").notNull(),
		/** For the settings row and an agent: `caldav.icloud.com`. */
		host: text("host").notNull(),
		username: text("username").notNull(),
		credentialKey: text("credential_key").notNull(),

		/** The last sync that succeeded. */
		lastSyncedAt: text("last_synced_at"),
		/** The last sync tried. The schedule counts from this. */
		lastAttemptAt: text("last_attempt_at"),
		/** Why the last sync failed, in plain words, or null when it did not. */
		lastError: text("last_error"),
	},
	(t) => [index("calendar_accounts_owner_idx").on(t.ownerId, t.deletedAt)],
);

/** One calendar of an account, as discovery found it. Only the ticked ones are synced. */
export const calendarRemoteCalendars = sqliteTable(
	"calendar_remote_calendars",
	{
		...standardColumns,

		accountId: text("account_id")
			.notNull()
			.references(() => calendarAccounts.id),
		/** The collection's full address, with a trailing slash. */
		href: text("href").notNull(),
		name: text("name").notNull(),
		/** A colour token name, never a hex value. */
		colour: text("colour").notNull(),
		synced: integer("synced", { mode: "boolean" }).notNull().default(true),
		/** The server does not let this login write to it. */
		readOnly: integer("read_only", { mode: "boolean" }).notNull().default(false),
		/** Where the next sync-collection report starts from. */
		syncToken: text("sync_token"),
		/** Changes when anything in the collection does. Used when there is no sync token. */
		ctag: text("ctag"),
	},
	(t) => [
		index("calendar_remote_calendars_account_idx").on(t.accountId),
		index("calendar_remote_calendars_owner_idx").on(t.ownerId),
		uniqueIndex("calendar_remote_calendars_href_idx")
			.on(t.accountId, t.href)
			.where(sql`deleted_at IS NULL`),
	],
);

/**
 * A resource that still has to be deleted on the server: its event was removed
 * in Juno, or moved to another calendar. The row goes (soft) once the server
 * has been told.
 */
export const calendarRemoteDeletions = sqliteTable(
	"calendar_remote_deletions",
	{
		...standardColumns,

		calendarId: text("calendar_id")
			.notNull()
			.references(() => calendarRemoteCalendars.id),
		/** The event it came from, so restoring the event can take this back. */
		eventId: text("event_id").notNull(),
		href: text("href").notNull(),
		etag: text("etag"),
	},
	(t) => [
		index("calendar_remote_deletions_calendar_idx").on(t.calendarId),
		index("calendar_remote_deletions_event_idx").on(t.eventId),
		index("calendar_remote_deletions_owner_idx").on(t.ownerId),
	],
);
