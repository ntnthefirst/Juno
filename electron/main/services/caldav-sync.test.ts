/**
 * Connected calendars against a CalDAV server held in memory. The listings it
 * answers with are written after the two shapes met in the wild: iCloud, with
 * a default namespace, full addresses on another of its hosts and a sync
 * token, and Nextcloud, with prefixes, paths and, here, only a ctag. No real
 * account and no network.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { calendarAccounts, calendarEvents, calendarRemoteDeletions } from "../db/schema";
import type { CalDavNet } from "./caldav-client";
import {
	configureCalDav,
	CONFLICT_NOTICE,
	connectAccount,
	KEPT_LOCAL_NOTICE,
	setCalendarSynced,
	syncAccount,
} from "./caldav-sync";
import * as calendar from "./calendar";
import * as accounts from "./calendar-accounts";
import { configureCredentialStore, credentialStore, MemoryCredentialStore } from "./mail-credentials";

const migrations = join(dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations");
const PASSWORD = "abcd-efgh-ijkl-mnop";
const USER = "sam@example.com";

interface Dialect {
	start: string;
	principal: string;
	home: string;
	work: string;
	holidays: string;
	syncToken: boolean;
}

const ICLOUD: Dialect = {
	start: "https://caldav.icloud.com/",
	principal: "/1234567/principal/",
	home: "https://p12-caldav.icloud.com:443/1234567/calendars/",
	work: "/1234567/calendars/work/",
	holidays: "/1234567/calendars/holidays/",
	syncToken: true,
};

const NEXTCLOUD: Dialect = {
	start: "https://cloud.example.org/remote.php/dav/",
	principal: "/remote.php/dav/principals/users/sam/",
	home: "/remote.php/dav/calendars/sam/",
	work: "/remote.php/dav/calendars/sam/personal/",
	holidays: "/remote.php/dav/calendars/sam/contact_birthdays/",
	syncToken: false,
};

interface Resource {
	etag: string;
	ics: string;
}

function multistatus(responses: string, token?: string): Response {
	const xml =
		`<?xml version="1.0" encoding="UTF-8"?><multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" ` +
		`xmlns:CS="http://calendarserver.org/ns/">${responses}${token ? `<sync-token>${token}</sync-token>` : ""}</multistatus>`;
	return new Response(xml, { status: 207, headers: { "content-type": "text/xml" } });
}

function prefixed(responses: string): Response {
	const xml =
		`<?xml version="1.0"?>\n<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav" ` +
		`xmlns:cs="http://calendarserver.org/ns/">${responses.replace(/<(\/?)(?![\w]+:)(\w)/g, "<$1d:$2")}</d:multistatus>`;
	return new Response(xml, { status: 207 });
}

const ok = (href: string, props: string) =>
	`<response><href>${href}</href><propstat><prop>${props}</prop><status>HTTP/1.1 200 OK</status></propstat></response>`;

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

class FakeServer {
	resources = new Map<string, Resource>();
	readonly requests: { method: string; url: URL; headers: Headers; body: string }[] = [];
	/** Addresses that went, for the sync report. */
	private history: { path: string; version: number }[] = [];
	private version = 1;
	/** Answers the next request of this method instead. */
	refuse = new Map<string, number>();

	constructor(readonly dialect: Dialect) {}

	put(path: string, ics: string): string {
		this.version += 1;
		const etag = `"v${this.version}"`;
		this.resources.set(path, { etag, ics });
		this.history.push({ path, version: this.version });
		return etag;
	}

	delete(path: string): void {
		this.version += 1;
		this.resources.delete(path);
		this.history.push({ path, version: this.version });
	}

	get net(): CalDavNet {
		return {
			resolve: async () => [{ address: "93.184.216.34" }],
			fetcher: async (input, init) => {
				const url = new URL(String(input));
				const headers = new Headers(init?.headers);
				const method = init?.method ?? "GET";
				const body = typeof init?.body === "string" ? init.body : "";
				this.requests.push({ method, url, headers, body });
				const refused = this.refuse.get(method);
				if (refused) {
					this.refuse.delete(method);
					return new Response(null, { status: refused });
				}
				if (headers.get("authorization") !== `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString("base64")}`) {
					return new Response(null, { status: 401 });
				}
				return this.answer(method, url.pathname, headers, body);
			},
		};
	}

	private listing(responses: string, token?: string): Response {
		return this.dialect.syncToken ? multistatus(responses, token) : prefixed(responses);
	}

	private answer(method: string, path: string, headers: Headers, body: string): Response {
		const { dialect } = this;
		if (method === "GET") {
			const found = this.resources.get(path);
			return found
				? new Response(found.ics, { status: 200, headers: { etag: found.etag } })
				: new Response(null, { status: 404 });
		}
		if (method === "PUT") {
			const found = this.resources.get(path);
			const match = headers.get("if-match");
			if ((headers.get("if-none-match") === "*" && found) || (match && found?.etag !== match)) {
				return new Response(null, { status: 412 });
			}
			const etag = this.put(path, body);
			return new Response(null, { status: found ? 204 : 201, headers: { etag } });
		}
		if (method === "DELETE") {
			const found = this.resources.get(path);
			if (!found) return new Response(null, { status: 404 });
			const match = headers.get("if-match");
			if (match && found.etag !== match) return new Response(null, { status: 412 });
			this.delete(path);
			return new Response(null, { status: 204 });
		}
		if (method === "REPORT" && body.includes("sync-collection")) {
			const token = /sync-token>([^<]*)<\//.exec(body)?.[1] ?? "";
			const since = token ? Number(token.split("/").at(-1)) : 0;
			const changed = [...new Set(this.history.filter((h) => h.version > since).map((h) => h.path))];
			const responses = changed
				.filter((p) => p.startsWith(path))
				.map((p) => {
					const found = this.resources.get(p);
					if (found) return ok(p, `<getetag>${found.etag}</getetag>`);
					return since ? `<response><href>${p}</href><status>HTTP/1.1 404 Not Found</status></response>` : "";
				})
				.join("");
			return this.listing(responses, `https://sync.example/${this.version}`);
		}
		if (method === "REPORT") {
			const wanted = [...body.matchAll(/<d:href>([^<]*)<\/d:href>/g)].map((m) => m[1]!);
			return this.listing(
				wanted
					.map((p) => {
						const found = this.resources.get(p);
						if (!found) return "";
						const tag = dialect.syncToken ? "C:calendar-data" : "cal:calendar-data";
						return ok(p, `<getetag>${found.etag}</getetag><${tag}>${escape(found.ics)}</${tag}>`);
					})
					.join(""),
			);
		}
		// PROPFIND
		if (body.includes("current-user-principal")) {
			return this.listing(ok(path, `<current-user-principal><href>${dialect.principal}</href></current-user-principal>`));
		}
		if (body.includes("calendar-home-set")) {
			const tag = dialect.syncToken ? "C:calendar-home-set" : "cal:calendar-home-set";
			return this.listing(ok(path, `<${tag}><href>${dialect.home}</href></${tag}>`));
		}
		const c = dialect.syncToken ? "C" : "cal";
		if (body.includes("resourcetype")) {
			const collection = (href: string, name: string, comp: string, privileges: string) =>
				ok(
					href,
					`<resourcetype><collection/><${c}:calendar/></resourcetype><displayname>${name}</displayname>` +
						`<${c}:supported-calendar-component-set><${c}:comp name="${comp}"/></${c}:supported-calendar-component-set>` +
						`<current-user-privilege-set>${privileges}</current-user-privilege-set>`,
				);
			const read = "<privilege><read/></privilege>";
			const home = new URL(dialect.home, dialect.start).pathname;
			return this.listing(
				ok(home, "<resourcetype><collection/></resourcetype>") +
					collection(dialect.work, "Work", "VEVENT", `${read}<privilege><write/></privilege>`) +
					collection(`${home}tasks/`, "Reminders", "VTODO", read) +
					collection(dialect.holidays, "Holidays", "VEVENT", read),
			);
		}
		if (body.includes("getetag")) {
			return this.listing(
				[...this.resources]
					.filter(([p]) => p.startsWith(path))
					.map(([p, r]) => ok(p, `<getetag>${r.etag}</getetag>`))
					.join(""),
			);
		}
		const props = dialect.syncToken
			? `<sync-token>https://sync.example/${this.version}</sync-token>`
			: `<cs:getctag>ctag-${this.version}</cs:getctag>`;
		return this.listing(ok(path, props));
	}
}

