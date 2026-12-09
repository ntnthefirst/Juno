/**
 * A compound file writer for tests: enough of the format to make the inputs
 * `cfb-read.ts`, `xls-read.ts` and `msg-read.ts` are tested with. A storage's
 * children are chained through their right sibling instead of balanced as a
 * red-black tree, which every reader accepts.
 */
export type CfbNode = { name: string; data: Uint8Array } | { name: string; children: CfbNode[] };

const FREE = 0xffffffff;
const END = 0xfffffffe;
const FAT_SECTOR = 0xfffffffd;
const SECTOR = 512;
const MINI = 64;

interface Dir {
	name: string;
	type: number;
	left: number;
	right: number;
	child: number;
	start: number;
	size: number;
}

function pad(bytes: Uint8Array, unit: number): Uint8Array {
	const length = Math.max(unit, Math.ceil(bytes.length / unit) * unit);
	const out = new Uint8Array(length);
	out.set(bytes);
	return out;
}

export function writeCompound(tree: CfbNode[], options: { loop?: boolean } = {}): Uint8Array {
	const dirs: Dir[] = [{ name: "Root Entry", type: 5, left: FREE, right: FREE, child: FREE, start: END, size: 0 }];
	const mini: Uint8Array[] = [];
	const regular: { dir: Dir; data: Uint8Array }[] = [];
	const miniFat: number[] = [];
	let miniUsed = 0;

	function add(nodes: CfbNode[]): number {
		const ids: number[] = [];
		for (const node of nodes) {
			const dir: Dir = { name: node.name, type: "children" in node ? 1 : 2, left: FREE, right: FREE, child: FREE, start: END, size: 0 };
			const id = dirs.length;
			dirs.push(dir);
			ids.push(id);
			if ("children" in node) {
				dir.child = node.children.length > 0 ? add(node.children) : FREE;
			} else {
				dir.size = node.data.length;
				if (node.data.length === 0) continue;
				if (node.data.length < 4096) {
					const blocks = Math.ceil(node.data.length / MINI);
					dir.start = miniUsed;
					for (let index = 0; index < blocks; index += 1) miniFat.push(index === blocks - 1 ? END : miniUsed + index + 1);
					miniUsed += blocks;
					mini.push(pad(node.data, MINI));
				} else {
					regular.push({ dir, data: node.data });
				}
			}
		}
		ids.forEach((id, index) => {
			if (index < ids.length - 1) dirs[id]!.right = ids[index + 1]!;
		});
		return ids[0] ?? FREE;
	}
	dirs[0]!.child = add(tree);

	const miniStream = mini.length > 0 ? pad(Buffer.concat(mini), SECTOR) : new Uint8Array(0);
	const miniFatBytes = new Uint8Array(Math.max(1, Math.ceil(miniFat.length / 128)) * SECTOR).fill(0xff);
	new DataView(miniFatBytes.buffer).setUint32(0, miniFat[0] ?? FREE, true);
	miniFat.forEach((value, index) => new DataView(miniFatBytes.buffer).setUint32(index * 4, value, true));

	const directoryBytes = new Uint8Array(Math.ceil(dirs.length / 4) * SECTOR);
	const regularSectors = regular.map((item) => pad(item.data, SECTOR));

	// Sector ids: the mini stream, the mini FAT, the directory, then each stream.
	let next = 0;
	const miniStreamStart = miniStream.length > 0 ? next : END;
	next += miniStream.length / SECTOR;
	const miniFatStart = mini.length > 0 ? next : END;
	next += mini.length > 0 ? miniFatBytes.length / SECTOR : 0;
	const directoryStart = next;
	next += directoryBytes.length / SECTOR;
	const starts = regularSectors.map((sectors) => {
		const start = next;
		next += sectors.length / SECTOR;
		return start;
	});
	regular.forEach((item, index) => {
		item.dir.start = starts[index]!;
	});
	dirs[0]!.start = miniStreamStart;
	dirs[0]!.size = miniStream.length;

	let fatCount = 1;
	while (fatCount * 128 < next + fatCount) fatCount += 1;
	const total = next + fatCount;
	const fat = new Uint32Array(fatCount * 128).fill(FREE);
	function chain(first: number, count: number) {
		for (let index = 0; index < count; index += 1) fat[first + index] = index === count - 1 ? END : first + index + 1;
	}
	if (miniStream.length > 0) chain(miniStreamStart, miniStream.length / SECTOR);
	if (mini.length > 0) chain(miniFatStart, miniFatBytes.length / SECTOR);
	chain(directoryStart, directoryBytes.length / SECTOR);
	regularSectors.forEach((sectors, index) => chain(starts[index]!, sectors.length / SECTOR));
	for (let index = 0; index < fatCount; index += 1) fat[next + index] = FAT_SECTOR;
	if (options.loop && starts.length > 0) fat[starts[0]! + regularSectors[0]!.length / SECTOR - 1] = starts[0]!;

	const directoryView = new DataView(directoryBytes.buffer);
	dirs.forEach((dir, index) => {
		const at = index * 128;
		const name = dir.name.slice(0, 31);
		for (let position = 0; position < name.length; position += 1) directoryView.setUint16(at + position * 2, name.charCodeAt(position), true);
		directoryView.setUint16(at + 64, (name.length + 1) * 2, true);
		directoryBytes[at + 66] = dir.type;
		directoryBytes[at + 67] = 1;
		directoryView.setUint32(at + 68, dir.left, true);
		directoryView.setUint32(at + 72, dir.right, true);
		directoryView.setUint32(at + 76, dir.child, true);
		directoryView.setUint32(at + 116, dir.start, true);
		directoryView.setUint32(at + 120, dir.size, true);
	});

	const out = new Uint8Array(SECTOR + total * SECTOR);
	const view = new DataView(out.buffer);
	out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
	view.setUint16(24, 0x3e, true);
	view.setUint16(26, 3, true);
	view.setUint16(28, 0xfffe, true);
	view.setUint16(30, 9, true);
	view.setUint16(32, 6, true);
	view.setUint32(44, fatCount, true);
	view.setUint32(48, directoryStart, true);
	view.setUint32(56, 4096, true);
	view.setUint32(60, miniFatStart, true);
	view.setUint32(64, mini.length > 0 ? miniFatBytes.length / SECTOR : 0, true);
	view.setUint32(68, END, true);
	for (let index = 0; index < 109; index += 1) view.setUint32(76 + index * 4, index < fatCount ? next + index : FREE, true);

	function put(sector: number, data: Uint8Array) {
		out.set(data, SECTOR + sector * SECTOR);
	}
	put(0, miniStream);
	if (mini.length > 0) put(miniFatStart, miniFatBytes);
	put(directoryStart, directoryBytes);
	regularSectors.forEach((sectors, index) => put(starts[index]!, sectors));
	for (let index = 0; index < fatCount; index += 1) {
		put(next + index, new Uint8Array(fat.buffer, index * SECTOR, SECTOR));
	}
	return out;
}
