/**
 * Draws the file type icons in src/assets/file-types/, one SVG per type.
 *
 * Every icon is the same page, with a folded corner, in the outline the rest
 * of the interface is drawn in: a 1.5 stroke with round ends on a soft tint of
 * the same colour. What tells one type from another is the colour people
 * already know it by and one small mark for its family: lines for a document,
 * a grid for a sheet, a screen for slides. The colours are mid tones, so the
 * same file reads on the light surfaces and the dark ones.
 *
 * The files are what ships, and this is how they were made. Change a colour
 * or a mark here and run it again rather than editing forty files by hand.
 *
 * Run: node scripts/make-file-icons.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "assets", "file-types");

const PAGE =
	"M5.25 1.75h6.9a2 2 0 0 1 1.41.59l3.1 3.1a2 2 0 0 1 .59 1.41v12.9a2.5 2.5 0 0 1-2.5 2.5h-9.5a2.5 2.5 0 0 1-2.5-2.5V4.25a2.5 2.5 0 0 1 2.5-2.5z";
const FOLD = "M12.25 2.1v3.15a1.5 1.5 0 0 0 1.5 1.5h3.15";

/** A mark is drawn in the stroke unless it says `fill`, which is for the few that are solid. */
const MARKS = {
	none: "",
	lines: '<path d="M6.5 11.25h7M6.5 14.5h7M6.5 17.75h4.25"/>',
	hash: '<path d="M8.6 11.25l-.7 7M12.1 11.25l-.7 7M6.4 13.6h7.35M6.25 16.1h7.35"/>',
	sheet: '<rect x="6.25" y="10.5" width="7.5" height="7.75" rx="1.25"/><path d="M6.25 14.4h7.5M10 10.5v7.75"/>',
	slides: '<rect x="6" y="10.5" width="8" height="5.25" rx="1.25"/><path d="M10 15.75v2.5M8 18.5h4"/>',
	label: '<path d="M6.5 10.75h4.25"/><rect class="solid" x="6.25" y="13.5" width="7.5" height="4.75" rx="1.25"/>',
	picture: '<circle class="solid" cx="8" cy="11.9" r="1.2"/><path d="M5.9 18.25l2.7-3 1.9 1.9 2.1-2.6 2.2 2.9"/>',
	curve: '<path d="M6.75 17.5c.75-5.25 5.75-1.25 6.5-6.25"/><circle class="solid" cx="6.75" cy="17.5" r="1.1"/><circle class="solid" cx="13.25" cy="11.25" r="1.1"/>',
	play: '<path class="solid" d="M8.1 11.55v5.9a.65.65 0 0 0 1 .55l4.55-2.95a.65.65 0 0 0 0-1.1L9.1 11a.65.65 0 0 0-1 .55z"/>',
	sound: '<path d="M6.5 13.4v2.7M8.85 11.4v6.7M11.15 12.6v4.3M13.5 10.6v8.3"/>',
	zip: '<path d="M8.75 3.6v.01M8.75 6.4v.01M8.75 9.2v.01"/><rect x="7.4" y="12" width="2.7" height="4.5" rx="1.35"/>',
	code: '<path d="M8.4 11.9l-2.3 2.6 2.3 2.6M11.6 11.9l2.3 2.6-2.3 2.6"/>',
	braces:
		'<path d="M8.6 11.1c-1 0-1.4.5-1.4 1.4v.9c0 .7-.4 1.2-1.1 1.2.7 0 1.1.5 1.1 1.2v.9c0 .9.4 1.4 1.4 1.4M11.4 11.1c1 0 1.4.5 1.4 1.4v.9c0 .7.4 1.2 1.1 1.2-.7 0-1.1.5-1.1 1.2v.9c0 .9-.4 1.4-1.4 1.4"/>',
	calendar: '<rect x="6" y="10.9" width="8" height="7.4" rx="1.25"/><path d="M6 13.6h8M8.25 9.9v1.9M11.75 9.9v1.9"/>',
	font: '<path d="M6.75 18.25l3.25-7.5 3.25 7.5M7.9 15.75h4.2"/>',
	message: '<rect x="6" y="11" width="8" height="6.75" rx="1.25"/><path d="M6.4 12.1l3.6 2.8 3.6-2.8"/>',
	contact: '<circle cx="10" cy="12.4" r="1.75"/><path d="M6.75 18.25c.3-1.75 1.55-2.6 3.25-2.6s2.95.85 3.25 2.6"/>',
	ebook: '<path d="M10 12.1c-1-.7-2.25-1-3.75-1v6.15c1.5 0 2.75.3 3.75 1 1-.7 2.25-1 3.75-1V11.1c-1.5 0-2.75.3-3.75 1zM10 12.1v6.15"/>',
	model: '<path d="M10 10.25l3.6 2.05v4.1L10 18.45 6.4 16.4v-4.1zM6.4 12.3l3.6 2.05 3.6-2.05M10 14.35v4.1"/>',
};

