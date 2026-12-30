/**
 * What a domain name says about who is behind it.
 *
 * Two things ask: a sender's logo, which is only looked for on a domain that
 * belongs to one company (decision 119), and a calendar login, which may only
 * follow a server to another name of the same owner (decision 118).
 */

/** Providers where anyone can have an address, so the domain says nothing about the sender. */
export const FREE_MAIL_DOMAINS: ReadonlySet<string> = new Set([
	"gmail.com",
	"googlemail.com",
	"outlook.com",
	"outlook.be",
	"outlook.fr",
	"hotmail.com",
	"hotmail.be",
	"hotmail.fr",
	"hotmail.nl",
	"live.com",
	"live.be",
	"live.nl",
	"msn.com",
	"yahoo.com",
	"yahoo.fr",
	"yahoo.co.uk",
	"ymail.com",
	"aol.com",
	"icloud.com",
	"me.com",
	"mac.com",
	"proton.me",
	"protonmail.com",
	"pm.me",
	"gmx.com",
	"gmx.net",
	"gmx.de",
	"mail.com",
	"zoho.com",
	"fastmail.com",
	"tutanota.com",
	"tuta.io",
	"yandex.com",
	"telenet.be",
	"pandora.be",
	"proximus.be",
	"skynet.be",
	"scarlet.be",
	"belgacom.net",
	"voo.be",
	"edpnet.be",
	"ziggo.nl",
	"kpnmail.nl",
	"kpnplanet.nl",
	"planet.nl",
	"home.nl",
	"xs4all.nl",
	"hetnet.nl",
	"orange.fr",
	"free.fr",
	"wanadoo.fr",
	"web.de",
	"t-online.de",
]);

/**
 * Endings under which unrelated people register names, so the part before them
 * is what tells two owners apart. Not the whole public suffix list: the ones a
 * Belgian business is likely to meet, and the common dynamic DNS names a
 * server at home hides behind.
 */
const SHARED_SUFFIXES: ReadonlySet<string> = new Set([
	"co.uk",
	"org.uk",
	"me.uk",
	"ac.uk",
	"gov.uk",
	"co.be",
	"ac.be",
	"com.au",
	"net.au",
	"org.au",
	"co.nz",
	"co.za",
	"co.jp",
	"co.in",
	"com.br",
	"com.tr",
	"com.pl",
	"com.es",
	"com.fr",
	"co.at",
	"or.at",
	"duckdns.org",
	"ddns.net",
	"no-ip.org",
	"dyndns.org",
	"hopto.org",
	"synology.me",
	"myds.me",
	"github.io",
	"pages.dev",
	"web.app",
]);

const HOST = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/;

/**
 * The part of a host name one owner registered: `mail.acme.co.uk` is
 * `acme.co.uk`. Null for an address that is not a name (an IP address, a bare
 * word).
 */
export function registrableDomain(host: string): string | null {
	const name = host.trim().toLowerCase().replace(/\.$/, "");
	if (!HOST.test(name) || name.length > 253) return null;
	const labels = name.split(".");
	if (/^\d+$/.test(labels.at(-1)!)) return null;
	const two = labels.slice(-2).join(".");
	if (!SHARED_SUFFIXES.has(two)) return two;
	return labels.length >= 3 ? labels.slice(-3).join(".") : null;
}

/** The company domain behind a mail address, or null for a private one. */
export function domainOfAddress(address: string): string | null {
	const at = address.lastIndexOf("@");
	if (at < 1) return null;
	const domain = registrableDomain(address.slice(at + 1));
	return domain && !FREE_MAIL_DOMAINS.has(domain) ? domain : null;
}

/** The company domain of a website as somebody typed it, with or without https. */
export function domainOfWebsite(website: string): string | null {
	const typed = website.trim();
	if (!typed) return null;
	let host: string;
	try {
		host = new URL(/^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`).hostname;
	} catch {
		return null;
	}
	const domain = registrableDomain(host);
	return domain && !FREE_MAIL_DOMAINS.has(domain) ? domain : null;
}
