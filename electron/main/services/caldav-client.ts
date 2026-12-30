/**
 * Talking CalDAV: discovery and the five requests a sync makes. Every request
 * goes through the public-address guard (./public-fetch.ts), and the password
 * only ever goes to the server it was typed for or another name of the same
 * owner, which is how iCloud hands an account to one of its own hosts.
 *
 * No error here carries the address beyond its host, the user name or the
 * password.
 */
import { registrableDomain } from "../../shared/mail-domains";
import type { CalendarDiscovered } from "../../shared/types";
import {
	parseMultistatus,
	propChildren,
	propComponents,
	propfindBody,
	propHref,
	propPrivileges,
	propText,
	type Multistatus,
} from "./caldav-xml";
import { PublicFetchError, requestPublic, type Fetcher, type Lookup, type PublicResponse } from "./public-fetch";

/** The network, injected so tests run with no network at all. */
export interface CalDavNet {
	fetcher?: Fetcher;
	resolve?: Lookup;
}

export class CalDavError extends Error {
	readonly status: number | null;
	constructor(message: string, status: number | null = null) {
		super(message);
		this.name = "CalDavError";
		this.status = status;
	}
}

const SIZE_LIMIT = 10 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

export interface CalDavSession {
	server: URL;
	authorization: string;
	net: CalDavNet;
}

/** The address as typed, checked. A bare host is given https. */
export function serverAddress(raw: string): URL {
	const typed = raw.trim();
	let url: URL;
	try {
		url = new URL(/^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`);
	} catch {
		throw new CalDavError("That is not a server address. It looks like https://caldav.example.com.");
	}
	if (url.protocol !== "https:") throw new CalDavError("The server address has to start with https://.");
	if (url.username || url.password) throw new CalDavError("Leave the user name and password out of the address.");
	url.hash = "";
	url.search = "";
	return url;
}

export function openSession(server: URL, username: string, password: string, net: CalDavNet = {}): CalDavSession {
	const authorization = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
	return { server, authorization, net };
}

export function mayHaveLogin(server: URL, url: URL): boolean {
	if (url.host === server.host) return true;
	const domain = registrableDomain(server.hostname);
	return url.port === "" && domain !== null && registrableDomain(url.hostname) === domain;
}

export async function send(
	session: CalDavSession,
	method: "GET" | "PROPFIND" | "REPORT" | "PUT" | "DELETE",
	address: string,
	options: { body?: string; headers?: Record<string, string> } = {},
): Promise<PublicResponse> {
	const host = new URL(address).host;
	let response: PublicResponse;
	try {
		response = await requestPublic(address, {
			method,
			label: host,
			what: "calendar",
			accept: method === "GET" ? "text/calendar" : "application/xml, text/xml",
			sizeLimit: SIZE_LIMIT,
			timeoutMs: TIMEOUT_MS,
			authorization: session.authorization,
			credentialFor: (url) => mayHaveLogin(session.server, url),
			headers: {
				...(method === "PROPFIND" || method === "REPORT" ? { "content-type": "application/xml; charset=utf-8" } : {}),
				...options.headers,
			},
			...(options.body !== undefined ? { body: options.body } : {}),
			...(session.net.fetcher ? { fetcher: session.net.fetcher } : {}),
			...(session.net.resolve ? { resolve: session.net.resolve } : {}),
		});
	} catch (cause) {
		if (cause instanceof PublicFetchError) throw new CalDavError(cause.message);
		throw new CalDavError(`Could not reach ${host}. Check the server address.`);
	}
	if (response.status === 401) {
		throw new CalDavError(`${host} refused the user name or password. Use an app password from your provider.`, 401);
	}
	return response;
}

export function refusal(url: string, status: number): CalDavError {
	return new CalDavError(`${new URL(url).host} answered ${status}. Try again later.`, status);
}

/** A PROPFIND or REPORT that has to answer with a listing. */
export async function listing(
	session: CalDavSession,
	method: "PROPFIND" | "REPORT",
	address: string,
	depth: "0" | "1",
	body: string,
): Promise<Multistatus & { url: string }> {
	const response = await send(session, method, address, { body, headers: { depth } });
	if (response.status !== 207) throw refusal(address, response.status);
	try {
		return { ...parseMultistatus(new TextDecoder().decode(response.bytes)), url: response.url };
	} catch {
		throw new CalDavError(`${new URL(address).host} did not answer as a calendar server.`);
	}
}

function absolute(href: string, base: string): string {
	return new URL(href, base).href;
}

async function principalAt(session: CalDavSession, address: string): Promise<string | null> {
	const found = await listing(session, "PROPFIND", address, "0", propfindBody(["d:current-user-principal"]));
	for (const response of found.responses) {
		const href = propHref(response, "current-user-principal");
		if (href) return absolute(href, found.url);
	}
	return null;
}

export interface FoundCalendar extends CalendarDiscovered {
	ctag: string | null;
}

/** From a server address to the calendars that hold events (RFC 4791 and 6764). */
export async function discover(session: CalDavSession): Promise<FoundCalendar[]> {
	const host = session.server.host;
	let principal: string | null = null;
	try {
		principal = await principalAt(session, session.server.href);
	} catch (cause) {
		// The bare domain often serves a web page: the well-known address says where CalDAV is.
		if (!(cause instanceof CalDavError) || cause.status === 401) throw cause;
	}
	principal ??= await principalAt(session, new URL("/.well-known/caldav", session.server).href);
	if (!principal) throw new CalDavError(`${host} did not say who you are signed in as. Check the server address.`);

	const account = await listing(session, "PROPFIND", principal, "0", propfindBody(["c:calendar-home-set"]));
	const home = account.responses.map((r) => propHref(r, "calendar-home-set")).find((href) => href);
	if (!home) throw new CalDavError(`${host} has no calendars for this login.`);

	const all = await listing(
		session,
		"PROPFIND",
		absolute(home, account.url),
		"1",
		propfindBody([
			"d:resourcetype",
			"d:displayname",
			"c:supported-calendar-component-set",
			"d:current-user-privilege-set",
			"cs:getctag",
		]),
	);
	const calendars: FoundCalendar[] = [];
	for (const response of all.responses) {
		if (!propChildren(response, "resourcetype")?.includes("calendar")) continue;
		const components = propComponents(response, "supported-calendar-component-set");
		if (components && !components.includes("VEVENT")) continue;
		const rights = propPrivileges(response, "current-user-privilege-set");
		const href = absolute(response.href, all.url);
		calendars.push({
			href: href.endsWith("/") ? href : `${href}/`,
			name: (propText(response, "displayname") ?? "Calendar").slice(0, 120),
			readOnly: rights !== null && !rights.some((r) => r === "write" || r === "write-content" || r === "all"),
			ctag: propText(response, "getctag"),
		});
	}
	return calendars;
}
