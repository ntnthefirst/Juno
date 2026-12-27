/**
 * Which Word or PowerPoint Juno may end, and ending it (decision 105).
 *
 * A program started through COM is not a child of the script that asked for
 * it, so stopping the script leaves it running, hidden. Ending it by its name,
 * or by "it was not there a minute ago", can end one that is somebody's: an
 * unsaved letter is worth more than a stuck process. So there are two
 * questions, and a no to either leaves the program alone.
 *
 * - **Is it the process Juno started?** The conversion script asks the program
 *   itself which process it is, before it opens a file. Windows gives an id to
 *   another process once the first is gone, so the image, the start time and
 *   the `/Automation` COM starts it with have to match too.
 * - **Is anything in it somebody else's?** Windows hands a document a person
 *   double clicks to a Word that is already running, the hidden one included.
 *   Its frame is then named after their document. A stuck Word has only empty
 *   frames, the frame of Juno's own copy, and dialogs.
 *
 * No Electron import, and the rule is a plain function, so it is tested
 * without starting anything.
 */
import { execFile } from "node:child_process";

/** What the conversion script reports about the program it started. */
export interface StartedOffice {
	pid: number;
	/** When the process started, in .NET ticks (UTC). A string, because it is larger than a number holds exactly. */
	start: string;
	/** What a frame with no document in it is called, "Word" or "PowerPoint". */
	title: string;
}

export interface OfficeWindow {
	className: string;
	title: string;
	visible: boolean;
}

/** What Windows says about a process now. */
export interface SeenProcess {
	image: string;
	start: string;
	commandLine: string;
	windows: OfficeWindow[];
}

/** One look at a process, holding on to it so its id cannot become another's before the answer. */
export interface Inspection {
	seen: SeenProcess;
	end: () => Promise<void>;
	leave: () => void;
}

/** What tells one program's processes and windows apart from another's. */
export interface OfficeImage {
	image: string;
	/** The windows a document is shown in. */
	frames: readonly string[];
}

/** Windows that only ask something. One is what a stuck program is usually stuck on. */
const DIALOGS: readonly string[] = ["#32770", "bosa_sdm_msword", "NUIDialog"];

const STARTED = /^JUNO-STARTED\t(\d+)\t(\d+)\t([A-Za-z0-9+/=]*)\s*$/m;

/** Reads the script's report. Null until a whole line of it has arrived, and for anything else. */
export function readStarted(output: string): StartedOffice | null {
	const whole = output.slice(0, output.lastIndexOf("\n") + 1);
	const match = STARTED.exec(whole);
	if (!match) return null;
	const pid = Number(match[1]);
	if (!Number.isSafeInteger(pid) || pid <= 0) return null;
	return { pid, start: match[2]!, title: Buffer.from(match[3]!, "base64").toString("utf8") };
}

/**
 * Whether Juno may end this process. `ownName` is the name of the copy Juno
 * asked the program to open, which no other file has. Anything it does not
 * recognise is a no.
 */
export function mayEnd(started: StartedOffice, seen: SeenProcess, app: OfficeImage, ownName: string): boolean {
	if (seen.image.toLowerCase() !== app.image.toLowerCase()) return false;
	if (seen.start !== started.start) return false;
	if (!/(^|\s)[/-]automation(\s|$)/i.test(seen.commandLine)) return false;
	return seen.windows.every((window) => {
		// A window that stopped answering can be hidden by Windows, so a frame's
		// title counts whether or not it is on screen.
		if (app.frames.includes(window.className)) {
			return window.title === "" || window.title === started.title || window.title.startsWith(ownName);
		}
		return !window.visible || DIALOGS.includes(window.className);
	});
}

/**
 * Looks at one process and says what it found, as base64 so no code page
 * touches a title, then waits for a line on its input. It ends the process on
 * "end" and on nothing else. It holds the process open from the look to the
 * answer, which is what keeps Windows from reusing the id in between.
 */
