import type { ModelPreview } from "@shared/model-preview";
import {
	boundsCentre,
	boundsDiagonal,
	COLOR_IN_SHADE,
	LIGHT,
	LIGHT_RANGE,
	viewBasis,
	type ModelAngle,
} from "@shared/model-view";
import { glAttribute, glProgram } from "./gl-program";
import { edgeIndices, modelBatches } from "./model-geometry";
import { modelFit } from "./pan-view";
import { luminance, tokenColour, type Rgb } from "./theme-colour";
import type { GlPainter } from "./use-gl-canvas";
import type { Place } from "./use-pan-zoom";

export type ModelLook = "solid" | "edges";

/** What the painter reads each time it draws. */
export type ModelView = { place: Place; angle: ModelAngle; look: ModelLook };

const POSITION = 0;
const NORMAL = 1;
const COLOR = 2;

/** Lines cover each other in a model of many triangles, so past this many each is drawn thinner in colour. */
const FULL_LINES = 20_000;
const FAINTEST_LINE = 0.08;
/**
 * And past this many they would fill the model with one flat colour. Then its
 * surface is drawn under them, dimly and in the colour of the lines, so the
 * shape is still seen, and each line is there when it is zoomed in.
 */
const DENSE = 100_000;

const float = (value: number) => value.toFixed(6);

const VERTEX = `
layout(location = ${POSITION}) in vec3 aPosition;
layout(location = ${NORMAL}) in vec3 aNormal;
layout(location = ${COLOR}) in vec4 aColor;
uniform vec3 uCentre;
uniform mat3 uBasis;
uniform float uDiagonal;
uniform vec2 uScale;
uniform vec2 uPan;
out vec3 vPlace;
out vec3 vNormal;
out vec4 vColor;
void main() {
	// The middle is taken off here, in the same 32 bits the file was read in, so nothing is lost and nothing is copied.
	vPlace = uBasis * (aPosition - uCentre) / uDiagonal;
	vNormal = uBasis * aNormal;
	vColor = aColor;
	gl_Position = vec4(vPlace.xy * uScale + uPan, -vPlace.z * 1.9, 1.0);
}`;

const SOLID = `
in vec3 vPlace;
in vec3 vNormal;
in vec4 vColor;
uniform vec3 uLit;
uniform vec3 uShade;
uniform vec4 uColor;
uniform bool uPlain;
out vec4 color;
void main() {
	// The flat normal of the triangle, turned to the viewer: both sides of a face are lit.
	vec3 face = normalize(cross(dFdx(vPlace), dFdy(vPlace)));
	if (face.z < 0.0) face = -face;
	vec3 normal = face;
	if (dot(vNormal, vNormal) > 0.25) {
		normal = normalize(vNormal);
		if (dot(normal, face) < 0.0) normal = -normal;
	}
	float facing = 0.5 + 0.5 * dot(normal, vec3(${LIGHT.map(float).join(", ")}));
	float light = clamp((facing - ${float(LIGHT_RANGE[0])}) / ${float(LIGHT_RANGE[1] - LIGHT_RANGE[0])}, 0.0, 1.0);
	bool own = !uPlain && (vColor.a > 0.5 || uColor.a > 0.5);
	vec3 mine = (vColor.a > 0.5 ? vColor.rgb : vec3(1.0)) * (uColor.a > 0.5 ? uColor.rgb : vec3(1.0));
	color = vec4(own ? mine * mix(${float(COLOR_IN_SHADE)}, 1.0, light) : mix(uShade, uLit, light), 1.0);
}`;

const EDGES = `
uniform vec4 uLine;
out vec4 color;
void main() {
	color = vec4(uLine.rgb * uLine.a, uLine.a);
}`;

const mix = (from: Rgb, to: Rgb, part: number): Rgb => [0, 1, 2].map((c) => from[c]! + (to[c]! - from[c]!) * part) as Rgb;

type Uniforms = Record<"uCentre" | "uBasis" | "uDiagonal" | "uScale" | "uPan", WebGLUniformLocation | null>;

/**
 * Draws a 3D model with WebGL 2 and two small shaders. No perspective, as a
 * workshop drawing has none, so a measure is as long at the back as in front.
 */
