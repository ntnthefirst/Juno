import { describe, expect, it } from "vitest";
import { keepSame } from "./keep-same";

describe("keepSame", () => {
	it("hands back what was there when nothing changed", () => {
		const before = { status: "ready", rows: [{ id: "a", name: "Noir", tags: ["x"] }, { id: "b", name: "Atelier", tags: [] }] };
		const after = { status: "ready", rows: [{ id: "a", name: "Noir", tags: ["x"] }, { id: "b", name: "Atelier", tags: [] }] };
		expect(keepSame(before, after)).toBe(before);
	});

	it("keeps the rows that did not change and takes the one that did", () => {
		const before = [{ id: "a", name: "Noir" }, { id: "b", name: "Atelier" }];
		const after = [{ id: "a", name: "Noir" }, { id: "b", name: "Atelier Nord" }];
		const kept = keepSame(before, after);
		expect(kept).not.toBe(before);
		expect(kept).toEqual(after);
		expect(kept[0]).toBe(before[0]);
		expect(kept[1]).not.toBe(before[1]);
		expect(kept[1]).toEqual(after[1]);
	});

	it("matches rows by id, so a new first row leaves the others as they were", () => {
		const before = [{ id: "a", n: 1 }, { id: "b", n: 2 }];
		const after = [{ id: "new", n: 0 }, { id: "a", n: 1 }, { id: "b", n: 2 }];
		const kept = keepSame(before, after);
		expect(kept).toEqual(after);
		expect(kept[1]).toBe(before[0]);
		expect(kept[2]).toBe(before[1]);
	});

	it("sees a row that went, a new order and a field that went", () => {
		const before = [{ id: "a", n: 1 }, { id: "b", n: 2 }];
		expect(keepSame(before, [{ id: "a", n: 1 }])).toEqual([{ id: "a", n: 1 }]);
		const turned = keepSame(before, [{ id: "b", n: 2 }, { id: "a", n: 1 }]);
		expect(turned).not.toBe(before);
		expect(turned[0]).toBe(before[1]);
		expect(keepSame({ a: 1, b: 2 }, { a: 1 })).toEqual({ a: 1 });
		expect(keepSame<Record<string, unknown>>({ a: undefined }, { b: undefined })).toEqual({ b: undefined });
	});

	it("matches rows without an id by their place", () => {
		const before = [[1, 2], [3, 4]];
		const kept = keepSame(before, [[1, 2], [3, 5]]);
		expect(kept[0]).toBe(before[0]);
		expect(kept[1]).toEqual([3, 5]);
	});

	it("takes what is not a plain object as read", () => {
		const before = { at: new Date(0), bytes: new Uint8Array([1]) };
		const after = { at: new Date(0), bytes: new Uint8Array([1]) };
		const kept = keepSame(before, after);
		expect(kept.at).toBe(after.at);
		expect(kept.bytes).toBe(after.bytes);
	});

	it("tells an empty list from a missing one and null from an object", () => {
		expect(keepSame<unknown>(null, { a: 1 })).toEqual({ a: 1 });
		expect(keepSame<unknown>({ a: 1 }, null)).toBeNull();
		const empty: number[] = [];
		expect(keepSame(empty, [])).toBe(empty);
		expect(keepSame<unknown>([], {})).toEqual({});
	});
});
