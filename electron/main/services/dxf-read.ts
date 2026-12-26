/**
 * An ASCII DXF drawing as polylines and texts grouped by layer, for a preview.
 * Read: lines, polylines with their arcs (bulges), circles, arcs, ellipses,
 * splines, block inserts (placed, scaled, turned, repeated and nested), text,
 * and dimensions through the block that draws them. Model space only, seen
 * from above: Z is dropped. Hatches, solids, leaders and the rest are counted
 * in `skipped`, so the view can say something is left out. Colours, line types
 * and whether a layer is switched off are not read.
 *
 * The file is a stranger's, so blocks stop at a nesting depth and never enter
 * themselves, and the lines, texts and placed entities all have a ceiling past
 * which the drawing is cut and marked. A binary DXF is refused.
 *
 * No Electron import.
 */
import { TEXT_LINE_SPACING } from "../../shared/model-preview";
import type { DrawingLayer, DrawingPreview, DrawingReadResult, DrawingText, DrawingUnit } from "../../shared/model-preview";

export const MAX_DXF_BYTES = 64 * 1024 * 1024;
export const MAX_SEGMENTS = 500_000;
export const MAX_DRAWING_TEXTS = 20_000;
/** Entities placed, counting each time a block places one again. */
export const MAX_PLACED_ENTITIES = 200_000;
export const MAX_BLOCK_DEPTH = 16;
/** Values looked at while placing, so a huge entity placed over and over ends even when none of it is drawn. */
const MAX_WORK = 20_000_000;
const MAX_LAYERS = 1024;
const MAX_TEXT_CHARACTERS = 1000;
const MAX_SPLINE_POINTS = 10_000;
const MAX_SPLINE_DEGREE = 10;
const SEGMENTS_PER_TURN = 72;

const UNITS: Record<number, DrawingUnit> = {
	1: "inch",
	2: "foot",
	3: "mile",
	4: "millimeter",
	5: "centimeter",
	6: "meter",
	7: "kilometer",
	8: "microinch",
	9: "mil",
	10: "yard",
	13: "micron",
	14: "decimeter",
};

interface Entity {
	type: string;
	codes: number[];
	values: string[];
	/** The vertices of an old-style polyline, or the attributes of an insert. */
	children: Entity[];
}

interface Block {
	baseX: number;
	baseY: number;
	entities: Entity[];
}

interface Parsed {
	unit: DrawingUnit | null;
	blocks: Map<string, Block>;
	entities: Entity[];
	/** False when the file stops before its end marker. */
	complete: boolean;
}

