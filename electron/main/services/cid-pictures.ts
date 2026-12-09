/**
 * The pictures a message carries inside it, put where its HTML names them by
 * `cid:`. A picture the message only points at elsewhere is left alone here
 * and dropped by the sanitiser, so nothing is fetched (security.md section 4).
 *
 * No Electron import, so every rule here is covered by a test.
 */

/** Pictures a message carries inside it, as the only pictures its preview draws. */
export const INLINE_PICTURE = /^image\/(png|jpeg|gif|webp)$/i;
export const MAX_INLINE_PICTURE = 5 * 1024 * 1024;

export interface CidPicture {
	contentId: string | null;
	mimeType: string;
	content: Uint8Array;
}

export function bareContentId(id: string): string {
	return id.replace(/^<|>$/g, "").toLowerCase();
}

/** Whether a message's HTML refers to a picture by this content id. */
export function referencesContentId(html: string, contentId: string): boolean {
	const wanted = bareContentId(contentId);
	for (const match of html.matchAll(/\bsrc\s*=\s*["']?cid:([^"'\s>]+)/gi)) {
		if (bareContentId(match[1]!) === wanted) return true;
	}
	return false;
}

/** The HTML with each `cid:` picture it names replaced by the picture itself, as a data address. */
export function withInlinePictures(html: string, attachments: CidPicture[]): string {
	const pictures = new Map<string, string>();
	for (const attachment of attachments) {
		if (!attachment.contentId || !INLINE_PICTURE.test(attachment.mimeType)) continue;
		if (attachment.content.length > MAX_INLINE_PICTURE) continue;
		pictures.set(
			bareContentId(attachment.contentId),
			`data:${attachment.mimeType.toLowerCase()};base64,${Buffer.from(attachment.content).toString("base64")}`,
		);
	}
	return html.replace(/(\bsrc\s*=\s*["']?)cid:([^"'\s>]+)/gi, (whole, start: string, id: string) => {
		const data = pictures.get(id.toLowerCase());
		return data ? `${start}${data}` : whole;
	});
}
