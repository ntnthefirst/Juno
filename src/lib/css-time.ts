/**
 * A CSS time as milliseconds: "360ms", "0.36s" and ".36s" are all 360.
 *
 * A token read back from the page is not always in the unit it was written
 * in. The build shortens `360ms` to `.36s`, so a reader that takes the number
 * and assumes milliseconds gets an animation that is over in a third of a
 * millisecond, in the built app only. Anything that is not a time gives
 * `fallback`.
 */
export function cssTimeMs(value: string, fallback: number): number {
	const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(ms|s)$/i.exec(value.trim());
	if (!match) return fallback;
	const amount = Number(match[1]) * (match[2]?.toLowerCase() === "s" ? 1000 : 1);
	return Number.isFinite(amount) && amount >= 0 ? amount : fallback;
}
