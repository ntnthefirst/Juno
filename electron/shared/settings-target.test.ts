import { describe, expect, it } from "vitest";
import { cleanSettingsTarget, settingsTargetFromQuery, settingsTargetQuery } from "./settings-target";

const ACCOUNT = "01a1bc02-27b2-7010-ac17-1bc6a06b7d44";

describe("settings targets", () => {
	it("keeps the targets there are", () => {
		expect(cleanSettingsTarget({ kind: "add-calendar" })).toEqual({ kind: "add-calendar" });
		expect(cleanSettingsTarget({ kind: "add-account" })).toEqual({ kind: "add-account" });
		expect(cleanSettingsTarget({ kind: "new-rule", accountId: ACCOUNT })).toEqual({ kind: "new-rule", accountId: ACCOUNT });
		expect(cleanSettingsTarget({ kind: "blocks" })).toEqual({ kind: "blocks" });
		expect(cleanSettingsTarget({ kind: "block", blockId: ACCOUNT })).toEqual({ kind: "block", blockId: ACCOUNT });
		expect(cleanSettingsTarget({ kind: "new-block", blockKind: "outro" })).toEqual({ kind: "new-block", blockKind: "outro" });
	});

	it("refuses anything else", () => {
		expect(cleanSettingsTarget(null)).toBeNull();
		expect(cleanSettingsTarget("add-calendar")).toBeNull();
		expect(cleanSettingsTarget({ kind: "delete-everything" })).toBeNull();
		expect(cleanSettingsTarget({ kind: "new-rule" })).toBeNull();
		expect(cleanSettingsTarget({ kind: "new-rule", accountId: "../../etc" })).toBeNull();
		expect(cleanSettingsTarget({ kind: "new-rule", accountId: `${ACCOUNT}&open=x` })).toBeNull();
		expect(cleanSettingsTarget({ kind: "block", blockId: "intro" })).toBeNull();
		expect(cleanSettingsTarget({ kind: "new-block", blockKind: "signature" })).toBeNull();
	});

	it("survives the trip through the address", () => {
		const targets = [
			{ kind: "add-calendar" },
			{ kind: "add-account" },
			{ kind: "new-rule", accountId: ACCOUNT },
			{ kind: "blocks" },
			{ kind: "block", blockId: ACCOUNT },
			{ kind: "new-block", blockKind: "intro" },
		] as const;
		for (const target of targets) {
			expect(settingsTargetFromQuery(settingsTargetQuery(target))).toEqual(target);
		}
		expect(settingsTargetFromQuery("open=new-rule&account=nope")).toBeNull();
		expect(settingsTargetFromQuery("")).toBeNull();
	});
});
