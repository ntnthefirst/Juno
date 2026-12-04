const DAY = 24 * 60 * 60 * 1000;

function startOfDay(date: Date): number {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function clock(at: Date): string {
	return at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}

/** "Edited today at 09:12", "Edited yesterday at 16:40", "Edited 3 Mar at 09:12". */
export function editedLabel(iso: string, now: Date = new Date()): string {
	const at = new Date(iso);
	const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
	if (days <= 0) return `Edited today at ${clock(at)}`;
	if (days === 1) return `Edited yesterday at ${clock(at)}`;
	const sameYear = at.getFullYear() === now.getFullYear();
	const date = at.toLocaleDateString("en-GB", sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
	return `Edited ${date} at ${clock(at)}`;
}