function ics(uid: string, summary: string, extra: string[] = [], start = "20270113T090000", end = "20270113T100000"): string {
	return [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//Apple Inc.//Mac OS X 15.0//EN",
		"BEGIN:VEVENT",
		`UID:${uid}`,
		`SUMMARY:${summary}`,
		`DTSTART;TZID=Europe/Brussels:${start}`,
		`DTEND;TZID=Europe/Brussels:${end}`,
		...extra,
		"END:VEVENT",
		"END:VCALENDAR",
		"",
	].join("\r\n");
}

let db: Db;
let locked = false;

beforeEach(() => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, migrations);
	db = createDrizzle(connection);
	configureCredentialStore(new MemoryCredentialStore());
	locked = false;
	configureCalDav({ isPaused: () => locked });
});

async function connected(dialect: Dialect) {
	const server = new FakeServer(dialect);
	server.put(`${dialect.work}one.ics`, ics("one@test", "Kickoff"));
	const account = await connectAccount(
		{ server: dialect.start, username: USER, password: PASSWORD },
		[new URL(dialect.work, new URL(dialect.home, dialect.start)).href],
		db,
		server.net,
	);
	const work = account.calendars.find((c) => c.name === "Work")!;
	const sync = () => syncAccount(account.id, db, server.net);
	return { server, account, work, sync };
}

