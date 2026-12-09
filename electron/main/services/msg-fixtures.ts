/**
 * Outlook messages for tests: the property streams of a `.msg` written by
 * hand inside a compound file.
 */
import { writeCompound, type CfbNode } from "./cfb-fixtures";
import { LZFU_PREBUF } from "./rtf-html";

const hex = (value: number) => value.toString(16).toUpperCase().padStart(4, "0");

export const wideString = (id: number, text: string): CfbNode => ({
	name: `__substg1.0_${hex(id)}001F`,
	data: new Uint8Array(Buffer.from(`${text}\0`, "utf-16le")),
});
export const narrowString = (id: number, text: string): CfbNode => ({
	name: `__substg1.0_${hex(id)}001E`,
	data: new Uint8Array(Buffer.from(`${text}\0`, "latin1")),
});
export const binary = (id: number, data: Uint8Array): CfbNode => ({ name: `__substg1.0_${hex(id)}0102`, data });

/** A fixed property: its tag, flags and an eight byte value. */
export function fixed(id: number, type: number, value: number[]): number[] {
	return [type & 0xff, type >> 8, id & 0xff, id >> 8, 6, 0, 0, 0, ...value, ...new Array(8 - value.length).fill(0)];
}
export const longValue = (id: number, value: number) => fixed(id, 0x0003, [value & 0xff, (value >> 8) & 0xff, 0, 0]);
export const boolValue = (id: number, value: boolean) => fixed(id, 0x000b, [value ? 1 : 0]);
export function timeValue(id: number, iso: string): number[] {
	const ticks = (BigInt(Date.parse(iso)) + 11_644_473_600_000n) * 10_000n;
	const bytes = Array.from({ length: 8 }, (_, index) => Number((ticks >> BigInt(index * 8)) & 0xffn));
	return fixed(id, 0x0040, bytes);
}

export function properties(header: number, entries: number[][]): CfbNode {
	return { name: "__properties_version1.0", data: Uint8Array.from([...new Array(header).fill(0), ...entries.flat()]) };
}

export function recipient(index: number, name: string, address: string, kind: number): CfbNode {
	return {
		name: `__recip_version1.0_#${index.toString(16).padStart(8, "0")}`,
		children: [wideString(0x3001, name), wideString(0x39fe, address), properties(8, [longValue(0x0c15, kind)])],
	};
}

export function attachment(index: number, filename: string, extra: CfbNode[] = [], entries: number[][] = []): CfbNode {
	return {
		name: `__attach_version1.0_#${index.toString(16).padStart(8, "0")}`,
		children: [wideString(0x3707, filename), properties(8, entries), ...extra],
	};
}

/** An LZFu stream that writes every byte as a literal. */
export function compressRtf(rtf: string): Uint8Array {
	const raw = Buffer.from(rtf, "latin1");
	const body: number[] = [];
	for (let at = 0; at < raw.length; at += 8) {
		const chunk = raw.subarray(at, at + 8);
		body.push(0, ...chunk);
	}
	// An end marker: a reference to where the next byte would go.
	const write = (LZFU_PREBUF.length + raw.length) & 4095;
	body.push(1, (write >> 4) & 0xff, (write & 0xf) << 4);
	const head = new Uint8Array(16);
	const view = new DataView(head.buffer);
	view.setUint32(0, body.length + 12, true);
	view.setUint32(4, raw.length, true);
	view.setUint32(8, 0x75465a4c, true);
	return Uint8Array.from([...head, ...body]);
}

export function msgFile(children: CfbNode[]): Uint8Array {
	return writeCompound(children);
}
