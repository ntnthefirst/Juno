/**
 * The icon of a company that mails you, beside its mail and its client
 * (decision 119). Off until the owner switches it on.
 *
 * What leaves this machine: one request per company domain for its favicon,
 * at most once in 30 days, or 7 when there was none. Never per message, never
 * with anything that says which mail asked, and never for a private provider.
 * The window names mail addresses and client ids, and only a domain Juno
 * already holds is asked, so nothing drawn on screen can choose an address to
 * fetch.
 *
 * The bytes are drawn again, small, as a PNG by the unseen window that draws
 * pictures for an agent: it has no network and runs none of them.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { parseDocument } from "htmlparser2";
import { domainOfAddress, domainOfWebsite, registrableDomain } from "../../shared/mail-domains";
import type { SenderLogoSettings } from "../../shared/types";
import { getDb, type Db } from "../db";
import { clientEmails, clientLinks, clients, mailMessages } from "../db/schema";
import type { RasterJob, RasterResult } from "./agent-pictures";
import { sniffImage } from "./page-images";
import { fetchPublic, type Fetcher, type Lookup } from "./public-fetch";
import * as settingsStore from "./settings";

const ICON_LIMIT = 200_000;
const PAGE_LIMIT = 1_000_000;
const TIMEOUT_MS = 10_000;
const FRESH_MS = 30 * 24 * 60 * 60 * 1000;
const MISSING_MS = 7 * 24 * 60 * 60 * 1000;
const EDGE = 96;
const FILE_NAME = /^[a-z0-9.-]+\.png$/;

interface Options {
	directory: string;
	rasterise: (jobs: RasterJob[]) => Promise<RasterResult[]>;
	isPaused?: () => boolean;
	onChanged?: () => void;
	fetcher?: Fetcher;
	resolve?: Lookup;
}

let options: Options | null = null;
let queue: Promise<unknown> = Promise.resolve();
const waiting = new Set<string>();

export function configureSenderLogos(next: Options | null): void {
	options = next;
	waiting.clear();
}

/** Resolves when nothing is being fetched. For tests. */
export function idle(): Promise<unknown> {
	return queue;
}

function fileOf(domain: string, extension: "png" | "none"): string {
	return join(options!.directory, `${domain}.${extension}`);
}

function ageOf(path: string): number | null {
	try {
		return Date.now() - statSync(path).mtimeMs;
	} catch {
		return null;
	}
}

function savedCount(): number {
	if (!options || !existsSync(options.directory)) return 0;
	return readdirSync(options.directory).filter((name) => name.endsWith(".png")).length;
}

export async function settings(): Promise<SenderLogoSettings> {
	return { enabled: await settingsStore.getSenderLogos(), saved: savedCount() };
}

export async function setEnabled(enabled: boolean): Promise<SenderLogoSettings> {
	await settingsStore.setSenderLogos(enabled);
	if (!enabled) waiting.clear();
	options?.onChanged?.();
	return settings();
}

export async function clear(): Promise<SenderLogoSettings> {
	waiting.clear();
	await queue;
	if (options) rmSync(options.directory, { recursive: true, force: true });
	options?.onChanged?.();
	return settings();
}

async function allowed(): Promise<boolean> {
	return !!options && !options.isPaused?.() && (await settingsStore.getSenderLogos());
}

/* -------------------------------------------------------------- fetching */

function mediaTypeOf(bytes: Uint8Array): string | null {
	const ico = bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0;
	return ico ? "image/x-icon" : (sniffImage(bytes)?.mime ?? null);
}

async function fetchFrom(address: string, accept: string, sizeLimit: number, domain: string) {
	const result = await fetchPublic(address, {
		label: domain,
		what: "icon",
		accept,
		sizeLimit,
		timeoutMs: TIMEOUT_MS,
		mayRedirect: (next) => registrableDomain(next.hostname) === domain,
		...(options!.fetcher ? { fetcher: options!.fetcher } : {}),
		...(options!.resolve ? { resolve: options!.resolve } : {}),
	});
	return result.notModified ? null : result;
}

/** The icon at this address drawn again as a small PNG, or null. */
async function iconAt(address: string, domain: string): Promise<Buffer | null> {
	try {
		const found = await fetchFrom(address, "image/png, image/x-icon, image/*", ICON_LIMIT, domain);
		const mediaType = found ? mediaTypeOf(found.bytes) : null;
		if (!found || !mediaType) return null;
		const [drawn] = await options!.rasterise([
			{
				kind: "image",
				data: found.bytes,
				// The window reads the type from the bytes; this only asks it for a PNG back.
				mediaType: mediaType === "image/jpeg" ? "image/png" : mediaType,
				maxEdge: EDGE,
				maxBytesEach: ICON_LIMIT,
			},
		]);
		const picture = drawn?.pictures[0];
		return picture && picture.mimeType === "image/png" ? picture.data : null;
	} catch {
		return null;
	}
}

/** The addresses a home page names as its icon, on that same host only. */
export function iconLinks(html: string, page: string): string[] {
	const base = new URL(page);
	const found: string[] = [];
	const walk = (nodes: ReturnType<typeof parseDocument>["children"]) => {
		for (const node of nodes) {
			if ("attribs" in node && node.name === "link") {
				const rel = (node.attribs.rel ?? "").toLowerCase().split(/\s+/);
				if (rel.includes("icon") && node.attribs.href) {
					try {
						const url = new URL(node.attribs.href, base);
						url.search = "";
						url.hash = "";
						if (url.protocol === "https:" && url.host === base.host) found.push(url.href);
					} catch {
						// Not an address.
					}
				}
			}
			if ("children" in node) walk(node.children);
		}
	};
	walk(parseDocument(html).children);
	return [...new Set(found)];
}

