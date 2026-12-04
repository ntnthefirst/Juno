/**
 * One stroke for every icon, as the soft set draws it: 1.25px once drawn at
 * row sizes, 1.5px at 24 and up. Heroicons are on a 24 grid, so the width
 * passed is scaled back up by the size. Use this for a Heroicon drawn outside
 * `Icon` too, so it matches its neighbours.
 */
export function softStroke(size: number): number {
	if (size >= 24) return 1.5;
	return Math.min(2.5, Math.round((30 / size) * 100) / 100);
}
