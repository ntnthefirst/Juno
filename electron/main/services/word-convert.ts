/**
 * Asks Microsoft Word or PowerPoint to save a file as PDF (decisions 77 and
 * 83), when the program is installed on this machine.
 *
 * Each program is driven through COM from a PowerShell script that is the same
 * text on every run. The two paths reach it as environment variables, never
 * as part of the script, so a file name with a quote or a `$` in it is only
 * ever a name. Both paths are built by a service, in a folder of its own;
 * nothing from the window or an agent reaches here. The program is closed in
 * a `finally`. A run that passes its time limit, fails, or is cut off because
 * Juno quits cannot count on that, so the script first reports which process it
 * started, and Juno ends that one when it can prove it is still its own and
 * holds nobody's document (`office-process.ts`, decision 105).
 *
 * One run at a time, whichever program it asks. PowerPoint is one process per
 * session, so two runs at once would share it, and the first to finish would
 * quit it under the second. A preview and a Convert to PDF wait for each other
 * rather than race.
 *
 * No Electron import. Only `child_process`, so a test can ask whether Word is
 * there and skip the Word path when it is not, and what touches a process is
 * handed in (`OfficeHost`), so the rest is tested without one.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { inspectProcess, mayEnd, processExists, readStarted, type Inspection, type OfficeImage, type StartedOffice } from "./office-process";

/** Long enough for a large contract on a slow machine, short enough that a hung Word does not hang Juno. */
export const WORD_TIMEOUT_MS = 60_000;
/** A deck of pictures takes longer to write than a contract. */
export const POWERPOINT_TIMEOUT_MS = 90_000;

/**
 * Reports the program a script started, as `JUNO-STARTED`, its process id, its
 * start time and the title of its empty frame. `$frame` is that frame's handle.
 * A program that was running before the script asked is not ours, whatever it
 * looks like. When the id cannot be read nothing is reported, the conversion
 * goes on, and it is only quit when no other copy was running.
 */
function reportStarted(findFrame: string[]): string[] {
	return [
		"  if ($ours) {",
		"    $id = [uint32]0",
		"    try {",
		"      Add-Type -Namespace Juno -Name Frame -MemberDefinition @'",
		'[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string name, string title);',
		'[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint id);',
		'[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int InternalGetWindowText(IntPtr window, System.Text.StringBuilder text, int size);',
		"'@",
		...findFrame.map((line) => `      ${line}`),
		"      if ($frame -ne [IntPtr]::Zero) { [void][Juno.Frame]::GetWindowThreadProcessId($frame, [ref]$id) }",
		"    } catch { $id = [uint32]0 }",
		"    if ($id -eq 0) { $ours = ($before.Count -eq 0) }",
		"    elseif ($before -contains [int]$id) { $ours = $false }",
		"    else {",
		"      try {",
		"        $title = New-Object System.Text.StringBuilder 1024",
		"        [void][Juno.Frame]::InternalGetWindowText($frame, $title, 1024)",
		"        $start = (Get-Process -Id $id).StartTime.ToUniversalTime().Ticks",
		"        $name = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($title.ToString()))",
		'        [Console]::Out.WriteLine("JUNO-STARTED`t$id`t$start`t$name")',
		"        [Console]::Out.Flush()",
		"      } catch {}",
		"    }",
		"  }",
	];
}

/**
 * Says the PDF is written, before the file is closed and the program quit.
 * Closing, quitting and the script ending take about two seconds more, and
 * whoever asked for the PDF does not have to wait for them (`inTurn`).
 */
const REPORT_SAVED = ["  [Console]::Out.WriteLine('JUNO-SAVED')", "  [Console]::Out.Flush()"];
const SAVED = /^JUNO-SAVED\s*$/m;

