import { TEXT_LINE_SPACING, type DrawingPreview, type DrawingText } from "@shared/model-preview";
import { glProgram } from "./gl-program";
import { drawingSegments } from "./model-geometry";
import { drawingFit } from "./pan-view";
import { tokenColour, type Rgb } from "./theme-colour";
import type { CanvasSize, GlPainter } from "./use-gl-canvas";
import type { Place } from "./use-pan-zoom";

/** How high a capital of Inter is, as a part of its size: a CAD text is as high as its capitals. */
const CAPITAL = 0.727;
/** Letters lower than this many pixels of the page are not written. They are read by zooming in. */
const LOWEST_LETTER = 3;

/**
 * A line is a rectangle as wide as a hairline and a pixel of fading on either
 * side, so it is as thin at every zoom. A level or upright one stands on whole
 * pixels, where it is sharp.
 */
const VERTEX = `
layout(location = 0) in vec4 aLine;
uniform vec2 uCentre;
uniform vec2 uView;
uniform vec2 uPan;
uniform float uScale;
uniform float uWidth;
out float vAside;
float whole(float value) {
	return mod(uWidth, 2.0) > 0.5 ? floor(value) + 0.5 : floor(value + 0.5);
}
void main() {
	vec2 from = (aLine.xy - uCentre) * uScale + uPan + uView * 0.5;
	vec2 to = (aLine.zw - uCentre) * uScale + uPan + uView * 0.5;
	if (abs(from.x - to.x) < 0.02) from.x = to.x = whole(from.x);
	if (abs(from.y - to.y) < 0.02) from.y = to.y = whole(from.y);
	vec2 along = to - from;
	float length = length(along);
	along = length > 0.0 ? along / length : vec2(1.0, 0.0);
	vec2 aside = vec2(-along.y, along.x);
	float end = float(gl_VertexID / 2);
	vAside = (float(gl_VertexID % 2) * 2.0 - 1.0) * (uWidth * 0.5 + 1.0);
	vec2 place = mix(from, to, end) + along * (end * 2.0 - 1.0) * uWidth * 0.5 + aside * vAside;
	gl_Position = vec4(place / uView * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `
in float vAside;
uniform vec3 uInk;
uniform float uWidth;
out vec4 color;
void main() {
	float cover = clamp(uWidth * 0.5 + 0.5 - abs(vAside), 0.0, 1.0);
	color = vec4(uInk * cover, cover);
}`;

/**
 * Draws a CAD drawing: its lines with WebGL 2, half a million of them in one
 * call, and its words over them on a flat canvas, where the interface's own
 * face can be used.
 */
export function createDrawingPainter(
	gl: WebGL2RenderingContext,
	host: HTMLElement,
	drawing: DrawingPreview,
	place: () => Place,
): GlPainter {
	const { min, max } = drawing.bounds;
	const centre = { x: (min[0] + max[0]) / 2, y: (min[1] + max[1]) / 2 };
	const segments = drawingSegments(drawing);
	const texts = drawing.layers.flatMap((layer) => layer.texts);

	const lines = gl.createVertexArray();
	gl.bindVertexArray(lines);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, segments, gl.STATIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
	gl.vertexAttribDivisor(0, 1);

	const program = glProgram(gl, VERTEX, FRAGMENT);
	const uniform = (name: string) => gl.getUniformLocation(program, name);
	const uniforms = {
		centre: uniform("uCentre"),
		view: uniform("uView"),
		pan: uniform("uPan"),
		scale: uniform("uScale"),
		width: uniform("uWidth"),
		ink: uniform("uInk"),
	};

	const words = texts.length > 0 ? document.createElement("canvas") : null;
	if (words) {
		words.setAttribute("aria-hidden", "true");
		words.className = "pointer-events-none absolute inset-0 h-full w-full";
		host.append(words);
	}
	const family = getComputedStyle(host).fontFamily;
	let ink: Rgb = [0, 0, 0];
	function recolour() {
		ink = tokenColour(host, "--ink");
	}
	recolour();

	function write(size: CanvasSize, scale: number, pan: { x: number; y: number }) {
		const context = words?.getContext("2d");
		if (!words || !context) return;
		// Setting a size empties the canvas, so it is cleared only when that did not happen.
		if (words.width !== size.width || words.height !== size.height) {
			words.width = size.width;
			words.height = size.height;
		} else {
			context.setTransform(1, 0, 0, 1, 0, 0);
			context.clearRect(0, 0, size.width, size.height);
		}
		context.fillStyle = `rgb(${ink.map((part) => Math.round(part * 255)).join(" ")})`;
		context.textBaseline = "alphabetic";
		for (const text of texts) writeOne(context, size, text, scale, pan);
	}

	function writeOne(context: CanvasRenderingContext2D, size: CanvasSize, text: DrawingText, scale: number, pan: { x: number; y: number }) {
		const height = text.height * scale;
		if (height < LOWEST_LETTER * size.ratio) return;
		const x = (text.x - centre.x) * scale + pan.x + size.width / 2;
		const y = size.height / 2 + pan.y - (text.y - centre.y) * scale;
		// Further out of the view than it can be long: no letter is much wider than one and a half times its height.
		const reach = height * (text.text.length + 1) * 1.7;
		if (x < -reach || y < -reach || x > size.width + reach || y > size.height + reach) return;
		context.setTransform(1, 0, 0, 1, x, y);
		context.rotate((-text.rotation * Math.PI) / 180);
		context.font = `${height / CAPITAL}px ${family}`;
		context.textAlign = text.align ?? "left";
		text.text.split("\n").forEach((line, index) => context.fillText(line, 0, index * height * TEXT_LINE_SPACING));
	}

	return {
		recolour,
		draw(size) {
			const { width, height, ratio } = size;
			const { scale: zoom, pan: moved } = place();
			const scale = drawingFit(max[0] - min[0], max[1] - min[1], { width, height }) * zoom;
			const pan = { x: moved.x * ratio, y: moved.y * ratio };
			gl.viewport(0, 0, width, height);
			gl.clearColor(0, 0, 0, 0);
			gl.clear(gl.COLOR_BUFFER_BIT);
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
			gl.useProgram(program);
			gl.uniform2f(uniforms.centre, centre.x, centre.y);
			gl.uniform2f(uniforms.view, width, height);
			gl.uniform2f(uniforms.pan, pan.x, -pan.y);
			gl.uniform1f(uniforms.scale, scale);
			gl.uniform1f(uniforms.width, Math.max(1, Math.round(ratio)));
			gl.uniform3f(uniforms.ink, ...ink);
			gl.bindVertexArray(lines);
			gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, segments.length / 4);
			write(size, scale, pan);
		},
		free: () => words?.remove(),
	};
}
