/**
 * Said when something was snoozed, woke up, or is no longer waited on, so a
 * mail screen reads again whoever did it (decision 117).
 */
const listeners = new Set<() => void>();

export function onChange(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function notifyChanged(): void {
	for (const listener of listeners) listener();
}