export const INSPECT_SCRIPT = [
	"$ErrorActionPreference = 'Stop'",
	"$id = [int]$env:JUNO_OFFICE_PID",
	"$p = [System.Diagnostics.Process]::GetProcessById($id)",
	"[void]$p.Handle",
	"Add-Type -TypeDefinition @'",
	"using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;",
	"public class JunoWindow { public string className; public string title; public bool visible; }",
	"public static class JunoWindows {",
	"  delegate bool Each(IntPtr window, IntPtr extra);",
	'  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr extra);',
	'  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint id);',
	'  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);',
	'  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);',
	// Unlike GetWindowText this never sends the window a message, so a program that hangs cannot hang it.
	'  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int InternalGetWindowText(IntPtr window, StringBuilder text, int size);',
	"  public static List<JunoWindow> Of(uint wanted) {",
	"    var found = new List<JunoWindow>();",
	"    bool all = EnumWindows((window, extra) => {",
	"      uint id; GetWindowThreadProcessId(window, out id);",
	"      if (id == wanted) {",
	"        var name = new StringBuilder(256); var title = new StringBuilder(1024);",
	"        GetClassName(window, name, 256); InternalGetWindowText(window, title, 1024);",
	"        found.Add(new JunoWindow { className = name.ToString(), title = title.ToString(), visible = IsWindowVisible(window) });",
	"      }",
	"      return true;",
	"    }, IntPtr.Zero);",
	'    if (!all) throw new InvalidOperationException("The windows could not be listed.");',
	"    return found;",
	"  }",
	"}",
	"'@",
	"$command = [string](Get-CimInstance Win32_Process -Filter ('ProcessId=' + $id)).CommandLine",
	"$seen = @{ image = $p.ProcessName + '.exe'; start = [string]$p.StartTime.ToUniversalTime().Ticks; commandLine = $command; windows = @([JunoWindows]::Of($id)) }",
	"$json = ConvertTo-Json -InputObject $seen -Depth 4 -Compress",
	"[Console]::Out.WriteLine('JUNO-SEEN ' + [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json)))",
	"[Console]::Out.Flush()",
	"if ([Console]::In.ReadLine() -eq 'end' -and -not $p.HasExited) { $p.Kill(); [void]$p.WaitForExit(5000) }",
].join("\n");

/** Reads what the look found. Null when any part is missing, which leaves the process alone. */
export function readSeen(output: string): SeenProcess | null {
	const match = /^JUNO-SEEN ([A-Za-z0-9+/=]+)\r?\n/m.exec(output);
	if (!match) return null;
	try {
		const value = JSON.parse(Buffer.from(match[1]!, "base64").toString("utf8")) as Partial<SeenProcess>;
		if (typeof value.image !== "string" || typeof value.start !== "string" || typeof value.commandLine !== "string") return null;
		if (!Array.isArray(value.windows)) return null;
		const windows = value.windows as Partial<OfficeWindow>[];
		const known = windows.every(
			(window) => typeof window.className === "string" && typeof window.title === "string" && typeof window.visible === "boolean",
		);
		return known ? (value as SeenProcess) : null;
	} catch {
		return null;
	}
}

/** Looks at a process. Null when it is gone or cannot be read, and then nothing is ended. */
export function inspectProcess(pid: number): Promise<Inspection | null> {
	return new Promise((resolve) => {
		let output = "";
		let answered = false;
		const child = execFile(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", INSPECT_SCRIPT],
			{ env: { ...process.env, JUNO_OFFICE_PID: String(pid) }, timeout: 20_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
			() => {
				if (!answered) resolve(null);
				answered = true;
			},
		);
		const closed = new Promise<void>((done) => child.once("close", () => done()));
		// The look can end before it is answered, and a pipe that closed is no reason to fail.
		child.stdin?.on("error", () => undefined);
		child.stdout?.on("data", (chunk: Buffer | string) => {
			if (answered) return;
			output += String(chunk);
			if (!/^JUNO-SEEN [^\n]*\n/m.test(output)) return;
			answered = true;
			const seen = readSeen(output);
			if (!seen) {
				child.stdin?.end("leave\n");
				resolve(null);
				return;
			}
			resolve({
				seen,
				end: () => {
					child.stdin?.end("end\n");
					return closed;
				},
				leave: () => {
					child.stdin?.end("leave\n");
				},
			});
		});
	});
}

/** Whether an id is in use at all. Cheap, and says nothing about whose it is. */
export function processExists(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// Refused is still there.
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}
