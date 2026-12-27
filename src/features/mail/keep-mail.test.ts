import { describe, expect, it } from "vitest";
import type { KeepMessageResult } from "@shared/types";
import { keptSentence, mailLine } from "./keep-mail";

function kept(place: { clientName?: string; projectName?: string }, attachmentsLeftOut = 0) {
	const document = { title: "Offerte (2026-10-02)", clientName: null, projectName: null, ...place } as KeepMessageResult["document"];
	return keptSentence({ document, attachmentsLeftOut });
}

describe("what is said about a mail kept as a document", () => {
	it("names the project, or else the client, or else Files", () => {
		expect(kept({ clientName: "Claes", projectName: "Veranda" })).toBe("Kept Offerte (2026-10-02) in Veranda.");
		expect(kept({ clientName: "Claes" })).toBe("Kept Offerte (2026-10-02) in Claes.");
		expect(kept({})).toBe("Kept Offerte (2026-10-02) in Files.");
	});

	it("says when attachments are not in the PDF", () => {
		expect(kept({}, 1)).toMatch(/ Its attachment is not in the PDF\.$/);
		expect(kept({}, 3)).toMatch(/ Its 3 attachments are not in the PDF\.$/);
	});

	it("names the mail by its subject and its sender, as far as it has them", () => {
		expect(mailLine({ subject: "Planning", from: { name: "Bodhi studio", address: "hi@bodhi.test" } })).toBe("Planning, from Bodhi studio");
		expect(mailLine({ subject: " ", from: { name: null, address: "hi@bodhi.test" } })).toBe("(no subject), from hi@bodhi.test");
		expect(mailLine({ subject: "Planning", from: null })).toBe("Planning");
	});
});