/**
 * wdFormatPDF is 17. Documents.Open is asked for read only, with no conversion
 * prompt and no recent-files entry; SaveAs2 writes the PDF; the document is
 * closed without saving whatever happens before.
 *
 * COM can hand back a Word the person already has open rather than a new one.
 * One that is on screen or has documents open is theirs: it is not hidden and
 * not quit, and only the document opened here is closed. A Word this script
 * started is quit in the `finally`, unless a person's document is in it by
 * then: Windows hands a file that is double clicked to the Word already
 * running, the hidden one included, and quitting it with its questions off
 * would throw their changes away.
 *
 * Word has no property for its process. Its caption can be set, so it is given
 * one nobody else has, the frame with that title is found, and the caption is
 * put back.
 *
 * A file opened through COM runs its macros unless Word is told otherwise:
 * AutomationSecurity defaults to "enable all" for a program, whatever the
 * person's own Trust Center says. A `.docm` or `.doc` from a mail would run its
 * AutoOpen macro the moment it was converted, so macros are forced off before
 * the file opens, and the setting is put back afterwards for a Word that is the
 * person's.
 */
export const WORD_SCRIPT = [
	"$ErrorActionPreference = 'Stop'",
	"$word = $null",
	"$doc = $null",
	"$ours = $false",
	"$security = $null",
	"$before = @(Get-Process -Name WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })",
	"try {",
	"  $word = New-Object -ComObject Word.Application",
	"  $ours = (-not $word.Visible) -and ($word.Documents.Count -eq 0)",
	...reportStarted([
		"$mark = 'juno-' + [guid]::NewGuid()",
		"try { $word.Caption = $mark; $frame = [Juno.Frame]::FindWindow('OpusApp', $mark) } finally { $word.Caption = '' }",
	]),
	"  if ($ours) { $word.DisplayAlerts = 0 }",
	// msoAutomationSecurityForceDisable.
	"  $security = $word.AutomationSecurity",
	"  $word.AutomationSecurity = 3",
	// A password the file does not have, for opening and for writing: Word
	// ignores it on a file without one, and on a protected file it fails at
	// once instead of asking in a window nobody can see. Then the format is
	// worked out by Word, the document is not shown, and no encoding is asked.
	"  $nopass = 'juno-no-password'",
	"  $missing = [System.Type]::Missing",
	"  $doc = $word.Documents.Open($env:JUNO_WORD_INPUT, $false, $true, $false, $nopass, $nopass, $false, $nopass, $nopass, 0, $missing, $false, $false, $missing, $true)",
	"  $doc.SaveAs2($env:JUNO_WORD_OUTPUT, 17)",
	...REPORT_SAVED,
	"} finally {",
	// Opened read only and never changed, so closing asks nothing. A number
	// passed for Close's or Quit's optional by-reference argument fails in
	// PowerShell and leaves Word running hidden, so neither is given one.
	"  if ($doc -ne $null) { try { $doc.Close() } catch {} ; [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc) }",
	"  if ($word -ne $null -and $security -ne $null) { try { $word.AutomationSecurity = $security } catch {} }",
	"  if ($word -ne $null) {",
	"    if ($ours) {",
	"      try {",
	"        if ((-not $word.Visible) -and ($word.Documents.Count -eq 0)) { $word.Quit() }",
	// wdAlertsAll: a person's document is in it, so it asks its questions again.
	"        else { $word.DisplayAlerts = -1 }",
	"      } catch {}",
	"    }",
	"    [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($word)",
	"  }",
	"}",
].join("\n");

/**
 * The same for PowerPoint. ppSaveAsPDF is 32. Presentations.Open is asked for
 * read only (msoTrue is -1), with its name kept (Untitled msoFalse) and no
 * window (WithWindow msoFalse), so nothing appears on the person's screen.
 *
 * PowerPoint cannot be hidden, only left without a window, and it runs once
 * per session: COM hands back the person's own PowerPoint when it is open. A
 * PowerPoint with a window or a deck of its own is theirs, and only the deck
 * opened here is closed. ppAlertsNone (1) is set only on one this script
 * started, and that one is quit only while nobody has a deck open in it. Its
 * process is read from its own window handle.
 *
 * Macros are forced off before the file opens, as for Word. PowerPoint's Open
 * takes no password, but reads one after the name, `name::password::`: on a
 * deck without one it is ignored, and on a protected deck the open fails at
 * once instead of waiting on a question nobody can see.
 */
