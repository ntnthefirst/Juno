import { describe, expect, it } from "vitest";
import { boundsCentre, boundsDiagonal, lit, START_ANGLE, viewBasis } from "./model-view";

const row = (basis: readonly number[], index: number) => basis.slice(index * 3, index * 3 + 3).map((value) => Math.round(value * 1e6) / 1e6 + 0);
const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i]!, 0);

describe("the view of a model", () => {
	it("looks at the front when it is level, whichever axis is up", () => {
		const z = viewBasis({ yaw: 0, pitch: 0 }, "z");
		expect([row(z, 0), row(z, 1), row(z, 2)]).toEqual([[1, 0, 0], [0, 0, 1], [0, -1, 0]]);
		const y = viewBasis({ yaw: 0, pitch: 0 }, "y");
		expect([row(y, 0), row(y, 1), row(y, 2)]).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
	});

	it("looks down on the top when it is upright", () => {
		expect(row(viewBasis({ yaw: 0, pitch: Math.PI / 2 }, "z"), 2)).toEqual([0, 0, 1]);
		expect(row(viewBasis({ yaw: 0, pitch: Math.PI / 2 }, "y"), 2)).toEqual([0, 1, 0]);
	});

	it("keeps three unit vectors square to each other, and never mirrors", () => {
		for (const axis of ["y", "z"] as const) {
			const basis = viewBasis(START_ANGLE, axis);
			const [r, u, t] = [basis.slice(0, 3), basis.slice(3, 6), basis.slice(6, 9)];
			for (const vector of [r, u, t]) expect(dot(vector, vector)).toBeCloseTo(1);
			expect(dot(r, u)).toBeCloseTo(0);
			expect(dot(u, t)).toBeCloseTo(0);
			const cross = [r[1]! * u[2]! - r[2]! * u[1]!, r[2]! * u[0]! - r[0]! * u[2]!, r[0]! * u[1]! - r[1]! * u[0]!];
			expect(dot(cross, t)).toBeCloseTo(1);
		}
	});

	it("measures the box, and never as nothing", () => {
		expect(boundsCentre({ min: [0, -2, 4], max: [2, 2, 4] })).toEqual([1, 0, 4]);
		expect(boundsDiagonal({ min: [0, 0, 0], max: [3, 4, 0] })).toBe(5);
		expect(boundsDiagonal({ min: [1, 1, 1], max: [1, 1, 1] })).toBe(1);
	});

	it("lights both sides of a face alike, brighter from the left and above", () => {
		expect(lit(0, 0.6, 0.8)).toBeCloseTo(lit(0, -0.6, -0.8));
		expect(lit(0, 0.6, 0.8)).toBeGreaterThan(0.95);
		expect(lit(-1, 0, 0)).toBeGreaterThan(lit(0, -0.8, 0.6));
		expect(lit(0, -0.8, 0.6)).toBeGreaterThan(lit(1, 0, 0));
		expect(lit(1, 0, 0)).toBeGreaterThanOrEqual(0);
	});
});
