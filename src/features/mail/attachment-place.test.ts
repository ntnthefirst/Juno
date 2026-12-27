import { describe, expect, it } from "vitest";
import { choiceOf, linkOfferFor, suggestedPlace } from "./attachment-place";

describe("what saving to a place can also file the conversation under", () => {
	it("offers the project when the conversation is not filed there yet", () => {
		expect(linkOfferFor({ clientId: "c", projectId: "p" }, { clientId: null, projectId: null })).toBe("project");
		expect(linkOfferFor({ clientId: "c", projectId: "p" }, { clientId: "c", projectId: "q" })).toBe("project");
		expect(linkOfferFor({ clientId: "c", projectId: "p" }, { clientId: "c", projectId: "p" })).toBeNull();
	});

	it("offers the client only to a conversation with no client, and nothing for Unfiled", () => {
		expect(linkOfferFor({ clientId: "c", projectId: "" }, { clientId: null, projectId: null })).toBe("client");
		expect(linkOfferFor({ clientId: "c", projectId: "" }, { clientId: "d", projectId: null })).toBeNull();
		expect(linkOfferFor({ clientId: "", projectId: "" }, { clientId: null, projectId: null })).toBeNull();
	});

	it("starts the pickers from the place, suggested or filed", () => {
		expect(choiceOf(null)).toEqual({ clientId: "", projectId: "" });
		expect(
			choiceOf({ clientId: "c", clientName: "Claes", projectId: "p", projectName: "Veranda", name: "Veranda", linked: false }),
		).toEqual({ clientId: "c", projectId: "p" });
	});

	it("says a place is a guess only when it is one", () => {
		const place = { clientId: null, clientName: null, projectId: "p", projectName: "Veranda", name: "Veranda", linked: false };
		expect(suggestedPlace(place)).toBe("This mail looks like part of Veranda. Change it if it is not.");
		expect(suggestedPlace({ ...place, linked: true })).toBeNull();
		expect(suggestedPlace(null)).toBeNull();
	});
});