async function lookFor(domain: string): Promise<Buffer | null> {
	const direct = await iconAt(`https://${domain}/favicon.ico`, domain);
	if (direct) return direct;
	try {
		const page = await fetchFrom(`https://${domain}/`, "text/html", PAGE_LIMIT, domain);
		if (!page) return null;
		for (const address of iconLinks(new TextDecoder().decode(page.bytes), page.url).slice(0, 2)) {
			const icon = await iconAt(address, domain);
			if (icon) return icon;
		}
	} catch {
		// No home page, or one too large to read.
	}
	return null;
}

function want(domain: string): void {
	const missing = ageOf(fileOf(domain, "none"));
	const saved = ageOf(fileOf(domain, "png"));
	if (missing !== null && missing < MISSING_MS) return;
	if (saved !== null && saved < FRESH_MS) return;
	if (waiting.has(domain)) return;
	waiting.add(domain);
	const work = async () => {
		// Switched off, locked or cleared since it was asked for.
		if (!waiting.has(domain) || !(await allowed())) return;
		const icon = await lookFor(domain);
		if (!(await settingsStore.getSenderLogos())) return;
		mkdirSync(options!.directory, { recursive: true });
		if (icon) {
			writeFileSync(fileOf(domain, "png"), icon);
			rmSync(fileOf(domain, "none"), { force: true });
			options!.onChanged?.();
		} else {
			writeFileSync(fileOf(domain, "none"), "");
		}
	};
	queue = queue
		.then(work)
		.catch(() => undefined)
		.finally(() => waiting.delete(domain));
}

/* --------------------------------------------------------------- reading */

/** The saved logo's address, asking for it first when there is none or it is old. */
function addressOf(domain: string): string | null {
	want(domain);
	try {
		const at = Math.round(statSync(fileOf(domain, "png")).mtimeMs);
		return `app://asset/logo/${domain}.png?v=${at}`;
	} catch {
		return null;
	}
}

export async function forAddresses(addresses: string[], db: Db = getDb()): Promise<Record<string, string>> {
	const wanted = [...new Set(addresses)].filter((address) => domainOfAddress(address)).slice(0, 500);
	if (wanted.length === 0 || !(await allowed())) return {};
	// Only an address mail has really come from.
	const senders = db
		.selectDistinct({ address: mailMessages.fromAddress })
		.from(mailMessages)
		.where(and(inArray(mailMessages.fromAddress, wanted), isNull(mailMessages.deletedAt)))
		.all();
	const found: Record<string, string> = {};
	for (const { address } of senders) {
		if (!address) continue;
		const url = addressOf(domainOfAddress(address)!);
		if (url) found[address] = url;
	}
	return found;
}

/** A client's company domain: its website first, then its own mail address. */
function clientDomains(ids: string[], db: Db): Map<string, string> {
	const found = new Map<string, string>();
	const take = (id: string, domain: string | null) => {
		if (domain && !found.has(id)) found.set(id, domain);
	};
	for (const row of db
		.select({ id: clients.id, website: clients.website })
		.from(clients)
		.where(and(inArray(clients.id, ids), isNull(clients.deletedAt)))
		.all()) {
		if (row.website) take(row.id, domainOfWebsite(row.website));
	}
	for (const row of db
		.select({ id: clientLinks.clientId, url: clientLinks.url })
		.from(clientLinks)
		.where(and(inArray(clientLinks.clientId, ids), eq(clientLinks.kind, "website"), isNull(clientLinks.deletedAt)))
		.orderBy(asc(clientLinks.createdAt), asc(clientLinks.id))
		.all()) {
		take(row.id, domainOfWebsite(row.url));
	}
	for (const row of db
		.select({ id: clientEmails.clientId, email: clientEmails.email, primary: clientEmails.isPrimary })
		.from(clientEmails)
		.where(and(inArray(clientEmails.clientId, ids), isNull(clientEmails.deletedAt)))
		.orderBy(asc(clientEmails.createdAt), asc(clientEmails.id))
		.all()
		.sort((a, b) => Number(b.primary) - Number(a.primary))) {
		take(row.id, domainOfAddress(row.email));
	}
	return found;
}

export async function forClients(ids: string[], db: Db = getDb()): Promise<Record<string, string>> {
	const wanted = [...new Set(ids)].slice(0, 2000);
	if (wanted.length === 0 || !(await allowed())) return {};
	const found: Record<string, string> = {};
	for (const [id, domain] of clientDomains(wanted, db)) {
		const url = addressOf(domain);
		if (url) found[id] = url;
	}
	return found;
}

/** The file behind `app://asset/logo/<domain>.png`. */
export function serve(name: string): { path: string; mimeType: string } {
	if (!options || !FILE_NAME.test(name) || name.includes("..")) throw new Error("That is not a logo.");
	const path = join(options.directory, name);
	if (!existsSync(path)) throw new Error("That logo is not saved.");
	return { path, mimeType: "image/png" };
}
