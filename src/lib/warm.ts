/**
 * What a screen last read from the main process, kept for the next time it
 * mounts, so it starts with its rows on the first frame and reads again behind
 * them. It is never the truth: whatever takes a value from here still asks the
 * service, and what comes back replaces it.
 *
 * Two things keep it small. It holds at most `LIMIT` values and forgets the
 * one read longest ago, and `dropWarm` empties it when Juno locks, because a
 * locked window may hold no record (security.md section 8). It stays shut
 * until `openWarm`, so a read that was on its way when the lock fell cannot
 * put a record back.
 */
const LIMIT = 48;

const kept = new Map<string, unknown>();
let shut = false;

export type WarmSlot<T> = {
	/** The value kept under this name, if there is one. */
	read: () => T | undefined;
	/** Keeps a value, in place of the one before it. */
	keep: (value: T) => void;
};

/** One named value: a list every mount of a screen starts from. */
export function warmSlot<T>(name: string): WarmSlot<T> {
	return {
		read: () => {
			if (!kept.has(name)) return undefined;
			// Read again, so it is the last to be forgotten.
			const value = kept.get(name) as T;
			kept.delete(name);
			kept.set(name, value);
			return value;
		},
		keep: (value) => {
			if (shut) return;
			kept.delete(name);
			kept.set(name, value);
			while (kept.size > LIMIT) {
				const oldest = kept.keys().next();
				if (oldest.done) break;
				kept.delete(oldest.value);
			}
		},
	};
}

/** A value per record: the documents of each client that has been opened. */
export function warmFamily<T>(prefix: string): (key: string) => WarmSlot<T> {
	return (key) => warmSlot<T>(`${prefix}:${key}`);
}

/** Forgets everything and keeps nothing more. Called when Juno locks. */
export function dropWarm(): void {
	kept.clear();
	shut = true;
}

/** Keeps values again. Called when Juno is unlocked. */
export function openWarm(): void {
	shut = false;
}
