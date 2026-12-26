import { describe, expect, it } from "vitest";
import { WHEEL_REST, frameWheelTravel, optionAt, stepFrom, wheelStep, wheelTravel, type WheelInput, type WheelState } from "./rail";

/** Feeds a run of wheel events, `gap` milliseconds apart, and returns the steps they took. */
function feed(deltas: number[], gap = 16, start: WheelState = WHEEL_REST, from = 1000): { steps: number[]; state: WheelState; at: number } {
	let state = start;
	let at = from;
	const steps: number[] = [];
	for (const delta of deltas) {
		const result = wheelStep(state, delta, at);
		state = result.state;
		if (result.step !== 0) steps.push(result.step);
		at += gap;
	}
	return { steps, state, at };
}

function wheel(input: Partial<WheelInput>): WheelInput {
	return { deltaX: 0, deltaY: 0, deltaMode: 0, shiftKey: false, ctrlKey: false, ...input };
}

describe("wheelTravel", () => {
	it("follows the fingers on a touchpad", () => {
		// Fingers moving right send a negative deltaX.
		expect(wheelTravel(wheel({ deltaX: -12, deltaY: 2 }))).toBe(12);
		expect(wheelTravel(wheel({ deltaX: 12, deltaY: -2 }))).toBe(-12);
	});

	it("takes a wheel turned with Shift as it comes", () => {
		expect(wheelTravel(wheel({ deltaX: 100, shiftKey: true }))).toBe(100);
	});

	it("leaves an up and down scroll alone unless the rail asks for it", () => {
		expect(wheelTravel(wheel({ deltaX: 3, deltaY: 40 }))).toBeNull();
		expect(wheelTravel(wheel({ deltaX: 3, deltaY: 40 }), true)).toBe(40);
		expect(wheelTravel(wheel({}), true)).toBeNull();
	});

	it("leaves a pinch alone", () => {
		expect(wheelTravel(wheel({ deltaX: -30, ctrlKey: true }))).toBeNull();
	});

	it("turns lines into pixels", () => {
		expect(wheelTravel(wheel({ deltaY: 3, deltaMode: 1 }), true)).toBe(120);
	});
});

describe("wheelStep", () => {
	it("steps once for a swipe, however long it glides", () => {
		const swipe = [6, 14, 22, 30, 26, 20, 15, 11, 8, 6, 4, 3, 2, 1, 1];
		expect(feed(swipe).steps).toEqual([1]);
		expect(feed(swipe.map((delta) => -delta)).steps).toEqual([-1]);
	});

	it("ignores a nudge that does not travel far enough", () => {
		expect(feed([4, 6, 5, 3, 2]).steps).toEqual([]);
	});

	it("takes a second swipe after a pause", () => {
		const first = feed([10, 20, 30, 12, 4]);
		expect(feed([10, 20, 30], 16, first.state, first.at + 300).steps).toEqual([1]);
	});

	it("takes a second swipe begun while the first is still gliding out", () => {
		const first = feed([10, 25, 30, 14, 6, 3, 2, 1]);
		expect(first.steps).toEqual([1]);
		expect(feed([12, 24, 30], 16, first.state, first.at).steps).toEqual([1]);
	});

	it("does not carry one swipe's distance into the next", () => {
		const first = feed([20, 20]);
		expect(first.steps).toEqual([]);
		expect(feed([20], 16, first.state, first.at + 400).steps).toEqual([]);
	});

	it("steps for every notch of a mouse wheel, but not for one that fired twice", () => {
		expect(feed([100, 100, 100], 120).steps).toEqual([1, 1, 1]);
		expect(feed([-120], 120).steps).toEqual([-1]);
		expect(feed([100, 100], 10).steps).toEqual([1]);
	});

	it("counts a swipe at full speed as one swipe, not as notches", () => {
		expect(feed([20, 60, 110, 140, 120, 90, 60, 30, 12, 5, 2]).steps).toEqual([1]);
	});
});

describe("stepFrom", () => {
	const ids = ["mail", "calendar", "clients"] as const;

	it("moves to the neighbour and stops at either end", () => {
		expect(stepFrom(ids, "mail", 1)).toBe("calendar");
		expect(stepFrom(ids, "calendar", -1)).toBe("mail");
		expect(stepFrom(ids, "clients", 1)).toBe("clients");
		expect(stepFrom(ids, "mail", -1)).toBe("mail");
	});

	it("steps in from the end when the value is not on the rail", () => {
		expect(stepFrom<string>(ids, "agent", 1)).toBe("mail");
		expect(stepFrom<string>(ids, "agent", -1)).toBe("clients");
		expect(stepFrom<string>([], "agent", 1)).toBe("agent");
	});
});

describe("optionAt", () => {
	const spans = [
		{ left: 0, right: 40 },
		{ left: 44, right: 120 },
		null,
		{ left: 124, right: 180 },
	];

	it("finds the option under the pointer", () => {
		expect(optionAt(spans, 10)).toBe(0);
		expect(optionAt(spans, 100)).toBe(1);
		expect(optionAt(spans, 150)).toBe(3);
	});

	it("keeps the nearest in a gap and past either end", () => {
		expect(optionAt(spans, 41)).toBe(0);
		expect(optionAt(spans, 43.5)).toBe(1);
		expect(optionAt(spans, -30)).toBe(0);
		expect(optionAt(spans, 900)).toBe(3);
	});

	it("has nothing to offer on an empty rail", () => {
		expect(optionAt([], 10)).toBe(-1);
		expect(optionAt([null], 10)).toBe(-1);
	});
});

describe("frameWheelTravel", () => {
	it("reads a wheel a message passed on as the window's own", () => {
		expect(frameWheelTravel({ type: "juno.mail.wheel", ...wheel({ deltaX: 12 }) })).toBe(-12);
		expect(frameWheelTravel({ ...wheel({ deltaX: 12 }), ctrlKey: true })).toBeNull();
	});

	it("ignores what is not a wheel", () => {
		expect(frameWheelTravel({})).toBeNull();
		expect(frameWheelTravel({ ...wheel({}), deltaX: "12" })).toBeNull();
		expect(frameWheelTravel({ ...wheel({}), deltaX: Infinity })).toBeNull();
	});
});
