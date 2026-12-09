/**
 * What a file is called in a list's Type column, from its name and declared
 * type: "PDF", "Word", "Excel". Short on purpose, because the column is
 * narrow and the icon beside the name already says the family.
 */
const NAMES: Record<string, string> = {
	pdf: "PDF",
	doc: "Word",
	docx: "Word",
	odt: "Text document",
	rtf: "Rich text",
	xls: "Excel",
	xlsx: "Excel",
	ods: "Spreadsheet",
	csv: "CSV",
	ppt: "PowerPoint",
	pptx: "PowerPoint",
	odp: "Presentation",
	pages: "Pages",
	numbers: "Numbers",
	key: "Keynote",
	txt: "Text",
	md: "Markdown",
	json: "JSON",
	xml: "XML",
	html: "HTML",
	htm: "HTML",
	png: "PNG image",
	jpg: "JPEG image",
	jpeg: "JPEG image",
	gif: "GIF image",
	webp: "WebP image",
	bmp: "Bitmap",
	svg: "SVG image",
	heic: "HEIC image",
	avif: "AVIF image",
	ico: "Icon",
	zip: "ZIP archive",
	rar: "RAR archive",
	"7z": "7-Zip archive",
	mp3: "Audio",
	wav: "Audio",
	m4a: "Audio",
	mp4: "Video",
	mov: "Video",
	ics: "Calendar",
	dwg: "Drawing",
	dxf: "Drawing",
	docm: "Word",
	dot: "Word template",
	dotx: "Word template",
	xlsm: "Excel",
	xlt: "Excel template",
	xltx: "Excel template",
	tsv: "TSV",
	pptm: "PowerPoint",
	pps: "PowerPoint show",
	ppsx: "PowerPoint show",
	markdown: "Markdown",
	log: "Log",
	yaml: "YAML",
	yml: "YAML",
	toml: "TOML",
	ini: "Settings",
	css: "CSS",
	js: "JavaScript",
	ts: "TypeScript",
	py: "Python",
	php: "PHP",
	sql: "SQL",
	tif: "TIFF image",
	tiff: "TIFF image",
	heif: "HEIF image",
	psd: "Photoshop",
	ai: "Illustrator",
	eps: "EPS",
	indd: "InDesign",
	dng: "Raw photo",
	cr2: "Raw photo",
	cr3: "Raw photo",
	nef: "Raw photo",
	arw: "Raw photo",
	tar: "TAR archive",
	gz: "GZip archive",
	tgz: "GZip archive",
	bz2: "bzip2 archive",
	tbz2: "bzip2 archive",
	tbz: "bzip2 archive",
	xz: "XZ archive",
	txz: "XZ archive",
	aac: "Audio",
	ogg: "Audio",
	oga: "Audio",
	opus: "Audio",
	flac: "Audio",
	wma: "Audio",
	aiff: "Audio",
	m4v: "Video",
	webm: "Video",
	ogv: "Video",
	mkv: "Video",
	avi: "Video",
	wmv: "Video",
	vcf: "Contact card",
	eml: "Mail message",
	msg: "Outlook message",
	ttf: "Font",
	otf: "Font",
	woff: "Font",
	woff2: "Font",
	stl: "3D model",
	obj: "3D model",
	ply: "3D model",
	"3mf": "3D model",
	gltf: "3D model",
	glb: "3D model",
	fbx: "3D model",
	step: "CAD model",
	stp: "CAD model",
	iges: "CAD model",
	igs: "CAD model",
	skp: "SketchUp",
	epub: "E-book",
	mobi: "Kindle e-book",
	azw: "Kindle e-book",
	exe: "Program",
	msi: "Installer",
	dmg: "Disk image",
	iso: "Disk image",
	vsdx: "Visio",
	one: "OneNote",
	pub: "Publisher",
};

/** Lower case, no dot. Empty when the name has none, or only starts with one. */
export function extensionOfName(name: string | null): string {
	if (!name) return "";
	const dot = name.lastIndexOf(".");
	return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function fileTypeLabel(fileName: string | null, mediaType: string): string {
	const extension = extensionOfName(fileName);
	const named = NAMES[extension];
	if (named) return named;
	if (mediaType === "application/pdf") return "PDF";
	if (mediaType.startsWith("image/")) return "Image";
	if (mediaType.startsWith("text/")) return "Text";
	if (extension) return extension.toUpperCase();
	return "File";
}

/**
 * The name a document is attached to a mail under: its title, with the
 * extension of its newest file, which is what goes out (decision 75). A
 * document with no file yet is still a PDF to be made.
 */
export function attachedNameOf(document: { title: string; latestVersion: { fileName: string | null } | null }): string {
	const extension = extensionOfName(document.latestVersion?.fileName ?? null) || "pdf";
	return `${document.title}.${extension}`;
}

/** Whether a file of this name and type is a PDF, which is what Sign needs. */
export function isPdfFile(fileName: string | null, mediaType: string): boolean {
	return mediaType === "application/pdf" || extensionOfName(fileName) === "pdf";
}
