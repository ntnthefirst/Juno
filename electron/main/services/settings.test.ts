/**
 * The settings store, pointed at a temp folder rather than a real userData
 * path. Two things are worth a test here and the rest is field copying: the
 * carry-forward from the shape that held one name, one address and one number,
 * and the invariant that the owner's two contact lists hold exactly one
 * primary no matter which way they were changed.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { configureSettings } from "./settings";
import * as settings from "./settings";

function freshStore(contents?: unknown): string {
	const dir = mkdtempSync(join(tmpdir(), "juno-settings-"));
	if (contents !== undefined) {
		writeFileSync(join(dir, "settings.json"), JSON.stringify(contents), "utf8");
	}
	configureSettings(dir);
	return dir;
}

describe("the owner profile", () => {
	beforeEach(() => {
		freshStore();
	});

	it("starts empty, with no addresses and no numbers", async () => {
		const owner = await settings.getOwner();
		expect(owner.firstName).toBe("");
		expect(owner.establishmentNumber).toBe("");
		expect(owner.emails).toEqual([]);
		expect(owner.phones).toEqual([]);
	});

	it("keeps the scalar fields a patch carries and leaves the rest alone", async () => {
		await settings.setOwner({ firstName: "Nathan", lastName: "Peeters" });
		const owner = await settings.setOwner({ vatNumber: "BE0123456789" });
		expect(owner.firstName).toBe("Nathan");
		expect(owner.vatNumber).toBe("BE0123456789");
	});

	it("makes the first address primary without being asked", async () => {
		const owner = await settings.addOwnerEmail({ email: "hallo@juno.test" });
		expect(owner.emails).toHaveLength(1);
		expect(owner.emails[0].isPrimary).toBe(true);
	});

	it("moves the primary rather than having two", async () => {
		await settings.addOwnerEmail({ email: "first@juno.test" });
		const two = await settings.addOwnerEmail({ email: "second@juno.test", isPrimary: true });
		expect(two.emails.filter((entry) => entry.isPrimary)).toHaveLength(1);
		expect(two.emails.find((entry) => entry.isPrimary)?.email).toBe("second@juno.test");
	});

	it("records an address nobody reads, because that is the point of a list", async () => {
		const owner = await settings.addOwnerEmail({
			email: "old@vorigedomein.be",
			label: "old domain, forwards nowhere",
		});
		expect(owner.emails[0].label).toBe("old domain, forwards nowhere");
	});

	it("does not add the same address twice, and does not move the primary to it", async () => {
		await settings.addOwnerEmail({ email: "hallo@juno.test" });
		await settings.addOwnerEmail({ email: "tweede@juno.test", isPrimary: true });
		const owner = await settings.addOwnerEmail({ email: "HALLO@juno.test", label: "Mail account" });
		expect(owner.emails).toHaveLength(2);
		expect(owner.emails.find((entry) => entry.email === "hallo@juno.test")?.label).toBe("Mail account");
		expect(owner.emails.find((entry) => entry.isPrimary)?.email).toBe("tweede@juno.test");
	});

	it("promotes another address when the primary is removed", async () => {
		const first = await settings.addOwnerEmail({ email: "first@juno.test" });
		await settings.addOwnerEmail({ email: "second@juno.test" });
		const owner = await settings.removeOwnerEmail(first.emails[0].id);
		expect(owner.emails).toHaveLength(1);
		expect(owner.emails[0].isPrimary).toBe(true);
	});

	it("refuses an empty address, and says which field", async () => {
		await expect(settings.addOwnerEmail({ email: "   " })).rejects.toThrow(/cannot be empty/);
	});

	it("says so when an id is not on the list", async () => {
		await expect(settings.removeOwnerPhone("nope")).rejects.toThrow(/No phone number with id/);
	});

	it("keeps phone numbers under the same rules", async () => {
		await settings.addOwnerPhone({ phone: "+32 470 00 00 00", label: "gsm" });
		const owner = await settings.addOwnerPhone({ phone: "09 233 00 00", isPrimary: true });
		expect(owner.phones).toHaveLength(2);
		expect(owner.phones.find((entry) => entry.isPrimary)?.phone).toBe("09 233 00 00");
	});

	it("does not let a scalar patch clear the two lists", async () => {
		await settings.addOwnerEmail({ email: "hallo@juno.test" });
		const owner = await settings.setOwner({ businessName: "Juno" });
		expect(owner.emails).toHaveLength(1);
	});
});

describe("a settings file from the older shape", () => {
	it("splits the single contact name, and keeps the one address and number", async () => {
		freshStore({
			owner: {
				businessName: "Juno",
				contactName: "Nathan Van Peeters",
				email: "hallo@juno.test",
				phone: "+32 470 00 00 00",
			},
		});

		const owner = await settings.getOwner();
		expect(owner.firstName).toBe("Nathan");
		expect(owner.lastName).toBe("Van Peeters");
		expect(owner.emails).toHaveLength(1);
		expect(owner.emails[0]).toMatchObject({ email: "hallo@juno.test", isPrimary: true });
		expect(owner.phones[0]).toMatchObject({ phone: "+32 470 00 00 00", isPrimary: true });
	});

	it("settles a file that somehow holds two primaries", async () => {
		freshStore({
			owner: {
				emails: [
					{ id: "a", email: "a@juno.test", isPrimary: true },
					{ id: "b", email: "b@juno.test", isPrimary: true },
				],
			},
		});

		const owner = await settings.getOwner();
		expect(owner.emails.filter((entry) => entry.isPrimary)).toHaveLength(1);
		expect(owner.emails[0].isPrimary).toBe(true);
	});

	it("drops an entry with no address at all", async () => {
		freshStore({ owner: { emails: [{ id: "a", email: "  " }, { id: "b", email: "b@juno.test" }] } });
		const owner = await settings.getOwner();
		expect(owner.emails).toHaveLength(1);
		expect(owner.emails[0].email).toBe("b@juno.test");
	});
});

describe("the update preference", () => {
	it("installs automatically until somebody says otherwise", async () => {
		freshStore();
		expect(await settings.getUpdates()).toEqual({ autoInstall: true, lastCheckedAt: null });
	});

	it("patches one field without clearing the other", async () => {
		freshStore();
		const checked = "2026-03-14T09:00:00.000Z";
		await settings.setUpdates({ lastCheckedAt: checked });
		const updates = await settings.setUpdates({ autoInstall: false });
		expect(updates).toEqual({ autoInstall: false, lastCheckedAt: checked });
	});

	it("falls back to the default when the stored value is the wrong type", async () => {
		freshStore({ updates: { autoInstall: "yes", lastCheckedAt: 17 } });
		expect(await settings.getUpdates()).toEqual({ autoInstall: true, lastCheckedAt: null });
	});
});

describe("the agent server", () => {
	it("is on, on the default port, until somebody changes it", async () => {
		freshStore();
		expect(await settings.getMcpServer()).toEqual({ enabled: true, port: null, background: true });
	});

	it("keeps the switch and the port across a fresh read", async () => {
		const dir = freshStore();
		await settings.setMcpServer({ enabled: false });
		await settings.setMcpServer({ port: 7001 });
		configureSettings(dir);
		expect(await settings.getMcpServer()).toEqual({ enabled: false, port: 7001, background: true });
	});

	it("patches one field without clearing the other", async () => {
		freshStore();
		await settings.setMcpServer({ port: 7001 });
		expect(await settings.setMcpServer({ enabled: false })).toEqual({ enabled: false, port: 7001, background: true });
		expect(await settings.setMcpServer({ port: null })).toEqual({ enabled: false, port: null, background: true });
	});

	it("refuses a port the operating system hands out at random, or one that is not a port", async () => {
		freshStore();
		await expect(settings.setMcpServer({ port: 80 })).rejects.toThrow(/between 1024 and 32767/);
		await expect(settings.setMcpServer({ port: 40000 })).rejects.toThrow(/between 1024 and 32767/);
		await expect(settings.setMcpServer({ port: 5866.5 })).rejects.toThrow(/between 1024 and 32767/);
		expect((await settings.getMcpServer()).port).toBeNull();
	});

	it("falls back to the defaults when the stored values are the wrong type or out of range", async () => {
		freshStore({ mcpServer: { enabled: "off", port: 99999 } });
		expect(await settings.getMcpServer()).toEqual({ enabled: true, port: null, background: true });
	});

	it("comes back with the rest of the settings, and as a copy", async () => {
		freshStore();
		const all = await settings.get();
		all.mcpServer.enabled = false;
		expect((await settings.getMcpServer()).enabled).toBe(true);
	});
});

describe("the desktop settings", () => {
	beforeEach(() => {
		freshStore();
	});

	it("start with toasts, tray and badge on and the shortcut off", async () => {
		expect(await settings.getDesktop()).toEqual({
			toasts: true,
			tray: true,
			badge: true,
			newNoteShortcut: { enabled: false, accelerator: "Ctrl+Alt+N" },
		});
	});

	it("fall back to the default for a stored shortcut that is not one", async () => {
		freshStore({ desktop: { newNoteShortcut: { enabled: true, accelerator: "N" } } });
		expect((await settings.getDesktop()).newNoteShortcut).toEqual({ enabled: true, accelerator: "Ctrl+Alt+N" });
	});
});

describe("how mail is laid out", () => {
	beforeEach(() => {
		freshStore();
	});

	const DEFAULTS = { lineSpacing: "spaced", spellCheck: true, spellLanguages: ["nl", "en"], detectLanguage: true };

	it("starts spaced, checking Dutch and English and detecting which", async () => {
		expect(await settings.getMailWriting()).toEqual(DEFAULTS);
	});

	it("keeps close once it is chosen", async () => {
		await settings.setMailWriting({ lineSpacing: "close" });
		expect(await settings.getMailWriting()).toEqual({ ...DEFAULTS, lineSpacing: "close" });
		expect((await settings.get()).mailWriting.lineSpacing).toBe("close");
	});

	it("refuses a spacing that is not a choice and reads a stored one as the default", async () => {
		// What an agent or a stale window could send, which the types alone do not stop.
		const patch: Parameters<typeof settings.setMailWriting>[0] = JSON.parse('{"lineSpacing":"double"}');
		await expect(settings.setMailWriting(patch)).rejects.toThrow(/spaced/);
		freshStore({ mailWriting: { lineSpacing: "double" } });
		expect(await settings.getMailWriting()).toEqual(DEFAULTS);
	});

	it("changes only the spelling fields given", async () => {
		await settings.setMailWriting({ spellCheck: false, detectLanguage: false });
		expect(await settings.getMailWriting()).toEqual({ ...DEFAULTS, spellCheck: false, detectLanguage: false });
		await settings.setMailWriting({ spellLanguages: ["en", "nl", "en"] });
		expect((await settings.getMailWriting()).spellLanguages).toEqual(["nl", "en"]);
		await settings.setMailWriting({ spellLanguages: ["en"] });
		expect(await settings.getMailWriting()).toEqual({ ...DEFAULTS, spellCheck: false, detectLanguage: false, spellLanguages: ["en"] });
	});

	it("refuses no language, an unknown one, and a switch that is not true or false", async () => {
		await expect(settings.setMailWriting({ spellLanguages: [] })).rejects.toThrow(/at least one/);
		const french: Parameters<typeof settings.setMailWriting>[0] = JSON.parse('{"spellLanguages":["fr"]}');
		await expect(settings.setMailWriting(french)).rejects.toThrow(/"nl" and "en"/);
		const word: Parameters<typeof settings.setMailWriting>[0] = JSON.parse('{"spellCheck":"yes"}');
		await expect(settings.setMailWriting(word)).rejects.toThrow(/true or false/);
		expect(await settings.getMailWriting()).toEqual(DEFAULTS);
	});

	it("reads stored languages it does not know as the default ones", async () => {
		freshStore({ mailWriting: { spellLanguages: ["fr"], spellCheck: "maybe" } });
		expect(await settings.getMailWriting()).toEqual(DEFAULTS);
	});
});

describe("a settings file from before setup was removed", () => {
	it("is read without its onboarding state failing anything", async () => {
		freshStore({ theme: "dark", onboarding: { completedAt: "2026-01-02T09:00:00.000Z", version: 2 } });
		expect(await settings.getTheme()).toBe("dark");
		expect(await settings.get()).not.toHaveProperty("onboarding");
	});
});
