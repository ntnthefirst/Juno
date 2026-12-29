/**
 * What the lock is before anyone has chosen one, and after they have. A first
 * run asks nothing (decision 113), so these defaults are all a new install has.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const userData = mkdtempSync(join(tmpdir(), "juno-lock-"));

vi.mock("electron", () => ({
	app: { getPath: () => userData, isReady: () => true },
	BrowserWindow: { getAllWindows: () => [] },
	powerMonitor: { on: () => undefined, getSystemIdleTime: () => 0 },
	safeStorage: {
		isEncryptionAvailable: () => true,
		encryptString: (value: string) => Buffer.from(value, "utf8"),
		decryptString: (value: Buffer) => value.toString("utf8"),
	},
}));

const lock = await import("./lock");
const settings = await import("./settings");

beforeEach(() => {
	lock.resetForTests();
	settings.configureSettings(mkdtempSync(join(userData, "settings-")));
});

afterAll(() => {
	lock.resetForTests();
	rmSync(userData, { recursive: true, force: true });
});

describe("the lock on a first install", () => {
	it("is off, and nothing says otherwise", async () => {
		const stored = await settings.getLock();
		expect(stored.method).toBe("none");

		lock.start(stored);
		expect(lock.state()).toMatchObject({ configured: false, locked: false, method: "none" });
		expect(lock.lock().locked).toBe(false);
	});

	it("starts locked from the next launch once one is set", async () => {
		lock.start(await settings.getLock());
		lock.configure({ method: "passphrase", secret: "a long passphrase" });
		lock.resetForTests();

		lock.start(await settings.getLock());
		expect(lock.state()).toMatchObject({ configured: true, locked: true, method: "passphrase" });
	});
});
