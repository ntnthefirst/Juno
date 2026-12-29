/** The amounts the project form takes, between cents and what a person types. */

/** Cents in, an editable amount out. The two halves stay integers throughout. */
export function centsToInput(cents: number | null): string {
	if (cents === null) return "";
	const sign = cents < 0 ? "-" : "";
	const absolute = Math.abs(cents);
	const whole = Math.trunc(absolute / 100);
	const fraction = String(absolute % 100).padStart(2, "0");
	return `${sign}${whole},${fraction}`;
}

type ParsedAmount = { ok: true; cents: number | null } | { ok: false };

/**
 * Reads "1250", "1250,5", "1 250.50". The digit groups are parsed separately
 * because "10.49" * 100 is 1048.9999999999999, not 1049.
 */
export function parseAmount(raw: string): ParsedAmount {
	const cleaned = raw.replace(/\s/g, "");
	if (cleaned.length === 0) return { ok: true, cents: null };

	const match = /^(-?)(\d+)(?:[.,](\d{1,2}))?$/.exec(cleaned);
	if (!match) return { ok: false };

	const whole = Number.parseInt(match[2]!, 10);
	const fraction = Number.parseInt((match[3] ?? "").padEnd(2, "0"), 10);
	const cents = whole * 100 + fraction;
	return { ok: true, cents: match[1] === "-" ? -cents : cents };
}
