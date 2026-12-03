import { describe, expect, it } from "vitest";
import { DRAG_TYPE, encodeDrag } from "../features/documents/drop-routing";
import { THREAD_DRAG_TYPE } from "../features/mail/drag";
import { carriedBy, dropHeading, dropMessage, readDrop } from "./rail-drop";

function data(entries: Record<string, string>) {
	return (type: string) => entries[type] ?? "";
}

describe("carriedBy", () => {
	it("knows conversations and documents by their own types", () => {
		expect(carriedBy([THREAD_DRAG_TYPE], false)).toBe("threads");
		expect(carriedBy([DRAG_TYPE], false)).toBe("documents");
	});

	it("takes files only when they are Juno's own documents coming back", () => {
		expect(carriedBy(["Files"], true)).toBe("documents");
		expect(carriedBy(["Files"], false)).toBeNull();
	});

	it("ignores anything else", () => {
		expect(carriedBy(["text/plain"], false)).toBeNull();
		expect(carriedBy([], true)).toBeNull();
	});
});

describe("readDrop", () => {
	it("reads conversation ids", () => {
		expect(readDrop(data({ [THREAD_DRAG_TYPE]: JSON.stringify(["a", "b"]) }), null)).toEqual({ kind: "threads", ids: ["a", "b"] });
	});

	it("reads documents dragged inside the window", () => {
		const raw = encodeDrag({ kind: "documents", ids: ["d1"] });
		expect(readDrop(data({ [DRAG_TYPE]: raw }), null)).toEqual({ kind: "documents", ids: ["d1"] });
	});

	it("reads documents that left as files and came back", () => {
		expect(readDrop(data({}), ["d1", "d2"])).toEqual({ kind: "documents", ids: ["d1", "d2"] });
	});

	it("refuses an empty or broken payload", () => {
		expect(readDrop(data({ [THREAD_DRAG_TYPE]: "[]" }), null)).toBeNull();
		expect(readDrop(data({ [THREAD_DRAG_TYPE]: "{not json" }), null)).toBeNull();
		expect(readDrop(data({ [DRAG_TYPE]: JSON.stringify({ kind: "folders", ids: ["x"] }) }), null)).toBeNull();
		expect(readDrop(data({}), [])).toBeNull();
		expect(readDrop(data({}), null)).toBeNull();
	});
});

describe("dropMessage", () => {
	it("says what was filed or moved, and where", () => {
		expect(dropMessage("threads", 1, "Acme")).toBe("Filed under Acme.");
		expect(dropMessage("threads", 3, "Acme")).toBe("3 conversations filed under Acme.");
		expect(dropMessage("documents", 1, "Website")).toBe("Moved to Website.");
		expect(dropMessage("documents", 2, "Website")).toBe("2 documents moved to Website.");
	});

	it("heads the list for the place", () => {
		expect(dropHeading("client")).toBe("File under a client");
		expect(dropHeading("project")).toBe("File under a project");
	});
});