export function createModelPainter(
	gl: WebGL2RenderingContext,
	host: HTMLElement,
	model: ModelPreview,
	view: () => ModelView,
): GlPainter {
	const centre = boundsCentre(model.bounds);
	const diagonal = boundsDiagonal(model.bounds);
	const batches = modelBatches(model).map((batch) => {
		const solid = gl.createVertexArray();
		gl.bindVertexArray(solid);
		gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
		const positions = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer;
		gl.bufferData(gl.ARRAY_BUFFER, batch.positions, gl.STATIC_DRAW);
		gl.enableVertexAttribArray(POSITION);
		gl.vertexAttribPointer(POSITION, 3, gl.FLOAT, false, 0, 0);
		if (batch.normals) glAttribute(gl, NORMAL, batch.normals, 3);
		if (batch.colors) glAttribute(gl, COLOR, batch.colors, 4);
		if (batch.indices) {
			gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
			gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, batch.indices, gl.STATIC_DRAW);
		}
		gl.bindVertexArray(null);
		const count = batch.indices ? batch.indices.length : batch.positions.length / 3;
		return { batch, solid, positions, count: count - (count % 3), edges: null as WebGLVertexArrayObject | null };
	});

	/** The lines are made the first time they are looked at. */
	function edgesOf(entry: (typeof batches)[number]): WebGLVertexArrayObject {
		if (entry.edges) return entry.edges;
		const edges = gl.createVertexArray();
		gl.bindVertexArray(edges);
		gl.bindBuffer(gl.ARRAY_BUFFER, entry.positions);
		gl.enableVertexAttribArray(POSITION);
		gl.vertexAttribPointer(POSITION, 3, gl.FLOAT, false, 0, 0);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, edgeIndices(entry.batch), gl.STATIC_DRAW);
		gl.bindVertexArray(null);
		entry.edges = edges;
		return edges;
	}

	const solidProgram = glProgram(gl, VERTEX, SOLID);
	const edgeProgram = glProgram(gl, VERTEX, EDGES);
	const placesIn = (program: WebGLProgram): Uniforms => ({
		uCentre: gl.getUniformLocation(program, "uCentre"),
		uBasis: gl.getUniformLocation(program, "uBasis"),
		uDiagonal: gl.getUniformLocation(program, "uDiagonal"),
		uScale: gl.getUniformLocation(program, "uScale"),
		uPan: gl.getUniformLocation(program, "uPan"),
	});
	const solidPlaces = placesIn(solidProgram);
	const edgePlaces = placesIn(edgeProgram);
	const uLit = gl.getUniformLocation(solidProgram, "uLit");
	const uShade = gl.getUniformLocation(solidProgram, "uShade");
	const uColor = gl.getUniformLocation(solidProgram, "uColor");
	const uPlain = gl.getUniformLocation(solidProgram, "uPlain");
	const uLine = gl.getUniformLocation(edgeProgram, "uLine");
	const lineStrength = Math.max(FAINTEST_LINE, Math.min(1, Math.sqrt(FULL_LINES / model.triangles)));

	let colours: { lit: Rgb; shade: Rgb; line: Rgb; lineLit: Rgb; lineShade: Rgb };
	function recolour() {
		// Which of the two greys is the lighter one turns round with the theme.
		const greys = [tokenColour(host, "--ink-faint"), tokenColour(host, "--line-strong")].sort((a, b) => luminance(b) - luminance(a));
		const line = tokenColour(host, "--accent");
		const ground = tokenColour(host, "--sunken");
		colours = { lit: greys[0]!, shade: greys[1]!, line, lineLit: mix(ground, line, 0.5), lineShade: mix(ground, line, 0.1) };
	}
	recolour();

	return {
		recolour,
		draw({ width, height, ratio }) {
			const { place, angle, look } = view();
			gl.viewport(0, 0, width, height);
			gl.clearColor(0, 0, 0, 0);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			// Pixels across the diagonal, which the shader has brought down to 1.
			const across = modelFit(1, { width, height }) * place.scale;
			const basis = viewBasis(angle, model.upAxis);
			function start(program: WebGLProgram, uniforms: Uniforms) {
				gl.useProgram(program);
				gl.uniform3f(uniforms.uCentre, ...centre);
				gl.uniformMatrix3fv(uniforms.uBasis, true, basis);
				gl.uniform1f(uniforms.uDiagonal, diagonal);
				gl.uniform2f(uniforms.uScale, (2 * across) / width, (2 * across) / height);
				gl.uniform2f(uniforms.uPan, (2 * place.pan.x * ratio) / width, (-2 * place.pan.y * ratio) / height);
			}
			const dense = model.triangles > DENSE;
			if (look === "solid" || dense) {
				const plain = look === "edges";
				start(solidProgram, solidPlaces);
				gl.enable(gl.DEPTH_TEST);
				gl.depthFunc(gl.LEQUAL);
				gl.disable(gl.BLEND);
				// Set back a little, so the lines on it are not half hidden by it.
				if (plain) gl.enable(gl.POLYGON_OFFSET_FILL);
				else gl.disable(gl.POLYGON_OFFSET_FILL);
				gl.polygonOffset(1, 1);
				gl.uniform1i(uPlain, plain ? 1 : 0);
				gl.uniform3f(uLit, ...(plain ? colours.lineLit : colours.lit));
				gl.uniform3f(uShade, ...(plain ? colours.lineShade : colours.shade));
				// What a vertex has when its file gives none: no normal and no colour.
				gl.vertexAttrib3f(NORMAL, 0, 0, 0);
				gl.vertexAttrib4f(COLOR, 0, 0, 0, 0);
				for (const entry of batches) {
					const { color } = entry.batch;
					gl.uniform4f(uColor, color?.[0] ?? 0, color?.[1] ?? 0, color?.[2] ?? 0, color ? 1 : 0);
					gl.bindVertexArray(entry.solid);
					if (entry.batch.indices) gl.drawElements(gl.TRIANGLES, entry.count, gl.UNSIGNED_INT, 0);
					else gl.drawArrays(gl.TRIANGLES, 0, entry.count);
				}
			}
			if (look === "edges") {
				start(edgeProgram, edgePlaces);
				if (!dense) gl.disable(gl.DEPTH_TEST);
				gl.enable(gl.BLEND);
				gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
				// Zoomed in the lines come apart, and each is drawn stronger.
				gl.uniform4f(uLine, ...colours.line, Math.min(1, lineStrength * place.scale));
				for (const entry of batches) {
					gl.bindVertexArray(edgesOf(entry));
					gl.drawElements(gl.LINES, entry.count * 2, gl.UNSIGNED_INT, 0);
				}
			}
			gl.bindVertexArray(null);
		},
	};
}