const RED = "#e5484d";
const BLUE = "#3b7ded";
const GREEN = "#2a9d6a";
const ORANGE = "#ec6a3c";
const AMBER = "#d9912b";
const VIOLET = "#8e63d9";
const PINK = "#d9539b";
const TEAL = "#1b9fb3";
const OCHRE = "#b38a2e";
const INDIGO = "#5c6fe0";
const SLATE = "#7b8496";

/** Type, colour, mark. The name is the file the icon is written to. */
const ICONS = [
	["blank", SLATE, "none"],
	["txt", SLATE, "lines"],
	["rtf", SLATE, "lines"],
	["md", SLATE, "hash"],
	["doc", BLUE, "lines"],
	["docx", BLUE, "lines"],
	["odt", BLUE, "lines"],
	["pages", AMBER, "lines"],
	["pdf", RED, "label"],
	["xls", GREEN, "sheet"],
	["xlsx", GREEN, "sheet"],
	["ods", GREEN, "sheet"],
	["csv", GREEN, "sheet"],
	["ppt", ORANGE, "slides"],
	["pptx", ORANGE, "slides"],
	["key", BLUE, "slides"],
	["image", VIOLET, "picture"],
	["png", VIOLET, "picture"],
	["jpg", VIOLET, "picture"],
	["jpeg", VIOLET, "picture"],
	["gif", VIOLET, "picture"],
	["bmp", VIOLET, "picture"],
	["webp", VIOLET, "picture"],
	["heic", VIOLET, "picture"],
	["svg", AMBER, "curve"],
	["mp4", PINK, "play"],
	["mov", PINK, "play"],
	["mkv", PINK, "play"],
	["avi", PINK, "play"],
	["webm", PINK, "play"],
	["mp3", TEAL, "sound"],
	["wav", TEAL, "sound"],
	["m4a", TEAL, "sound"],
	["ogg", TEAL, "sound"],
	["zip", OCHRE, "zip"],
	["rar", OCHRE, "zip"],
	["7z", OCHRE, "zip"],
	["html", ORANGE, "code"],
	["xml", INDIGO, "code"],
	["json", OCHRE, "braces"],
	["ics", RED, "calendar"],
	["ttf", INDIGO, "font"],
	["otf", INDIGO, "font"],
	["woff", INDIGO, "font"],
	["woff2", INDIGO, "font"],
	["eml", BLUE, "message"],
	["msg", BLUE, "message"],
	["vcf", TEAL, "contact"],
	["epub", AMBER, "ebook"],
	["mobi", AMBER, "ebook"],
	["azw", AMBER, "ebook"],
	["stl", ORANGE, "model"],
	["obj", ORANGE, "model"],
	["ply", ORANGE, "model"],
	["3mf", ORANGE, "model"],
	["gltf", ORANGE, "model"],
	["glb", ORANGE, "model"],
	["dxf", ORANGE, "model"],
];

function draw(colour, mark) {
	return [
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">',
		`<style>*{stroke:${colour}}.page{fill:${colour};fill-opacity:.12}.solid{fill:${colour};stroke:none}</style>`,
		`<path class="page" d="${PAGE}"/>`,
		`<path d="${FOLD}"/>`,
		MARKS[mark],
		"</svg>",
		"",
	].join("");
}

mkdirSync(out, { recursive: true });
for (const [name, colour, mark] of ICONS) writeFileSync(join(out, `${name}.svg`), draw(colour, mark));
process.stdout.write(`Wrote ${ICONS.length} file type icons to ${out}\n`);