async function events() {
	const items = await calendar.listRange({ from: "2027-01-01", to: "2027-01-31", timezone: "Europe/Brussels" }, db);
	return items.filter((item) => item.kind === "event");
}

const newEvent = (remoteCalendarId: string | null, title = "Site visit") =>
	calendar.create(
		{
			title,
			startLocal: "2027-01-20T14:00:00",
			endLocal: "2027-01-20T15:00:00",
			timezone: "Europe/Brussels",
			remoteCalendarId,
		},
		db,
	);

describe.each([
	["iCloud", ICLOUD],
	["Nextcloud", NEXTCLOUD],
])("a %s account", (_name, dialect) => {
	it("finds the calendars that hold events and keeps the password out of everything", async () => {
		const server = new FakeServer(dialect);
		const found = await accounts.find({ server: dialect.start, username: USER, password: PASSWORD }, server.net);
		expect(found.calendars.map((c) => [c.name, c.readOnly])).toEqual([
			["Work", false],
			["Holidays", true],
		]);

		const { account } = await connected(dialect);
		expect(account.lastError).toBeNull();
		expect(account.calendars.map((c) => c.synced)).toEqual([true, false]);
		expect(JSON.stringify([account, await accounts.summaries(db)])).not.toContain(PASSWORD);
		expect(JSON.stringify(db.select().from(calendarAccounts).all())).not.toContain(PASSWORD);
		expect(credentialStore().get(`calendar-account:${account.id}`)).toBe(PASSWORD);
	});

	it("pulls what was added, changed and removed", async () => {
		const { server, sync } = await connected(dialect);
		expect((await events()).map((e) => [e.title, e.calendarName, e.readOnly])).toEqual([["Kickoff", "Work", false]]);

		server.put(`${dialect.work}one.ics`, ics("one@test", "Kickoff, moved", [], "20270114T110000", "20270114T120000"));
		server.put(`${dialect.work}two.ics`, ics("two@test", "Review"));
		await sync();
		expect((await events()).map((e) => [e.title, e.startLocal])).toEqual([
			["Review", "2027-01-13T09:00:00"],
			["Kickoff, moved", "2027-01-14T11:00:00"],
		]);

		server.delete(`${dialect.work}two.ics`);
		await sync();
		expect((await events()).map((e) => e.title)).toEqual(["Kickoff, moved"]);
	});

	it("writes a new event, an edit and a removal back", async () => {
		const { server, work, sync } = await connected(dialect);
		const made = await newEvent(work.id);
		await sync();
		const path = `${dialect.work}${made.id}.ics`;
		expect(server.resources.get(path)?.ics).toContain("SUMMARY:Site visit");
		const create = server.requests.find((r) => r.method === "PUT")!;
		expect(create.headers.get("if-none-match")).toBe("*");

		const etag = server.resources.get(path)!.etag;
		await calendar.update(made.id, { title: "Site visit, confirmed" }, { scope: "all" }, db);
		await sync();
		expect(server.requests.filter((r) => r.method === "PUT").at(-1)!.headers.get("if-match")).toBe(etag);
		expect(server.resources.get(path)?.ics).toContain("SUMMARY:Site visit\\, confirmed");

		const current = server.resources.get(path)!.etag;
		await calendar.remove(made.id, { scope: "all" }, db);
		await sync();
		expect(server.requests.find((r) => r.method === "DELETE")!.headers.get("if-match")).toBe(current);
		expect(server.resources.has(path)).toBe(false);
		expect((await events()).map((e) => e.title)).toEqual(["Kickoff"]);
	});
});

