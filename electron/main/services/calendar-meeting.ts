/**
 * The meeting link of an event: what counts as one, and how one is found in a
 * calendar file that has no field for it. A meeting is a link, not an
 * integration (decision 112).
 */
import { safeLinkHref } from "../../shared/blocks";

/** The address as https, checked the way a link in a page is, or null when it is not one. */
export function httpsLink(raw: string): string | null {
	const href = safeLinkHref(raw);
	return href && href.startsWith("https://") ? href : null;
}

const MEETING_HOSTS = ["teams.microsoft.com", "meet.google.com", "zoom.us"];

function isMeetingHost(href: string): boolean {
	const host = new URL(href).hostname;
	return MEETING_HOSTS.some((known) => host === known || host.endsWith(`.${known}`));
}

/** The first Teams, Meet or Zoom link written into a place or a description. */
export function meetingLinkIn(text: string): string | null {
	for (const match of text.matchAll(/https:\/\/[^\s<>"'()[\]]+/gi)) {
		const href = httpsLink(match[0].replace(/[.,;:!?]+$/, ""));
		if (href && isMeetingHost(href)) return href;
	}
	return null;
}