export const POWERPOINT_SCRIPT = [
	"$ErrorActionPreference = 'Stop'",
	"$app = $null",
	"$deck = $null",
	"$ours = $false",
	"$security = $null",
	"$before = @(Get-Process -Name POWERPNT -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })",
	"try {",
	"  $app = New-Object -ComObject PowerPoint.Application",
	"  $ours = ($app.Visible -eq 0) -and ($app.Presentations.Count -eq 0)",
	...reportStarted(["$frame = [IntPtr][int]$app.HWND"]),
	"  if ($ours) { $app.DisplayAlerts = 1 }",
	"  $security = $app.AutomationSecurity",
	"  $app.AutomationSecurity = 3",
	"  $deck = $app.Presentations.Open($env:JUNO_POWERPOINT_INPUT + '::juno-no-password::', -1, 0, 0)",
	"  $deck.SaveAs($env:JUNO_POWERPOINT_OUTPUT, 32)",
	...REPORT_SAVED,
	"} finally {",
	"  if ($deck -ne $null) { try { $deck.Close() } catch {} ; [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($deck) }",
	"  if ($app -ne $null -and $security -ne $null) { try { $app.AutomationSecurity = $security } catch {} }",
	"  if ($app -ne $null) {",
	"    if ($ours) {",
	"      try {",
	"        if (($app.Visible -eq 0) -and ($app.Presentations.Count -eq 0)) { $app.Quit() }",
	// ppAlertsAll.
	"        else { $app.DisplayAlerts = 2 }",
	"      } catch {}",
	"    }",
	"    [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app)",
	"  }",
	"}",
].join("\n");

/** What differs between the two programs. Everything else about a run is the same. */
interface OfficeApp extends OfficeImage {
	/** As a person reads it in a sentence. */
	name: string;
	/** The COM class a script asks for, registered when the program is installed. */
	progId: string;
	script: string;
	inputVariable: string;
	outputVariable: string;
	timeout: number;
}

const WORD: OfficeApp = {
	name: "Word",
	progId: "Word.Application",
	image: "WINWORD.EXE",
	frames: ["OpusApp"],
	script: WORD_SCRIPT,
	inputVariable: "JUNO_WORD_INPUT",
	outputVariable: "JUNO_WORD_OUTPUT",
	timeout: WORD_TIMEOUT_MS,
};

const POWERPOINT: OfficeApp = {
	name: "PowerPoint",
	progId: "PowerPoint.Application",
	image: "POWERPNT.EXE",
	// The second is a slide show, which a .ppsx opens in with no other window.
	frames: ["PPTFrameClass", "screenClass"],
	script: POWERPOINT_SCRIPT,
	inputVariable: "JUNO_POWERPOINT_INPUT",
	outputVariable: "JUNO_POWERPOINT_OUTPUT",
	timeout: POWERPOINT_TIMEOUT_MS,
};

function run(file: string, args: string[], options: { env?: NodeJS.ProcessEnv; timeout: number }): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(
			file,
			args,
			{ env: options.env ?? process.env, timeout: options.timeout, windowsHide: true, maxBuffer: 1024 * 1024 },
			(error, stdout) => {
				if (error) reject(error);
				else resolve(String(stdout));
			},
		);
	});
}

const detected = new Map<string, Promise<boolean>>();

/**
 * Whether a program is installed, read once from the registry: Office
 * registers its COM class's current version when it is. Never true off Windows.
 */
function installed(app: OfficeApp): Promise<boolean> {
	if (process.platform !== "win32") return Promise.resolve(false);
	let known = detected.get(app.progId);
	if (!known) {
		const pattern = new RegExp(app.progId.replace(".", "\\."), "i");
		known = run("reg.exe", ["query", `HKCR\\${app.progId}\\CurVer`], { timeout: 10_000 })
			.then((out) => pattern.test(out))
			.catch(() => false);
		detected.set(app.progId, known);
	}
	return known;
}

/** Whether Word is installed. */
export function wordInstalled(): Promise<boolean> {
	return installed(WORD);
}

/** Whether PowerPoint is installed. */
export function powerpointInstalled(): Promise<boolean> {
	return installed(POWERPOINT);
}