describe("when the two sides disagree", () => {
	it("lets the server win and says so once", async () => {
		const { server, sync } = await connected(ICLOUD);
		const [first] = await events();
		await calendar.update(first!.eventId, { title: "Mine" }, { scope: "all" }, db);
		server.put(`${ICLOUD.work}one.ics`, ics("one@test", "Theirs"));
		await sync();
		let [now] = await events();
		expect([now!.title, now!.remoteNotice]).toEqual(["Theirs", CONFLICT_NOTICE]);

		const writes = server.requests.filter((r) => r.method === "PUT").length;
		await sync();
		expect(server.requests.filter((r) => r.method === "PUT")).toHaveLength(writes);
		await accounts.seenNotice(first!.eventId, db);
		[now] = await events();
		expect(now!.remoteNotice).toBeNull();
	});

	it("brings an event back when it changed on the server after it was removed here", async () => {
		const { server, sync } = await connected(ICLOUD);
		const [first] = await events();
		await calendar.remove(first!.eventId, { scope: "all" }, db);
		server.put(`${ICLOUD.work}one.ics`, ics("one@test", "Still on"));
		await sync();
		const [now] = await events();
		expect([now!.title, now!.eventId, now!.remoteNotice]).toEqual(["Still on", first!.eventId, CONFLICT_NOTICE]);
		expect(db.select().from(calendarRemoteDeletions).all().every((d) => d.deletedAt)).toBe(true);
	});

	it("keeps a new event in Juno when the server will not have it, and does not try again", async () => {
		const { server, work, sync } = await connected(ICLOUD);
		const made = await newEvent(work.id);
		server.refuse.set("PUT", 403);
		await sync();
		await sync();
		const row = db.select().from(calendarEvents).where(eq(calendarEvents.id, made.id)).get()!;
		expect([row.remoteCalendarId, row.remoteNotice]).toEqual([null, KEPT_LOCAL_NOTICE]);
		expect(server.requests.filter((r) => r.method === "PUT")).toHaveLength(1);
	});
});

