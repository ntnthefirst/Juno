/**
 * Which process Juno may end (decision 105). The windows are the ones a real
 * Word and PowerPoint showed, hidden, stuck on a question and taken over.
 */
import { execFile, spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { INSPECT_SCRIPT, inspectProcess, mayEnd, processExists, readSeen, readStarted, type OfficeWindow, type SeenProcess } from "./office-process";

const word = { image: "WINWORD.EXE", frames: ["OpusApp"] };
const powerpoint = { image: "POWERPNT.EXE", frames: ["PPTFrameClass", "screenClass"] };
const started = { pid: 4321, start: "639339325747377782", title: "Word" };
const own = "juno-0123456789abcdef";

const frame = (title: string, visible = false): OfficeWindow => ({ className: "OpusApp", title, visible });
const seen = (windows: OfficeWindow[], change: Partial<SeenProcess> = {}): SeenProcess => ({
	image: "WINWORD.exe",
	start: started.start,
	commandLine: '"C:\\Office16\\WINWORD.EXE" /Automation -Embedding',
	windows,
	...change,
});

describe("which process may be ended", () => {
	it("ends the one Juno started, hidden, with its own copy open or stuck on a question", () => {
		expect(mayEnd(started, seen([frame("Word")]), word, own)).toBe(true);
		expect(mayEnd(started, seen([frame(`${own}  -  Alleen-lezen - Word`), frame("")]), word, own)).toBe(true);
		const question = { className: "bosa_sdm_msword", title: "Wachtwoord", visible: true };
		expect(mayEnd(started, seen([frame("Word", true), question]), word, own)).toBe(true);
	});

	it("leaves one with a document of somebody's in it, on screen or not", () => {
		expect(mayEnd(started, seen([frame(own), frame("Document1 - Word", true)]), word, own)).toBe(false);
		expect(mayEnd(started, seen([frame("Contract - Word", false)]), word, own)).toBe(false);
	});

	it("leaves one that shows a window it does not know", () => {
		expect(mayEnd(started, seen([{ className: "wndclass_desked_gsk", title: "Visual Basic", visible: true }]), word, own)).toBe(false);
		expect(mayEnd(started, seen([{ className: "OleDdeWndClass", title: "DDE Server Window", visible: false }]), word, own)).toBe(true);
	});

	it("leaves one whose image, start time or command line is not the one it started", () => {
		expect(mayEnd(started, seen([], { image: "notepad.exe" }), word, own)).toBe(false);
		expect(mayEnd(started, seen([], { start: "639339325747377783" }), word, own)).toBe(false);
		expect(mayEnd(started, seen([], { commandLine: '"C:\\Office16\\WINWORD.EXE" "C:\\Brief.docx"' }), word, own)).toBe(false);
		expect(mayEnd(started, seen([], { commandLine: "" }), word, own)).toBe(false);
	});

	it("judges PowerPoint the same way, a slide show included", () => {
		const deck = { ...started, title: "PowerPoint" };
		const process = (windows: OfficeWindow[]) =>
			seen(windows, { image: "POWERPNT.exe", commandLine: '"C:\\Office16\\POWERPNT.EXE" /AUTOMATION -Embedding' });
		const pptFrame = (title: string, visible: boolean) => ({ className: "PPTFrameClass", title, visible });
		expect(mayEnd(deck, process([pptFrame("PowerPoint", false)]), powerpoint, own)).toBe(true);
		expect(mayEnd(deck, process([pptFrame("Voorstel - PowerPoint", true)]), powerpoint, own)).toBe(false);
		const show = { className: "screenClass", title: "PowerPoint Slide Show - [Voorstel]", visible: true };
		expect(mayEnd(deck, process([pptFrame("PowerPoint", false), show]), powerpoint, own)).toBe(false);
	});
});

describe("what the scripts write", () => {
	const name = Buffer.from("Word").toString("base64");

	it("reads a report once its line is whole", () => {
		expect(readStarted(`JUNO-STARTED\t4321\t639339325747377782\t${name}\r\n`)).toEqual(started);
		expect(readStarted(`JUNO-STARTED\t4321\t6393393257`)).toBeNull();
		expect(readStarted("")).toBeNull();
		expect(readStarted(`JUNO-STARTED\t0\t639339325747377782\t${name}\n`)).toBeNull();
	});

	it("reads a look, and nothing when a part of it is missing", () => {
		const line = (value: unknown) => `JUNO-SEEN ${Buffer.from(JSON.stringify(value)).toString("base64")}\r\n`;
		const whole = seen([frame("Overeenkomst café - Word", true)]);
		expect(readSeen(line(whole))).toEqual(whole);
		expect(readSeen(line({ ...whole, windows: null }))).toBeNull();
		expect(readSeen(line({ ...whole, windows: [{ className: "OpusApp" }] }))).toBeNull();
		expect(readSeen("JUNO-SEEN e30=\n")).toBeNull();
		expect(readSeen("")).toBeNull();
	});

	it("knows its own process is there and an impossible one is not", () => {
		expect(processExists(process.pid)).toBe(true);
		expect(processExists(2 ** 31 - 2)).toBe(false);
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
					{ env: { ...process.env, JUNO_SCRIPT: INSPECT_SCRIPT }, windowsHide: true, timeout: 30_000 },
					(error, stdout) => (error ? reject(error) : resolve(String(stdout))),
				),
			);
			expect(out.trim()).toBe("0");
		},
		60_000,
	);

	it.runIf(process.platform === "win32")(
		"looks at a real process, ends it only when told to, and finds nothing once it is gone",
		async () => {
			const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { env: process.env, windowsHide: true, stdio: "ignore" });
			const pid = child.pid!;
			const closed = new Promise((resolve) => child.once("exit", resolve));
			try {
				const first = await inspectProcess(pid);
				expect(first?.seen.image.toLowerCase()).toMatch(/\.exe$/);
				expect(first?.seen.start).toMatch(/^\d{18}$/);
				expect(mayEnd({ ...started, pid }, first!.seen, word, own)).toBe(false);
				first!.leave();
				expect(processExists(pid)).toBe(true);

				const second = await inspectProcess(pid);
				expect(second?.seen.start).toBe(first!.seen.start);
				await second!.end();
				await closed;
				expect(await inspectProcess(pid)).toBeNull();
			} finally {
				child.kill();
			}
		},
		60_000,
	);
});
