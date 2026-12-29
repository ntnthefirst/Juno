import { describe, expect, it } from "vitest";
import { countryOfClient, whatsappUrl } from "./whatsapp";

describe("whatsappUrl", () => {
	it("keeps only the digits of an international number", () => {
		expect(whatsappUrl("+32 470 12 34 56")).toBe("https://wa.me/32470123456");
		expect(whatsappUrl("+32 (0)470/12.34.56")).toBe("https://wa.me/32470123456");
		expect(whatsappUrl("0032 470 12 34 56")).toBe("https://wa.me/32470123456");
		expect(whatsappUrl("+44 7700 900123")).toBe("https://wa.me/447700900123");
	});

	it("reads a national number by the client's country, Belgian when there is none", () => {
		expect(whatsappUrl("0470 12 34 56")).toBe("https://wa.me/32470123456");
		expect(whatsappUrl("0470 12 34 56", "België")).toBe("https://wa.me/32470123456");
		expect(whatsappUrl("06 12345678", "Nederland")).toBe("https://wa.me/31612345678");
		expect(whatsappUrl("06 12345678", "NL")).toBe("https://wa.me/31612345678");
		expect(whatsappUrl("0170 1234567", "Germany")).toBeNull();
	});

	it("leaves out landlines and what is too short or long", () => {
		expect(whatsappUrl("016 12 34 56")).toBeNull();
		expect(whatsappUrl("+31 20 123 4567")).toBeNull();
		expect(whatsappUrl("1234")).toBeNull();
		expect(whatsappUrl("+1234567890123456")).toBeNull();
		expect(whatsappUrl("")).toBeNull();
	});
});

describe("countryOfClient", () => {
	it("takes the address first and the VAT number's prefix second", () => {
		expect(countryOfClient("Netherlands", "BE0123456789")).toBe("Netherlands");
		expect(countryOfClient(null, "nl001234567B01")).toBe("NL");
		expect(countryOfClient(null, null)).toBe("");
	});
});
