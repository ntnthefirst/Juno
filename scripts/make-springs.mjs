/**
 * Prints the three spring curves in brand/tokens.css.
 *
 *   node scripts/make-springs.mjs
 *
 * A spring is described the way Apple's interface guidelines draw it: by how
 * much it bounces, from 0 (it settles without passing its target) towards 1.
 * The curve is the step response of a damped spring, damping ratio
 * 1 - bounce (0, 0.15 and 0.3 are the smooth, snappy and bouncy springs of
 * SwiftUI), run until what is left of the movement is under a fifth of a
 * percent, and written as a CSS `linear()` easing: the browser has no spring
 * of its own, and a cubic-bezier cannot pass its target and come back twice.
 *
 * The points are thinned until no part of the curve is more than 0.15% of
 * the travel from the line drawn through them, which keeps a token to a
 * couple of dozen stops. Change a bounce here, run it, and paste the three
 * lines over the ones in brand/tokens.css and src/styles/tokens.css.
 */
const SPRINGS = [
	{ name: "--ease-smooth", bounce: 0 },
	{ name: "--ease-snappy", bounce: 0.15 },
	{ name: "--ease-spring", bounce: 0.3 },
];

const REST = 0.002;
const TOLERANCE = 0.0015;
const SAMPLES = 600;

/** Where a spring let go at 0 and pulled to 1 has got to, at time `t` in units of its own period over 2 pi. */
function position(damping, t) {
	if (damping >= 1) return 1 - Math.exp(-t) * (1 + t);
	const frequency = Math.sqrt(1 - damping * damping);
	return 1 - Math.exp(-damping * t) * (Math.cos(frequency * t) + (damping / frequency) * Math.sin(frequency * t));
}

/** How far from rest it can still be at time `t`. */
function remaining(damping, t) {
	if (damping >= 1) return Math.exp(-t) * (1 + t);
	return Math.exp(-damping * t) / Math.sqrt(1 - damping * damping);
}

function settleTime(damping) {
	let t = 0;
	while (remaining(damping, t) > REST) t += 0.01;
	return t;
}

/** Ramer, Douglas and Peucker: keeps the points a straight line between its neighbours would miss. */
function thin(points, first, last, keep) {
	let worst = 0;
	let index = -1;
	const [x1, y1] = points[first];
	const [x2, y2] = points[last];
	for (let i = first + 1; i < last; i++) {
		const [x, y] = points[i];
		const onLine = y1 + ((y2 - y1) * (x - x1)) / (x2 - x1);
		const off = Math.abs(y - onLine);
		if (off > worst) {
			worst = off;
			index = i;
		}
	}
	if (worst <= TOLERANCE) return;
	keep.add(index);
	thin(points, first, index, keep);
	thin(points, index, last, keep);
}

function easing(bounce) {
	const damping = 1 - bounce;
	const end = settleTime(damping);
	const points = Array.from({ length: SAMPLES + 1 }, (_, i) => [i / SAMPLES, position(damping, (i / SAMPLES) * end)]);
	points[SAMPLES][1] = 1;
	const keep = new Set([0, SAMPLES]);
	thin(points, 0, SAMPLES, keep);
	const stops = [...keep]
		.sort((a, b) => a - b)
		.map((i) => {
			const [x, y] = points[i];
			const value = Number(y.toFixed(4));
			if (i === 0 || i === SAMPLES) return String(value);
			return `${value} ${Number((x * 100).toFixed(1))}%`;
		});
	return `linear(${stops.join(", ")})`;
}

for (const spring of SPRINGS) {
	console.log(`\t${spring.name}: ${easing(spring.bounce)};`);
}
