import { describe, expect, it } from "vitest";
import { CompoundFileError, isCompoundBytes, readCompound } from "./cfb-read";
import { writeCompound } from "./cfb-fixtures";

const text = (value: string) => new Uint8Array(Buffer.from(value));

describe("readCompound", () => {
	it("reads small streams from the mini stream and large ones from sectors", () => {
		const big = new Uint8Array(10_000).map((_, index) => index % 251);
		const file = writeCompound([
			{ name: "Small", data: text("hello") },
			{ name: "Big", data: big },
			{ name: "Box", children: [{ name: "Inner", data: text("inside the box") }] },
			{ name: "Empty", data: new Uint8Array(0) },
		]);
		expect(isCompoundBytes(file)).toBe(true);
		const compound = readCompound(file);
		expect(Buffer.from(compound.read("Small")!).toString()).toBe("hello");
		expect(compound.read("Big")).toEqual(big);
		expect(Buffer.from(compound.read("box/inner")!).toString()).toBe("inside the box");
		expect(compound.read("Empty")).toEqual(new Uint8Array(0));
		expect(compound.read("Missing")).toBeNull();
		expect(compound.read("Box")).toBeNull();
		expect(compound.children("Box").map((entry) => entry.path)).toEqual(["Box/Inner"]);
		expect(compound.children("").map((entry) => entry.path).sort()).toEqual(["Big", "Box", "Empty", "Small"]);
	});

	it("refuses a chain that loops", () => {
		const file = writeCompound([{ name: "Big", data: new Uint8Array(10_000) }], { loop: true });
		const compound = readCompound(file);
		expect(() => compound.read("Big")).toThrow(CompoundFileError);
	});

	it("refuses bytes that are not a compound file, and one cut short", () => {
		expect(() => readCompound(new Uint8Array(1000))).toThrow(CompoundFileError);
		const file = writeCompound([{ name: "Big", data: new Uint8Array(10_000) }]);
		const cut = file.subarray(0, 1500);
		expect(() => readCompound(cut).read("Big")).toThrow(CompoundFileError);
	});

	it("refuses a stream that says it is longer than the file", () => {
		const file = writeCompound([{ name: "Big", data: new Uint8Array(5000) }]);
		const view = new DataView(file.buffer);
		for (let at = 512; at < file.length - 128; at += 128) {
			if (view.getUint16(at, true) === "B".charCodeAt(0) && view.getUint16(at + 2, true) === "i".charCodeAt(0)) {
				view.setUint32(at + 120, 0x7fffffff, true);
			}
		}
		expect(() => readCompound(file).read("Big")).toThrow(CompoundFileError);
	});
});
