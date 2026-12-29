/**
 * The script that drives Word (decision 77). Word itself runs only in the
 * opt-in test in document-working.test.ts; these check what the script asks
 * of it, and that PowerShell can read it at all, without starting Word.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OfficeWindow, SeenProcess } from "./office-process";
import { createOfficeConverter, POWERPOINT_SCRIPT, WORD_SCRIPT, WORD_TIMEOUT_MS, type OfficeHost } from "./word-convert";

describe("the PowerPoint script", () => {
	it("forces macros off before the deck opens, and puts the setting back", () => {
		const off = POWERPOINT_SCRIPT.indexOf("$app.AutomationSecurity = 3");
		const open = POWERPOINT_SCRIPT.indexOf("$app.Presentations.Open(");
		expect(off).toBeGreaterThan(-1);
		expect(off).toBeLessThan(open);
		expect(POWERPOINT_SCRIPT.indexOf("$app.AutomationSecurity = $security")).toBeGreaterThan(open);
	});

	it("opens read only with no window, fails on a password at once, and saves as PDF", () => {
		expect(POWERPOINT_SCRIPT).toMatch(/Presentations\.Open\(\$env:JUNO_POWERPOINT_INPUT \+ '::juno-no-password::', -1, 0, 0\)/);
		expect(POWERPOINT_SCRIPT).toMatch(/SaveAs\(\$env:JUNO_POWERPOINT_OUTPUT, 32\)/);
	});

	it("quits only a PowerPoint it started, never the person's own", () => {
		expect(POWERPOINT_SCRIPT).toMatch(/\$ours = \(\$app\.Visible -eq 0\) -and \(\$app\.Presentations\.Count -eq 0\)/);
		expect(POWERPOINT_SCRIPT).toMatch(/if \(\(\$app\.Visible -eq 0\) -and \(\$app\.Presentations\.Count -eq 0\)\) \{ \$app\.Quit\(\) \}/);
	});

	it.runIf(process.platform === "win32")(
		"is a script PowerShell parses without an error",
		async () => {
			const parse =
				"$errors = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:JUNO_SCRIPT, [ref]$null, [ref]$errors); $errors.Count";
			const out = await new Promise<string>((resolve, reject) =>
				execFile(
					"powershell.exe",
					["-NoProfile", "-NonInteractive", "-Command", parse],
					{ env: { ...process.env, JUNO_SCRIPT: POWERPOINT_SCRIPT }, windowsHide: true, timeout: 30_000 },
					(error, stdout) => (error ? reject(error) : resolve(String(stdout))),
				),
			);
			expect(out.trim()).toBe("0");
		},
		60_000,
	);
});

describe("the Word script", () => {
	it("forces macros off before the file opens, and puts the setting back", () => {
		const off = WORD_SCRIPT.indexOf("$word.AutomationSecurity = 3");
		const open = WORD_SCRIPT.indexOf("$word.Documents.Open(");
		expect(off).toBeGreaterThan(-1);
		expect(off).toBeLessThan(open);
		expect(WORD_SCRIPT.indexOf("$word.AutomationSecurity = $security")).toBeGreaterThan(open);
	});

	it("gives Word a password to fail on, so a protected file never waits on a hidden prompt", () => {
		expect(WORD_SCRIPT).toMatch(
			/Documents\.Open\(\$env:JUNO_WORD_INPUT, \$false, \$true, \$false, \$nopass, \$nopass, \$false, \$nopass, \$nopass,/,
		);
	});

	it("says which process it started before it opens the file, and never one that was running", () => {
		const report = WORD_SCRIPT.indexOf("JUNO-STARTED");
		expect(report).toBeGreaterThan(-1);
		expect(report).toBeLessThan(WORD_SCRIPT.indexOf("$word.Documents.Open("));
		expect(WORD_SCRIPT.indexOf("$before = ")).toBeLessThan(WORD_SCRIPT.indexOf("New-Object -ComObject"));
		expect(WORD_SCRIPT).toMatch(/elseif \(\$before -contains \[int\]\$id\) \{ \$ours = \$false \}/);
	});

	it("does not quit a Word a person has opened a document in meanwhile", () => {
		expect(WORD_SCRIPT).toMatch(/if \(\(-not \$word\.Visible\) -and \(\$word\.Documents\.Count -eq 0\)\) \{ \$word\.Quit\(\) \}/);
		expect(WORD_SCRIPT.match(/\.Quit\(\)/g)).toHaveLength(1);
	});

	it.runIf(process.platform === "win32")(
		"is a script PowerShell parses without an error",
		async () => {
			const parse =
				"$errors = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:JUNO_SCRIPT, [ref]$null, [ref]$errors); $errors.Count";
			const out = await new Promise<string>((resolve, reject) =>
				execFile(
					"powershell.exe",
					["-NoProfile", "-NonInteractive", "-Command", parse],
					{ env: { ...process.env, JUNO_SCRIPT: WORD_SCRIPT }, windowsHide: true, timeout: 30_000 },
					(error, stdout) => (error ? reject(error) : resolve(String(stdout))),
				),
			);
			expect(out.trim()).toBe("0");
		},
		60_000,
	);
});

/** A stand-in for Windows: one script that behaves as told, and the processes it can see. */
function fakeHost(script: "works" | "fails" | "hangs", options: { report?: string; saved?: boolean; seen?: (own: string) => SeenProcess | null } = {}) {
	const calls = { ended: [] as number[], left: [] as number[], inspected: [] as number[], stopped: 0, started: 0, input: "" };
	const alive = new Set([4321]);
	let expire = () => undefined as void;
	const host: OfficeHost = {
		start: (_script, env) => {
			calls.started += 1;
			calls.input = env.JUNO_WORD_INPUT ?? env.JUNO_POWERPOINT_INPUT ?? "";
			expect(existsSync(calls.input)).toBe(true);
			let stop = () => undefined as void;
			const done = new Promise<void>((resolve, reject) => {
				stop = () => {
					calls.stopped += 1;
					reject(new Error("stopped"));
				};
				if (script === "works") resolve();
				if (script === "fails") reject(new Error("failed"));
			});
			const output = () => (options.report ?? REPORT) + (options.saved ? "JUNO-SAVED\r\n" : "");
			return { done, output, onOutput: (listener) => queueMicrotask(listener), stop: () => stop() };
		},
		exists: (pid) => alive.has(pid),
		inspect: async (pid) => {
			calls.inspected.push(pid);
			const seen = (options.seen ?? hidden)(basename(calls.input, ".docx"));
			if (!seen) return null;
			return {
				seen,
				end: async () => {
					calls.ended.push(pid);
					alive.delete(pid);
				},
				leave: () => void calls.left.push(pid),
			};
		},
		wait: (ms) => (ms >= WORD_TIMEOUT_MS ? new Promise<void>((resolve) => (expire = resolve)) : Promise.resolve()),
	};
	return { host, calls, alive, expire: () => expire() };
}

