import { beforeEach, describe, expect, it } from "vitest";
import { dropWarm, openWarm, warmFamily, warmSlot } from "./warm";

describe("warm", () => {
	beforeEach(() => {
		dropWarm();
		openWarm();
	});

	it("gives back what was kept, and nothing before that", () => {
		const slot = warmSlot<number[]>("rows");
		expect(slot.read()).toBeUndefined();
		slot.keep([1, 2]);
		expect(slot.read()).toEqual([1, 2]);
		slot.keep([3]);
		expect(slot.read()).toEqual([3]);
	});

	it("keeps a value that is empty or false apart from one that is missing", () => {
		const rows = warmSlot<string[]>("empty");
		rows.keep([]);
		expect(rows.read()).toEqual([]);
		const flag = warmSlot<boolean>("flag");
		flag.keep(false);
		expect(flag.read()).toBe(false);
	});

	it("keeps a family's values apart by key", () => {
		const documents = warmFamily<string>("documents");
		documents("client:a").keep("a");
		documents("client:b").keep("b");
		expect(documents("client:a").read()).toBe("a");
		expect(documents("client:b").read()).toBe("b");
		expect(documents("client:c").read()).toBeUndefined();
	});

	it("forgets the value read longest ago once it is full", () => {
		const family = warmFamily<number>("n");
		for (let i = 0; i < 48; i++) family(String(i)).keep(i);
		// Reading the first one makes the second the oldest.
		expect(family("0").read()).toBe(0);
		family("new").keep(99);
		expect(family("1").read()).toBeUndefined();
		expect(family("0").read()).toBe(0);
		expect(family("new").read()).toBe(99);
	});

	it("forgets everything when dropped, and keeps nothing until opened again", () => {
		const slot = warmSlot<number>("one");
		slot.keep(1);
		dropWarm();
		expect(slot.read()).toBeUndefined();
		// A read that was on its way when Juno locked lands here.
		slot.keep(2);
		expect(slot.read()).toBeUndefined();
		openWarm();
		slot.keep(3);
		expect(slot.read()).toBe(3);
	});
});