describe("what is left as it was", () => {
	it("keeps alarms and unknown properties when an event is written back", async () => {
		const { server, sync } = await connected(ICLOUD);
		const alarm = ["X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC", "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT15M", "END:VALARM"];
		server.put(`${ICLOUD.work}one.ics`, ics("one@test", "Kickoff", alarm));
		await sync();
		const [first] = await events();
		await calendar.update(first!.eventId, { location: "Leuven" }, { scope: "all" }, db);
		await sync();
		const written = server.resources.get(`${ICLOUD.work}one.ics`)!.ics;
		expect(written).toContain("BEGIN:VALARM");
		expect(written).toContain("X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC");
		expect(written).toContain("LOCATION:Leuven");
	});

	it("shows an event it cannot keep whole as read only and never writes it", async () => {
		const { server, sync } = await connected(ICLOUD);
		server.put(`${ICLOUD.work}meeting.ics`, ics("m@test", "Board", ["ATTENDEE:mailto:a@example.com"]));
		await sync();
		const board = (await events()).find((e) => e.title === "Board")!;
		expect(board.readOnly).toBe(true);
		await expect(calendar.update(board.eventId, { title: "X" }, { scope: "all" }, db)).rejects.toThrow("read only");
		await expect(calendar.remove(board.eventId, { scope: "all" }, db)).rejects.toThrow("read only");
		expect(server.requests.some((r) => r.method === "PUT")).toBe(false);
	});

	it("writes one changed occurrence of a series as an override", async () => {
		const { server, sync } = await connected(ICLOUD);
		server.put(`${ICLOUD.work}one.ics`, ics("one@test", "Stand-up", ["RRULE:FREQ=WEEKLY;BYDAY=WE"]));
		await sync();
		const [first] = await events();
		await calendar.update(
			first!.eventId,
			{ title: "Stand-up, short" },
			{ scope: "this", occurrenceStartLocal: "2027-01-20T09:00:00" },
			db,
		);
		await sync();
		const written = server.resources.get(`${ICLOUD.work}one.ics`)!.ics;
		expect(written).toContain("RECURRENCE-ID");
		expect(written).toContain("SUMMARY:Stand-up\\, short");
		expect(written).toContain("RRULE:FREQ=WEEKLY;BYDAY=WE");
	});
});

describe("guards", () => {
	it("does nothing on the network while Juno is locked", async () => {
		const { server, work, sync } = await connected(NEXTCLOUD);
		await newEvent(work.id);
		locked = true;
		const before = server.requests.length;
		await sync();
		expect(server.requests).toHaveLength(before);
	});

	it("writes a rejected password on the account in words, without the password", async () => {
		const { server, account, sync } = await connected(NEXTCLOUD);
		server.refuse.set("PROPFIND", 401);
		const after = await sync();
		expect(after.lastError).toContain("refused the user name or password");
		expect(after.lastError).not.toContain(PASSWORD);
		expect(after.id).toBe(account.id);
		await expect(
			accounts.find({ server: NEXTCLOUD.start, username: USER, password: "wrong-password" }, server.net),
		).rejects.toThrow(/refused the user name or password/);
	});

	it("refuses an address that is not https or not public, and a redirect off the server", async () => {
		const login = { username: USER, password: PASSWORD };
		await expect(accounts.find({ server: "http://example.com", ...login })).rejects.toThrow("https");
		await expect(
			accounts.find({ server: "https://nas.example.com", ...login }, { resolve: async () => [{ address: "192.168.1.5" }] }),
		).rejects.toThrow("private address");
		const seen: string[] = [];
		await expect(
			accounts.find(
				{ server: "https://caldav.icloud.com", ...login },
				{
					resolve: async () => [{ address: "93.184.216.34" }],
					fetcher: async (url) => {
						seen.push(new URL(String(url)).host);
						return new Response(null, { status: 301, headers: { location: "https://elsewhere.example.net/" } });
					},
				},
			),
		).rejects.toThrow("must not get your password");
		expect(new Set(seen)).toEqual(new Set(["caldav.icloud.com"]));
	});

	it("leaves the server alone when a calendar is unticked or the account removed", async () => {
		const { server, account, work } = await connected(ICLOUD);
		await setCalendarSynced(work.id, false, db, server.net);
		expect(await events()).toHaveLength(0);
		await setCalendarSynced(work.id, true, db, server.net);
		expect(await events()).toHaveLength(1);

		await accounts.remove(account.id, { keepEvents: true }, db);
		const [kept] = await events();
		expect([kept!.title, kept!.remoteCalendarId]).toEqual(["Kickoff", null]);
		expect(server.requests.some((r) => r.method === "DELETE")).toBe(false);
		expect(credentialStore().get(`calendar-account:${account.id}`)).toBeFalsy();

		// Connected again, the kept event is taken up and not shown twice.
		await connectAccount(
			{ server: ICLOUD.start, username: USER, password: PASSWORD },
			account.calendars.map((c) => c.id).length ? [new URL(ICLOUD.work, ICLOUD.home).href] : [],
			db,
			server.net,
		);
		expect(await events()).toHaveLength(1);
	});
});
