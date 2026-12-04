/**
 * What was just read, with every part that did not change taken from what was
 * there before. A screen reads its data again each time it is shown, and the
 * answer is nearly always the one it has: handing React the object it already
 * holds means nothing is drawn again, and a list where one row changed draws
 * that row.
 *
 * Rows that carry an `id` are matched by it, so a new row at the top of a
 * list does not make every row under it look new. Anything that is not a
 * plain object or an array (a date, bytes) is taken as read.
 */
export function keepSame<T>(before: T, after: T): T {
	return share(before, after) as T;
}

function share(before: unknown, after: unknown): unknown {
	if (Object.is(before, after)) return before;
	if (Array.isArray(before) && Array.isArray(after)) return shareList(before, after);
	if (isPlain(before) && isPlain(after)) return shareObject(before, after);
	return after;
}

function shareList(before: unknown[], after: unknown[]): unknown[] {
	const known = byId(before);
	let same = before.length === after.length;
	const next = after.map((item, index) => {
		const id = idOf(item);
		const was = known && id !== null && known.has(id) ? known.get(id) : before[index];
		const shared = index < before.length || known ? share(was, item) : item;
		if (shared !== before[index]) same = false;
		return shared;
	});
	return same ? before : next;
}

function shareObject(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
	const keys = Object.keys(after);
	let same = keys.length === Object.keys(before).length;
	const next: Record<string, unknown> = {};
	for (const key of keys) {
		const had = Object.hasOwn(before, key);
		const shared = had ? share(before[key], after[key]) : after[key];
		if (!had || shared !== before[key]) same = false;
		next[key] = shared;
	}
	return same ? before : next;
}

function isPlain(value: unknown): value is Record<string, unknown> {
	if (typeof value !== "object" || value === null) return false;
	const proto: unknown = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function idOf(value: unknown): string | null {
	return isPlain(value) && typeof value.id === "string" ? value.id : null;
}

/** The rows of a list by their id, when every one of them has one. */
function byId(list: unknown[]): Map<string, unknown> | null {
	const map = new Map<string, unknown>();
	for (const item of list) {
		const id = idOf(item);
		if (id === null) return null;
		map.set(id, item);
	}
	return map.size > 0 ? map : null;
}
