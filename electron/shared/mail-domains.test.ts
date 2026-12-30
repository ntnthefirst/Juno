import { describe, expect, it } from "vitest";
import { domainOfAddress, domainOfWebsite, registrableDomain } from "./mail-domains";

describe("domains", () => {
	it("takes a subdomain back to the registered name", () => {
		expect(registrableDomain("mail.eu.acme.be")).toBe("acme.be");
		expect(registrableDomain("news.acme.co.uk")).toBe("acme.co.uk");
		expect(registrableDomain("home.sam.duckdns.org")).toBe("sam.duckdns.org");
		expect(registrableDomain("co.uk")).toBeNull();
		expect(registrableDomain("192.168.1.4")).toBeNull();
		expect(registrableDomain("localhost")).toBeNull();
	});

	it("says nothing for a private mail provider", () => {
		for (const address of ["a@gmail.com", "a@telenet.be", "a@skynet.be", "a@outlook.com", "a@me.com", "nobody"]) {
			expect(domainOfAddress(address)).toBeNull();
		}
		expect(domainOfAddress("Sam@Shop.Acme.BE")).toBe("acme.be");
	});

	it("reads a website as it was typed", () => {
		expect(domainOfWebsite("www.acme.be/contact")).toBe("acme.be");
		expect(domainOfWebsite("http://acme.be")).toBe("acme.be");
		expect(domainOfWebsite("not a site")).toBeNull();
	});
});