const START = "639339325747377782";
const REPORT = `JUNO-STARTED\t4321\t${START}\t${Buffer.from("Word").toString("base64")}\r\n`;

function hidden(own: string, extra: OfficeWindow[] = []): SeenProcess {
	return {
		image: "WINWORD.exe",
		start: START,
		commandLine: '"C:\\Program Files\\Microsoft Office\\Root\\Office16\\WINWORD.EXE" /Automation -Embedding',
		windows: [
			{ className: "OpusApp", title: `${own}  -  Read-Only - Word`, visible: false },
			{ className: "OleDdeWndClass", title: "DDE Server Window", visible: false },
			...extra,
		],
	};
}

describe("a conversion that does not end well", () => {
	let folder = "";
	let input = "";
	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), "juno-test-"));
		input = join(folder, "Offerte.docx");
		writeFileSync(input, "a document");
	});
	afterEach(() => rmSync(folder, { recursive: true, force: true }));

	it("ends the Word it started when the time is up, after stopping the script", async () => {
		const { host, calls, expire } = fakeHost("hangs");
		const work = createOfficeConverter(host).word(input, join(folder, "out.pdf"));
		const refused = expect(work).rejects.toThrow(/took longer than a minute/);
		await vi.waitFor(() => expect(calls.started).toBe(1), 10_000);
		expire();
		await refused;
		expect(calls).toMatchObject({ stopped: 1, ended: [4321], left: [] });
	});

	it("ends it after a failure the script did not clean up", async () => {
		const { host, calls } = fakeHost("fails");
		await expect(createOfficeConverter(host).word(input, join(folder, "out.pdf"))).rejects.toThrow(/could not make a PDF/);
		expect(calls).toMatchObject({ stopped: 0, ended: [4321] });
	});

	it("does nothing when that Word has already gone", async () => {
		const { host, calls, alive } = fakeHost("fails");
		alive.clear();
		await expect(createOfficeConverter(host).word(input, join(folder, "out.pdf"))).rejects.toThrow();
		expect(calls).toMatchObject({ inspected: [], ended: [] });
	});

	it("does nothing when the script never said which process it started", async () => {
		// A Word that was already open is not reported, so this is that case too.
		const { host, calls } = fakeHost("fails", { report: "" });
		await expect(createOfficeConverter(host).word(input, join(folder, "out.pdf"))).rejects.toThrow();
		expect(calls).toMatchObject({ inspected: [], ended: [] });
	});

	it("does nothing when the process cannot be read", async () => {
		const { host, calls } = fakeHost("fails", { seen: () => null });
		await expect(createOfficeConverter(host).word(input, join(folder, "out.pdf"))).rejects.toThrow(/could not make a PDF/);
		expect(calls).toMatchObject({ inspected: [4321], ended: [] });
	});

	it("leaves an id that belongs to another process now", async () => {
		const { host, calls } = fakeHost("fails", { seen: (own) => ({ ...hidden(own), start: "639339325747377783" }) });
		await expect(createOfficeConverter(host).word(input, join(folder, "out.pdf"))).rejects.toThrow();
		expect(calls).toMatchObject({ ended: [], left: [4321] });
	});

	it("leaves the Word it started when a person opened a document in it", async () => {
		const theirs = { className: "OpusApp", title: "Contract Jansen - Word", visible: true };
		const { host, calls } = fakeHost("fails", { seen: (own) => hidden(own, [theirs]) });
		await expect(createOfficeConverter(host).word(input, join(folder, "out.pdf"))).rejects.toThrow();
		expect(calls).toMatchObject({ ended: [], left: [4321] });
	});

	it("looks at nothing after a conversion that worked, and gives the program a copy it removes", async () => {
		const { host, calls } = fakeHost("works");
		await createOfficeConverter(host).word(input, join(folder, "out.pdf"));
		expect(calls).toMatchObject({ inspected: [], ended: [] });
		expect(basename(calls.input)).toMatch(/^juno-[0-9a-f]{16}\.docx$/);
		expect(existsSync(dirname(calls.input))).toBe(false);
		expect(existsSync(input)).toBe(true);
	});

	it("answers once the PDF is written, while the program is still closing", async () => {
		const { host, calls } = fakeHost("hangs", { saved: true });
		const converter = createOfficeConverter(host);
		await converter.word(input, join(folder, "out.pdf"));
		// The run is not over: the next one and a quitting Juno still wait for it.
		expect(converter.busy()).toBe(true);
		expect(calls).toMatchObject({ started: 1, stopped: 0 });
		await converter.close();
		expect(converter.busy()).toBe(false);
	});

	it("says the PDF is written straight after saving it, before closing the file", () => {
		for (const script of [WORD_SCRIPT, POWERPOINT_SCRIPT]) {
			const saved = script.indexOf("JUNO-SAVED");
			expect(saved).toBeGreaterThan(script.search(/SaveAs2?\(/));
			expect(saved).toBeLessThan(script.indexOf(".Close("));
		}
	});

	it("ends it when Juno quits, and starts nothing that was waiting", async () => {
		const { host, calls } = fakeHost("hangs");
		const converter = createOfficeConverter(host);
		const first = expect(converter.word(input, join(folder, "one.pdf"))).rejects.toThrow(/Juno is closing/);
		const second = expect(converter.word(input, join(folder, "two.pdf"))).rejects.toThrow(/Juno is closing/);
		await vi.waitFor(() => expect(calls.started).toBe(1), 10_000);
		expect(converter.busy()).toBe(true);
		await converter.close();
		await Promise.all([first, second]);
		expect(converter.busy()).toBe(false);
		expect(calls).toMatchObject({ started: 1, stopped: 1, ended: [4321] });
	});
});