/** x' = a x + c y + e, y' = b x + d y + f. */
type Matrix = readonly [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(p: Matrix, q: Matrix): Matrix {
	return [
		p[0] * q[0] + p[2] * q[1],
		p[1] * q[0] + p[3] * q[1],
		p[0] * q[2] + p[2] * q[3],
		p[1] * q[2] + p[3] * q[3],
		p[0] * q[4] + p[2] * q[5] + p[4],
		p[1] * q[4] + p[3] * q[5] + p[5],
	];
}

function raw(entity: Entity, code: number): string | undefined {
	const index = entity.codes.indexOf(code);
	return index < 0 ? undefined : entity.values[index];
}

/** A number from the entity; NaN when what is written is not a finite number. */
function number(entity: Entity, code: number, fallback = 0): number {
	const value = raw(entity, code);
	if (value === undefined) return fallback;
	const parsed = value.trim() === "" ? NaN : Number(value);
	return Number.isFinite(parsed) ? parsed : NaN;
}

/** Every number written under `code`, in order. */
function all(entity: Entity, code: number): number[] {
	const out: number[] = [];
	for (let i = 0; i < entity.codes.length; i += 1) {
		if (entity.codes[i] === code) out.push(Number(entity.values[i]));
	}
	return out;
}

function parse(text: string): Parsed | null {
	let at = 0;
	const line = (): string | null => {
		if (at >= text.length) return null;
		let end = text.indexOf("\n", at);
		if (end < 0) end = text.length;
		const value = text.slice(at, text.charCodeAt(end - 1) === 13 ? end - 1 : end);
		at = end + 1;
		return value;
	};

	const file: Parsed = { unit: null, blocks: new Map(), entities: [], complete: false };
	let section: string | null = null;
	let awaitingName = false;
	let variable = "";
	let entity: Entity | null = null;
	let block: Block | null = null;
	let blockName: string | null = null;
	/** The polyline or insert that the following vertices or attributes belong to. */
	let owner: Entity | null = null;

	const close = () => {
		if (!entity) return;
		const done = entity;
		entity = null;
		if (done.type === "BLOCK") {
			blockName = raw(done, 2) ?? null;
			const x = number(done, 10);
			const y = number(done, 20);
			block = { baseX: x || 0, baseY: y || 0, entities: [] };
			if (blockName !== null) file.blocks.set(blockName, block);
			return;
		}
		if (done.type === "ENDBLK") {
			block = null;
			return;
		}
		if (done.type === "SEQEND") {
			owner = null;
			return;
		}
		if (owner && (done.type === "VERTEX" || done.type === "ATTRIB")) {
			owner.children.push(done);
			return;
		}
		owner = done.type === "POLYLINE" || (done.type === "INSERT" && number(done, 66) === 1) ? done : null;
		if (section === "BLOCKS") block?.entities.push(done);
		else if (section === "ENTITIES") file.entities.push(done);
	};

	for (;;) {
		const codeLine = line();
		if (codeLine === null) break;
		const code = codeLine.trim() === "" ? NaN : Number(codeLine);
		const value = line();
		if (!Number.isInteger(code)) {
			// Blank lines after the end are common.
			if (codeLine.trim() === "" && value === null) break;
			return null;
		}
		if (value === null) break;
		if (code === 0) {
			close();
			const type = value.trim();
			if (type === "EOF") {
				file.complete = true;
				break;
			}
			if (type === "SECTION") awaitingName = true;
			else if (type === "ENDSEC") {
				section = null;
				owner = null;
				block = null;
			} else if (section === "BLOCKS" || section === "ENTITIES") {
				entity = { type, codes: [], values: [], children: [] };
			}
		} else if (awaitingName && code === 2) {
			section = value.trim();
			awaitingName = false;
		} else if (section === "HEADER") {
			if (code === 9) variable = value.trim();
			else if (variable === "$INSUNITS" && code === 70) file.unit = UNITS[Number(value)] ?? null;
		} else if (entity) {
			entity.codes.push(code);
			entity.values.push(value);
		}
	}
	close();
	return file;
}

/* ------------------------------------------------------------- the drawing */

interface LayerBuild {
	points: number[];
	starts: number[];
	closed: number[];
	texts: DrawingText[];
}

class Canvas {
	readonly layers = new Map<string, LayerBuild>();
	segments = 0;
	texts = 0;
	placed = 0;
	work = 0;
	skipped = 0;
	truncated = false;
	min: [number, number] = [Infinity, Infinity];
	max: [number, number] = [-Infinity, -Infinity];

	get full(): boolean {
		return this.segments >= MAX_SEGMENTS || this.placed >= MAX_PLACED_ENTITIES || this.work >= MAX_WORK;
	}

	private layer(name: string): LayerBuild | null {
		let layer = this.layers.get(name);
		if (!layer) {
			if (this.layers.size >= MAX_LAYERS) {
				this.truncated = true;
				return null;
			}
			layer = { points: [], starts: [], closed: [], texts: [] };
			this.layers.set(name, layer);
		}
		return layer;
	}

	private grow(x: number, y: number): void {
		if (x < this.min[0]) this.min[0] = x;
		if (y < this.min[1]) this.min[1] = y;
		if (x > this.max[0]) this.max[0] = x;
		if (y > this.max[1]) this.max[1] = y;
	}

	/** `points` is x, y in turn, before the transform. */
	polyline(layerName: string, matrix: Matrix, points: number[], closed: boolean): void {
		const count = points.length / 2;
		if (count < 2) return;
		const segments = closed ? count : count - 1;
		if (this.segments + segments > MAX_SEGMENTS) {
			this.truncated = true;
			this.segments = MAX_SEGMENTS;
			return;
		}
		const placed = new Array<number>(points.length);
		for (let i = 0; i < points.length; i += 2) {
			const x = matrix[0] * points[i]! + matrix[2] * points[i + 1]! + matrix[4];
			const y = matrix[1] * points[i]! + matrix[3] * points[i + 1]! + matrix[5];
			// Past what 32 bits hold is as bad as not a number.
			if (!Number.isFinite(Math.fround(x)) || !Number.isFinite(Math.fround(y))) {
				this.skipped += 1;
				return;
			}
			placed[i] = x;
			placed[i + 1] = y;
		}
		const layer = this.layer(layerName);
		if (!layer) return;
		this.segments += segments;
		layer.starts.push(layer.points.length / 2);
		layer.closed.push(closed ? 1 : 0);
		for (let i = 0; i < placed.length; i += 2) {
			layer.points.push(placed[i]!, placed[i + 1]!);
			this.grow(placed[i]!, placed[i + 1]!);
		}
	}

	/** `drop` is how far the first baseline lies below the point, along the text's own upright. */
	text(
		layerName: string,
		matrix: Matrix,
		at: { x: number; y: number; height: number; degrees: number; align?: DrawingText["align"]; drop?: number },
		text: string,
	): void {
		if (text.trim() === "") return;
		if (this.texts >= MAX_DRAWING_TEXTS) {
			this.truncated = true;
			return;
		}
		const { height, align, drop = 0 } = at;
		const turn = (at.degrees * Math.PI) / 180;
		const x = at.x + Math.sin(turn) * drop;
		const y = at.y - Math.cos(turn) * drop;
		const dx = matrix[0] * Math.cos(turn) + matrix[2] * Math.sin(turn);
		const dy = matrix[1] * Math.cos(turn) + matrix[3] * Math.sin(turn);
		const placed: DrawingText = {
			x: matrix[0] * x + matrix[2] * y + matrix[4],
			y: matrix[1] * x + matrix[3] * y + matrix[5],
			height: height * Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2])),
			rotation: (Math.atan2(dy, dx) * 180) / Math.PI,
			text: text.slice(0, MAX_TEXT_CHARACTERS),
			...(align ? { align } : {}),
		};
		if (![placed.x, placed.y, placed.height, placed.rotation].every(Number.isFinite)) {
			this.skipped += 1;
			return;
		}
		const layer = this.layer(layerName);
		if (!layer) return;
		this.texts += 1;
		layer.texts.push(placed);
		this.grow(placed.x, placed.y);
	}
}