/** One run of a conversion script. */
export interface ScriptRun {
	/** Settles when the script has ended, and rejects when it failed or was stopped. */
	done: Promise<void>;
	/** Everything the script has written so far. */
	output: () => string;
	/** Calls back each time the script writes something. Left out, nobody is told before it ends. */
	onOutput?: (listener: () => void) => void;
	/** Stops the script, and never the program it asked for. */
	stop: () => void;
}

/** What touches real processes, handed in so a test can stand in for all of it. */
export interface OfficeHost {
	start: (script: string, env: Record<string, string>) => ScriptRun;
	exists: (pid: number) => boolean;
	inspect: (pid: number) => Promise<Inspection | null>;
	/** Settles after `ms`, or as soon as `cancel` is aborted. */
	wait: (ms: number, cancel?: AbortSignal) => Promise<void>;
}

/** The real one. Exported for the opt-in trial with a real Word. */
export const windowsHost: OfficeHost = {
	start: (script, env) => {
		let output = "";
		const listeners: (() => void)[] = [];
		let stop = () => undefined as void;
		const done = new Promise<void>((resolve, reject) => {
			const child = execFile(
				"powershell.exe",
				["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
				{ env: { ...process.env, ...env }, windowsHide: true, maxBuffer: 1024 * 1024 },
				(error) => (error ? reject(error) : resolve()),
			);
			child.stdout?.on("data", (chunk: Buffer | string) => {
				output += String(chunk);
				for (const listener of listeners) listener();
			});
			stop = () => void child.kill();
		});
		return { done, output: () => output, onOutput: (listener) => void listeners.push(listener), stop: () => stop() };
	},
	exists: processExists,
	inspect: inspectProcess,
	wait: (ms, cancel) =>
		new Promise((resolve) => {
			const timer = setTimeout(resolve, ms);
			cancel?.addEventListener("abort", () => {
				clearTimeout(timer);
				resolve();
			});
		}),
};

/** How long a program that was asked to quit gets to do it before Juno looks at it. */
const QUIT_GRACE_MS = 5_000;
/** How long a quitting Juno waits for a program still starting to say which process it is. */
const REPORT_GRACE_MS = 8_000;
const STEP_MS = 250;

type Stopped = "time" | "quit";

/** Ends the program a run started, if it is still there and provably Juno's. Leaves it alone otherwise. */
async function endStarted(started: StartedOffice, app: OfficeApp, ownName: string, host: OfficeHost): Promise<void> {
	if (!host.exists(started.pid)) return;
	const inspection = await host.inspect(started.pid).catch(() => null);
	if (!inspection) return;
	if (mayEnd(started, inspection.seen, app, ownName)) await inspection.end().catch(() => undefined);
	else inspection.leave();
}

async function runScript(
	app: OfficeApp,
	inputPath: string,
	outputPath: string,
	ownName: string,
	host: OfficeHost,
	quitting: Promise<void>,
	onSaved: () => void,
): Promise<void> {
	const run = host.start(app.script, { [app.inputVariable]: inputPath, [app.outputVariable]: outputPath });
	run.onOutput?.(() => {
		if (SAVED.test(run.output())) onSaved();
	});
	let ended = false;
	const settled = run.done
		.then(
			() => ({ ok: true }),
			() => ({ ok: false }),
		)
		.finally(() => {
			ended = true;
		});
	const limitReached = new AbortController();
	const first = await Promise.race([
		settled,
		host.wait(app.timeout, limitReached.signal).then((): Stopped => "time"),
		quitting.then((): Stopped => "quit"),
	]);
	limitReached.abort();
	if (typeof first === "object" && first.ok) return;

	if (first === "quit") {
		// Stopped before it says which process it started, the script would leave
		// one behind that nobody can name.
		for (let waited = 0; !ended && !readStarted(run.output()) && waited < REPORT_GRACE_MS; waited += STEP_MS) await host.wait(STEP_MS);
	}
	if (typeof first === "string") {
		run.stop();
		await settled;
	}
	const started = readStarted(run.output());
	if (started) {
		// A script that failed has already asked its program to quit, which takes a moment.
		if (typeof first === "object") {
			for (let waited = 0; host.exists(started.pid) && waited < QUIT_GRACE_MS; waited += STEP_MS) await host.wait(STEP_MS);
		}
		await endStarted(started, app, ownName, host);
	}
	if (first === "quit") throw new Error(CLOSING);
	if (first !== "time") throw new Error(failed(app));
	const limit = app.timeout === 60_000 ? "a minute" : `${Math.round(app.timeout / 1000)} seconds`;
	throw new Error(
		`${app.name} took longer than ${limit} to make the PDF, so Juno stopped it. Open the file in ${app.name} to check it opens without a question, then try again.`,
	);
}

function failed(app: OfficeApp): string {
	return `${app.name} could not make a PDF of this file. Open it in ${app.name} to check it opens, then try again.`;
}

const CLOSING = "Juno is closing, so the PDF was not made. Open Juno and try again.";

export interface OfficeConverter {
	word: (inputPath: string, outputPath: string) => Promise<void>;
	powerpoint: (inputPath: string, outputPath: string) => Promise<void>;
	/** Whether a conversion is running or waiting. */
	busy: () => boolean;
	/** Stops the conversion that is running, ends its program, and refuses every later one. For a Juno that quits. */
	close: () => Promise<void>;
}

export function createOfficeConverter(host: OfficeHost): OfficeConverter {
	let queue: Promise<unknown> = Promise.resolve();
	let pending = 0;
	let closing = false;
	let quit = () => undefined as void;
	const quitting = new Promise<void>((resolve) => {
		quit = resolve;
	});

	/**
	 * The program reads a copy with a name no other file has, so a window named
	 * after it is known to be Juno's and any other is known not to be.
	 */
	async function convert(app: OfficeApp, inputPath: string, outputPath: string, onSaved: () => void): Promise<void> {
		if (closing) throw new Error(CLOSING);
		const folder = await mkdtemp(join(tmpdir(), "juno-convert-"));
		try {
			const ownName = `juno-${randomBytes(8).toString("hex")}`;
			const copy = join(folder, `${ownName}${extname(inputPath)}`);
			await copyFile(inputPath, copy).catch(() => {
				throw new Error(failed(app));
			});
			await runScript(app, copy, outputPath, ownName, host, quitting, onSaved);
		} finally {
			// A program left running for its person's sake still holds the copy open.
			await rm(folder, { recursive: true, force: true }).catch(() => undefined);
		}
	}

	/**
	 * Runs one conversion after the ones already asked for, whatever became of
	 * them. Whoever asked is answered as soon as the PDF is written. The run
	 * itself goes on until the program has quit, and the next one, a quitting
	 * Juno and `busy` all wait for that.
	 */
	function inTurn(app: OfficeApp, inputPath: string, outputPath: string): Promise<void> {
		pending += 1;
		let saved = () => undefined as void;
		const written = new Promise<void>((resolve) => {
			saved = resolve;
		});
		const work = () =>
			convert(app, inputPath, outputPath, saved).finally(() => {
				pending -= 1;
			});
		const next = queue.then(work, work);
		queue = next.catch(() => undefined);
		return Promise.race([written, next]);
	}

	return {
		word: (inputPath, outputPath) => inTurn(WORD, inputPath, outputPath),
		powerpoint: (inputPath, outputPath) => inTurn(POWERPOINT, inputPath, outputPath),
		busy: () => pending > 0,
		close: async () => {
			closing = true;
			quit();
			await queue;
		},
	};
}

const converter = createOfficeConverter(windowsHost);

/** Converts one file to PDF through Word. Throws a sentence when Word fails or takes too long. */
export function convertWithWord(inputPath: string, outputPath: string): Promise<void> {
	return converter.word(inputPath, outputPath);
}

/** Converts one deck to PDF through PowerPoint. Throws a sentence when PowerPoint fails or takes too long. */
export function convertWithPowerPoint(inputPath: string, outputPath: string): Promise<void> {
	return converter.powerpoint(inputPath, outputPath);
}

/** Whether Juno would leave a Word or PowerPoint behind by quitting now. */
export function officeIsConverting(): boolean {
	return converter.busy();
}

/** Stops the conversion that is running and ends the program it started. Called once, when Juno quits. */
export function stopConverting(): Promise<void> {
	return converter.close();
}
