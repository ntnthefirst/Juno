/**
 * The XML of CalDAV: the few request bodies Juno sends, and the multistatus
 * answer read into plain objects. Read with htmlparser2 in XML mode, which
 * expands no entity a document declares for itself. Namespace prefixes differ
 * from server to server, so elements are matched by their local name.
 */
import { parseDocument } from "htmlparser2";

type Node = ReturnType<typeof parseDocument>["children"][number];
type Element = Extract<Node, { attribs: Record<string, string> }>;

function isElement(node: Node): node is Element {
	return node.type === "tag" || node.type === "script" || node.type === "style";
}

function localName(element: Element): string {
	return element.name.slice(element.name.indexOf(":") + 1).toLowerCase();
}

function childrenOf(node: Element, name?: string): Element[] {
	return node.children.filter(isElement).filter((child) => name === undefined || localName(child) === name);
}

function textOf(node: Node): string {
	if (node.type === "text") return node.data;
	return "children" in node ? node.children.map(textOf).join("") : "";
}

export interface DavResponse {
	href: string;
	/** The response's own status, as sync-collection gives for a resource that went. */
	status: number | null;
	/** The properties that were answered with 200, by local name. */
	props: Map<string, Element>;
}

export interface Multistatus {
	responses: DavResponse[];
	syncToken: string | null;
}

function statusCode(element: Element | undefined): number | null {
	const match = element ? /\s(\d{3})(\s|$)/.exec(textOf(element)) : null;
	return match ? Number(match[1]) : null;
}

export function parseMultistatus(xml: string): Multistatus {
	const root = parseDocument(xml, { xmlMode: true }).children.filter(isElement).find((e) => localName(e) === "multistatus");
	if (!root) throw new Error("The server did not answer with a CalDAV listing.");
	const responses = childrenOf(root, "response").map((response) => {
		const props = new Map<string, Element>();
		for (const propstat of childrenOf(response, "propstat")) {
			const code = statusCode(childrenOf(propstat, "status")[0]);
			if (code !== null && code !== 200) continue;
			for (const prop of childrenOf(propstat, "prop")) {
				for (const value of childrenOf(prop)) props.set(localName(value), value);
			}
		}
		const href = childrenOf(response, "href")[0];
		return { href: href ? textOf(href).trim() : "", status: statusCode(childrenOf(response, "status")[0]), props };
	});
	const token = childrenOf(root, "sync-token")[0];
	return { responses, syncToken: token ? textOf(token).trim() : null };
}

/** The text of a property, or null when it was not answered. */
export function propText(response: DavResponse, name: string): string | null {
	const element = response.props.get(name);
	if (!element) return null;
	const text = textOf(element).trim();
	return text || null;
}

/** The text of a property's content, untrimmed, for calendar data. */
export function propRaw(response: DavResponse, name: string): string | null {
	const element = response.props.get(name);
	return element ? textOf(element) : null;
}

/** The address inside a property such as current-user-principal. */
export function propHref(response: DavResponse, name: string): string | null {
	const element = response.props.get(name);
	const href = element ? childrenOf(element, "href")[0] : undefined;
	return href ? textOf(href).trim() || null : null;
}

/** The local names of a property's children: the kinds of a resourcetype. */
export function propChildren(response: DavResponse, name: string): string[] | null {
	const element = response.props.get(name);
	return element ? childrenOf(element).map(localName) : null;
}

/** The `name` attributes under a property, as supported-calendar-component-set lists them. */
export function propComponents(response: DavResponse, name: string): string[] | null {
	const element = response.props.get(name);
	return element ? childrenOf(element).map((child) => (child.attribs.name ?? "").toUpperCase()) : null;
}

/** The rights in a current-user-privilege-set. */
export function propPrivileges(response: DavResponse, name: string): string[] | null {
	const element = response.props.get(name);
	if (!element) return null;
	return childrenOf(element, "privilege").flatMap((privilege) => childrenOf(privilege).map(localName));
}

/* -------------------------------------------------------------- requests */

const NAMESPACES =
	'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/"';

function escape(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** `names` are prefixed, such as `d:displayname`. */
export function propfindBody(names: string[]): string {
	const props = names.map((name) => `<${name}/>`).join("");
	return `<?xml version="1.0" encoding="utf-8"?><d:propfind ${NAMESPACES}><d:prop>${props}</d:prop></d:propfind>`;
}

export function syncBody(token: string | null): string {
	return (
		`<?xml version="1.0" encoding="utf-8"?><d:sync-collection ${NAMESPACES}>` +
		`<d:sync-token>${escape(token ?? "")}</d:sync-token><d:sync-level>1</d:sync-level>` +
		`<d:prop><d:getetag/></d:prop></d:sync-collection>`
	);
}

export function multigetBody(paths: string[]): string {
	const hrefs = paths.map((path) => `<d:href>${escape(path)}</d:href>`).join("");
	return (
		`<?xml version="1.0" encoding="utf-8"?><c:calendar-multiget ${NAMESPACES}>` +
		`<d:prop><d:getetag/><c:calendar-data/></d:prop>${hrefs}</c:calendar-multiget>`
	);
}