type Vector = [number, number, number];

function cross(a: Vector, b: Vector): Vector {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(v: Vector): Vector | null {
	const length = Math.hypot(...v);
	return length > 0 && Number.isFinite(length) ? [v[0] / length, v[1] / length, v[2] / length] : null;
}

function normalOf(entity: Entity): Vector {
	return unit([number(entity, 210), number(entity, 220), number(entity, 230, 1)]) ?? [0, 0, 1];
}

/** Flat entities are written in a plane of their own, tilted by their normal (the arbitrary axis rule). */
function plane(entity: Entity, elevation: number): Matrix {
	const n = normalOf(entity);
	if (n[0] === 0 && n[1] === 0 && n[2] === 1) return IDENTITY;
	const ax = unit(cross(Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64 ? [0, 1, 0] : [0, 0, 1], n))!;
	const ay = cross(n, ax);
	return [ax[0], ax[1], ay[0], ay[1], elevation * n[0], elevation * n[1]];
}

function arcPoints(cx: number, cy: number, radius: number, from: number, sweep: number): number[] {
	const steps = Math.max(2, Math.min(SEGMENTS_PER_TURN, Math.ceil((Math.abs(sweep) / (Math.PI * 2)) * SEGMENTS_PER_TURN)));
	const out: number[] = [];
	for (let i = 0; i <= steps; i += 1) {
		const angle = from + (sweep * i) / steps;
		out.push(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
	}
	return out;
}

interface Corner {
	x: number;
	y: number;
	/** The tangent of a quarter of the arc to the next corner; 0 is straight. */
	bulge: number;
}

function path(corners: Corner[], closed: boolean): number[] {
	const out: number[] = [];
	const count = corners.length;
	for (let i = 0; i < count && out.length <= MAX_SEGMENTS * 2; i += 1) {
		const a = corners[i]!;
		out.push(a.x, a.y);
		const b = corners[(i + 1) % count]!;
		if (a.bulge === 0 || (i === count - 1 && !closed)) continue;
		const sweep = 4 * Math.atan(a.bulge);
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const chord = Math.hypot(dx, dy);
		if (chord === 0) continue;
		const offset = chord / 2 / Math.tan(sweep / 2);
		const cx = (a.x + b.x) / 2 - (dy / chord) * offset;
		const cy = (a.y + b.y) / 2 + (dx / chord) * offset;
		const points = arcPoints(cx, cy, Math.hypot(a.x - cx, a.y - cy), Math.atan2(a.y - cy, a.x - cx), sweep);
		// The ends are the corners themselves.
		for (let p = 2; p < points.length - 2; p += 1) out.push(points[p]!);
	}
	return out;
}

/** The curve of a spline by de Boor's rule, weights and all, or null when its numbers do not fit together. */
function splinePoints(entity: Entity): number[] | null {
	const degree = number(entity, 71);
	const knots = all(entity, 40);
	const xs = all(entity, 10);
	const ys = all(entity, 20);
	const n = xs.length;
	const weights = all(entity, 41);
	if (!Number.isInteger(degree) || degree < 1 || degree > MAX_SPLINE_DEGREE) return null;
	if (n <= degree || n > MAX_SPLINE_POINTS || ys.length !== n || knots.length !== n + degree + 1) return null;
	for (let i = 1; i < knots.length; i += 1) if (!(knots[i]! >= knots[i - 1]!)) return null;
	const from = knots[degree]!;
	const to = knots[n]!;
	if (!(to > from)) return null;
	const samples = Math.min(MAX_SPLINE_POINTS, Math.max(16, n * 8));
	const out: number[] = [];
	const hx = new Array<number>(degree + 1);
	const hy = new Array<number>(degree + 1);
	const hw = new Array<number>(degree + 1);
	let span = degree;
	for (let s = 0; s <= samples; s += 1) {
		const t = s === samples ? to : from + ((to - from) * s) / samples;
		while (span < n - 1 && t >= knots[span + 1]!) span += 1;
		for (let j = 0; j <= degree; j += 1) {
			const index = j + span - degree;
			const w = weights.length === n ? weights[index]! : 1;
			hw[j] = w;
			hx[j] = xs[index]! * w;
			hy[j] = ys[index]! * w;
		}
		for (let r = 1; r <= degree; r += 1) {
			for (let j = degree; j >= r; j -= 1) {
				const low = knots[j + span - degree]!;
				const gap = knots[j + 1 + span - r]! - low;
				const a = gap === 0 ? 0 : (t - low) / gap;
				hx[j] = (1 - a) * hx[j - 1]! + a * hx[j]!;
				hy[j] = (1 - a) * hy[j - 1]! + a * hy[j]!;
				hw[j] = (1 - a) * hw[j - 1]! + a * hw[j]!;
			}
		}
		out.push(hx[degree]! / hw[degree]!, hy[degree]! / hw[degree]!);
	}
	return out;
}

function symbols(text: string): string {
	return text
		.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
		.replace(/%%[dD]/g, "\u00B0")
		.replace(/%%[pP]/g, "\u00B1")
		.replace(/%%[cC]/g, "\u2300")
		.replace(/%%[uUoO]/g, "");
}

/** The words of an MTEXT string without its formatting codes. */
function plainMtext(text: string): string {
	return text
		.slice(0, MAX_TEXT_CHARACTERS * 4)
		.replace(
			/\\\\|\\[{}]|\\P|\\~|\\S([^;^#/]*)[\^#/]([^;]*);|\\[ACcFfHQTWp][^;\\]*;|\\[LlOoKk]|[{}]/g,
			(match, above?: string, below?: string) => {
				if (match === "\\\\") return "\\";
				if (match === "\\{") return "{";
				if (match === "\\}") return "}";
				if (match === "\\P") return "\n";
				if (match === "\\~") return " ";
				if (above !== undefined) return `${above}/${below ?? ""}`;
				return "";
			},
		);
}

interface Placing {
	matrix: Matrix;
	/** The layer of the insert, which entities on layer 0 inside a block take. */
	layer: string | null;
	/** The blocks being placed, so none is placed inside itself. */
	inside: string[];
}

function drawEntity(entity: Entity, placing: Placing, file: Parsed, canvas: Canvas): void {
	// Paper space: the sheet a drawing is printed on, not the drawing.
	if (number(entity, 67) === 1) return;
	canvas.placed += 1;
	canvas.work += entity.codes.length + entity.children.reduce((sum, child) => sum + child.codes.length, 0);
	const written = raw(entity, 8) || "0";
	const layer = written === "0" && placing.layer !== null ? placing.layer : written;
	const { matrix } = placing;
	const flat = () => multiply(matrix, plane(entity, number(entity, entity.type === "LWPOLYLINE" ? 38 : 30) || 0));
	const good = (...values: number[]) => values.every((value) => Number.isFinite(value));
	const draw = (m: Matrix, points: number[], closed: boolean) => {
		if (points.every((value) => Number.isFinite(value))) canvas.polyline(layer, m, points, closed);
		else canvas.skipped += 1;
	};

	switch (entity.type) {
		case "LINE": {
			draw(matrix, [number(entity, 10), number(entity, 20), number(entity, 11), number(entity, 21)], false);
			return;
		}
		case "LWPOLYLINE": {
			const corners: Corner[] = [];
			for (let i = 0; i < entity.codes.length; i += 1) {
				const code = entity.codes[i];
				const value = Number(entity.values[i]);
				if (code === 10) corners.push({ x: value, y: NaN, bulge: 0 });
				else if (code === 20 && corners.length > 0) corners[corners.length - 1]!.y = value;
				else if (code === 42 && corners.length > 0) corners[corners.length - 1]!.bulge = value || 0;
			}
			const closed = (number(entity, 70) & 1) === 1;
			draw(flat(), path(corners, closed), closed);
			return;
		}
		case "POLYLINE": {
			const flags = number(entity, 70);
			// A mesh or a surface, not a line.
			if (flags & (16 | 64)) {
				canvas.skipped += 1;
				return;
			}
			const corners = entity.children
				.filter((vertex) => vertex.type === "VERTEX" && !(number(vertex, 70) & 16))
				.map((vertex) => ({ x: number(vertex, 10), y: number(vertex, 20), bulge: number(vertex, 42) || 0 }));
			const closed = (flags & 1) === 1;
			draw(flags & 8 ? matrix : flat(), path(corners, closed), closed);
			return;
		}
		case "CIRCLE":
		case "ARC": {
			const cx = number(entity, 10);
			const cy = number(entity, 20);
			const radius = number(entity, 40);
			if (!good(cx, cy, radius) || radius <= 0) {
				canvas.skipped += 1;
				return;
			}
			if (entity.type === "CIRCLE") {
				draw(flat(), arcPoints(cx, cy, radius, 0, Math.PI * 2).slice(0, -2), true);
				return;
			}
			const start = number(entity, 50);
			let sweep = (number(entity, 51) - start) % 360;
			if (sweep <= 0) sweep += 360;
			if (!good(start, sweep)) {
				canvas.skipped += 1;
				return;
			}
			draw(flat(), arcPoints(cx, cy, radius, (start * Math.PI) / 180, (sweep * Math.PI) / 180), false);
			return;
		}
		case "ELLIPSE": {
			const centre = [number(entity, 10), number(entity, 20)] as const;
			const major: Vector = [number(entity, 11), number(entity, 21), number(entity, 31)];
			const ratio = number(entity, 40, 1);
			const start = number(entity, 41);
			let sweep = (number(entity, 42, Math.PI * 2) - start) % (Math.PI * 2);
			if (sweep <= 1e-9) sweep += Math.PI * 2;
			if (!good(...centre, ...major, ratio, start, sweep)) {
				canvas.skipped += 1;
				return;
			}
			const minor = cross(normalOf(entity), major);
			const steps = Math.max(2, Math.ceil((sweep / (Math.PI * 2)) * SEGMENTS_PER_TURN));
			const full = sweep > Math.PI * 2 - 1e-6;
			const points: number[] = [];
			for (let i = 0; i <= steps - (full ? 1 : 0); i += 1) {
				const t = start + (sweep * i) / steps;
				points.push(
					centre[0] + major[0] * Math.cos(t) + minor[0] * ratio * Math.sin(t),
					centre[1] + major[1] * Math.cos(t) + minor[1] * ratio * Math.sin(t),
				);
			}
			draw(matrix, points, full);
			return;
		}
		case "SPLINE": {
			const curve = splinePoints(entity);
			canvas.work += (curve?.length ?? 0) * (number(entity, 71) || 1);
			let points = curve;
			if (!points) {
				// The points it was drawn through, joined straight.
				const ys = all(entity, 21);
				points = all(entity, 11).flatMap((x, i) => [x, ys[i] ?? NaN]);
			}
			if (points.length < 4) canvas.skipped += 1;
			// A closed curve already ends where it began; straight joins do not.
			else draw(matrix, points, !curve && (number(entity, 70) & 1) === 1);
			return;
		}
		case "TEXT":
		case "ATTRIB": {
			if (entity.type === "ATTRIB" && number(entity, 70) & 1) return;
			const across = number(entity, 72);
			const upright = number(entity, entity.type === "TEXT" ? 73 : 74);
			// A justified text is placed by its second point. One fitted between two points (3 and 5) starts at the first.
			const second = across !== 3 && across !== 5 && (across || upright) && raw(entity, 11) !== undefined;
			const height = number(entity, 40);
			canvas.text(
				layer,
				flat(),
				{
					x: number(entity, second ? 11 : 10),
					y: number(entity, second ? 21 : 20),
					height,
					degrees: number(entity, 50),
					...(across === 1 || across === 4 ? { align: "center" } : across === 2 ? { align: "right" } : {}),
					drop: !second ? 0 : upright === 3 ? height : upright === 2 || across === 4 ? height / 2 : 0,
				},
				symbols(raw(entity, 1) ?? ""),
			);
			return;
		}
		case "MTEXT": {
			let words = "";
			for (let i = 0; i < entity.codes.length && words.length < MAX_TEXT_CHARACTERS * 4; i += 1) {
				if (entity.codes[i] === 3 || entity.codes[i] === 1) words += entity.values[i];
			}
			const dx = raw(entity, 11);
			const angle = dx === undefined ? number(entity, 50) : (Math.atan2(number(entity, 21), Number(dx)) * 180) / Math.PI;
			const plain = plainMtext(symbols(words));
			const height = number(entity, 40);
			// The point is one of nine on the block of lines, counted from its top left.
			const spot = Math.min(Math.max(Math.trunc(number(entity, 71, 1) || 1), 1), 9) - 1;
			const block = height * (1 + (plain.split("\n").length - 1) * TEXT_LINE_SPACING);
			canvas.text(
				layer,
				matrix,
				{
					x: number(entity, 10),
					y: number(entity, 20),
					height,
					degrees: angle,
					...(spot % 3 === 1 ? { align: "center" } : spot % 3 === 2 ? { align: "right" } : {}),
					drop: height - (block * Math.floor(spot / 3)) / 2,
				},
				plain,
			);
			return;
		}
		case "INSERT":
		case "DIMENSION":
			drawBlock(entity, { ...placing, layer }, file, canvas);
			return;
		case "ATTDEF":
			return;
		default:
			canvas.skipped += 1;
	}
}

function drawBlock(entity: Entity, placing: Placing, file: Parsed, canvas: Canvas): void {
	const name = raw(entity, 2) ?? "";
	const block = file.blocks.get(name);
	if (!block || placing.inside.includes(name) || placing.inside.length >= MAX_BLOCK_DEPTH) {
		canvas.skipped += 1;
		return;
	}
	const inside = [...placing.inside, name];
	const insert = entity.type === "INSERT";
	// A dimension's block is drawn where it lies.
	let outer = placing.matrix;
	let turned: Matrix = IDENTITY;
	let scaled: Matrix = IDENTITY;
	let columns = 1;
	let rows = 1;
	if (insert) {
		const angle = (number(entity, 50) * Math.PI) / 180;
		const x = number(entity, 10);
		const y = number(entity, 20);
		const sx = number(entity, 41, 1);
		const sy = number(entity, 42, 1);
		if (![angle, x, y, sx, sy].every(Number.isFinite)) {
			canvas.skipped += 1;
			return;
		}
		outer = multiply(placing.matrix, plane(entity, number(entity, 30) || 0));
		turned = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), x, y];
		scaled = [sx, 0, 0, sy, -block.baseX * sx, -block.baseY * sy];
		columns = Math.max(1, Math.trunc(number(entity, 70, 1)) || 1);
		rows = Math.max(1, Math.trunc(number(entity, 71, 1)) || 1);
		for (const attribute of entity.children) drawEntity(attribute, { ...placing, inside }, file, canvas);
	}
	for (let row = 0; row < rows; row += 1) {
		for (let column = 0; column < columns; column += 1) {
			// Each copy counts, so a repeat of an empty block ends too.
			canvas.placed += 1;
			if (canvas.full) {
				canvas.truncated = true;
				return;
			}
			const offset: Matrix = [1, 0, 0, 1, column * (number(entity, 44) || 0), row * (number(entity, 45) || 0)];
			const matrix = insert ? multiply(outer, multiply(turned, multiply(offset, scaled))) : outer;
			for (const child of block.entities) {
				if (canvas.full) {
					canvas.truncated = true;
					return;
				}
				drawEntity(child, { matrix, layer: placing.layer, inside }, file, canvas);
			}
		}
	}
}

function finish(canvas: Canvas, file: Parsed): DrawingPreview {
	const layers: DrawingLayer[] = [];
	for (const [name, build] of canvas.layers) {
		layers.push({
			name,
			points: Float32Array.from(build.points),
			starts: Uint32Array.from([...build.starts, build.points.length / 2]),
			closed: Uint8Array.from(build.closed),
			texts: build.texts,
		});
	}
	return {
		layers,
		segments: canvas.segments,
		bounds: { min: canvas.min, max: canvas.max },
		unit: file.unit,
		skipped: canvas.skipped,
		truncated: canvas.truncated || !file.complete,
	};
}

export function readDxf(bytes: Uint8Array): DrawingReadResult {
	if (bytes.length === 0) return { ok: false, reason: "unreadable" };
	if (bytes.length > MAX_DXF_BYTES) return { ok: false, reason: "too-large" };
	const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (buffer.toString("latin1", 0, 18) === "AutoCAD Binary DXF") return { ok: false, reason: "binary" };
	try {
		// Newer files are UTF-8, older ones a Windows code page.
		let text = buffer.toString("utf8");
		if (text.includes("\uFFFD")) text = buffer.toString("latin1");
		const file = parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
		if (!file) return { ok: false, reason: "unreadable" };
		const canvas = new Canvas();
		for (const entity of file.entities) {
			if (canvas.full) {
				canvas.truncated = true;
				break;
			}
			drawEntity(entity, { matrix: IDENTITY, layer: null, inside: [] }, file, canvas);
		}
		if (canvas.segments === 0 && canvas.texts === 0) {
			// Cut before anything could be drawn is not an empty drawing.
			return { ok: false, reason: file.complete ? "empty" : "unreadable" };
		}
		return { ok: true, drawing: finish(canvas, file) };
	} catch {
		return { ok: false, reason: "unreadable" };
	}
}
