/**
 * The address that opens a WhatsApp chat with a phone number, or nothing when
 * the number cannot be turned into an international one, or is plainly a
 * landline. Pure, so the window only offers what this answers for.
 *
 * A national number (one leading 0) needs a country code. The client's country
 * decides it; with none recorded it is read as Belgian.
 */

type Home = "BE" | "NL";

const CODES: Record<Home, string> = { BE: "32", NL: "31" };

/** The first digit of a mobile number after the country code. */
const MOBILE_START: Record<Home, string> = { BE: "4", NL: "6" };

const COUNTRY_NAMES: Record<string, Home> = {
	be: "BE",
	belgium: "BE",
	"belgië": "BE",
	belgie: "BE",
	belgique: "BE",
	nl: "NL",
	netherlands: "NL",
	"the netherlands": "NL",
	nederland: "NL",
	holland: "NL",
	"pays-bas": "NL",
};

/** The country a client is in, from its address or else its VAT number. Empty when neither says. */
export function countryOfClient(country: string | null | undefined, vatNumber: string | null | undefined): string {
	const named = country?.trim();
	if (named) return named;
	const prefix = /^\s*([A-Za-z]{2})/.exec(vatNumber ?? "")?.[1];
	return prefix ? prefix.toUpperCase() : "";
}

export function whatsappUrl(phone: string, country: string | null = null): string | null {
	const written = phone.trim();
	const international = written.startsWith("+") || written.startsWith("00");
	// "+32 (0)470" writes the national 0 beside the country code; it is not dialled.
	let digits = (international ? written.replace(/\(\s*0\s*\)/g, "") : written).replace(/\D/g, "");
	if (digits.startsWith("00")) digits = digits.slice(2);
	else if (!international && digits.startsWith("0")) {
		const named = country?.trim().toLowerCase() ?? "";
		// A country Juno has no code for: guessing Belgium would message a stranger.
		const home = named ? COUNTRY_NAMES[named] : "BE";
		if (!home) return null;
		digits = `${CODES[home]}${digits.slice(1)}`;
	}
	if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) return null;
	for (const home of ["BE", "NL"] as const) {
		const code = CODES[home];
		if (digits.startsWith(code) && !digits.slice(code.length).startsWith(MOBILE_START[home])) return null;
	}
	return `https://wa.me/${digits}`;
}
