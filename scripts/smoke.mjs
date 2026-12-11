/**
 * Launches the real application against a throwaway user-data directory, waits
 * for the window to paint, and fails on any renderer error, main-process throw,
 * or a window that never loads.
 *
 * A clean typecheck proves none of this. The custom scheme, the preload bridge
 * and the database only exist at runtime.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import electron from "electron";

const userData = mkdtempSync(join(tmpdir(), "juno-smoke-"));
// The demo run walks seventeen screens in two themes, the setup window and the
// walkthrough after it, both template editors, every page of the settings
// window in two themes plus the search, and it sends real MCP requests to the
// listener, and presses the keyboard shortcuts. Each capture also waits for a
// composited frame first, which is what stops the screenshots being one step
// stale. Fifteen minutes is the headroom that leaves on a machine that is also
// doing other things: the walk took about twelve when this was written, and
// had outgrown a limit of eight. A run that takes longer than this is stuck
// rather than slow. JUNO_SMOKE_MINUTES raises it for a run on a machine that
// is busy with something else, without changing what counts as stuck here.
const TIMEOUT_MS = Math.max(15, Number(process.env.JUNO_SMOKE_MINUTES) || 15) * 60_000;

// With JUNO_SMOKE_EXE set, the packaged executable is launched instead of the
// source tree. That is the only run that sees the files electron-builder left
// out: a runtime dependency filtered out of the package passes everything else.
const packagedExe = process.env.JUNO_SMOKE_EXE;

// The windows stand past the edge of the screen (electron/main/smoke-quiet.ts),
// so the run does not get in the way of whoever is using the machine. Chromium
// stops drawing a window it finds nobody can see, which would leave every
// screenshot one that was taken earlier, so it is told not to look.
const quiet = process.env.JUNO_SMOKE_FRONT
	? []
	: [
			"--disable-features=CalculateNativeWinOcclusion",
			"--disable-backgrounding-occluded-windows",
			"--disable-renderer-backgrounding",
		];

const child = spawn(
	packagedExe ?? electron,
	[...(packagedExe ? [] : ["."]), "--user-data-dir=" + userData, "--no-sandbox", ...quiet],
	{
		env: {
			...process.env,
			JUNO_SMOKE: "1",
			JUNO_SMOKE_SHOT: process.env.JUNO_SMOKE_SHOT ?? join(process.cwd(), ".smoke"),
			ELECTRON_ENABLE_LOGGING: "1",
		},
		stdio: ["ignore", "pipe", "pipe"],
	},
);

let stdout = "";
let stderr = "";
child.stdout.on("data", (d) => {
	stdout += d;
	process.stdout.write(d);
});
child.stderr.on("data", (d) => {
	stderr += d;
	process.stderr.write(d);
});

const timer = setTimeout(() => {
	console.error(`\nSmoke failed: no SMOKE_READY within ${TIMEOUT_MS / 1000}s.`);
	child.kill();
	finish(1);
}, TIMEOUT_MS);

child.on("exit", (code) => {
	clearTimeout(timer);

	const ready = stdout.includes("SMOKE_READY");
	// pdf.js tries to load the canvas it can draw with, which the package
	// leaves out on purpose (electron-builder.yml), says so once, and reads
	// text without it. That one line is expected from a packaged build.
	const expected = /Cannot load "@napi-rs\/canvas" package: "Error: Cannot find module '@napi-rs\/canvas'/;
	const meaningful = (text) =>
		text
			.split("\n")
			.filter((line) => !expected.test(line))
			.join("\n");
	const out = meaningful(stdout);
	const err = meaningful(stderr);
	// Electron writes a lot of benign noise to stderr on Windows. Only these
	// matter, and each one means the application is actually broken.
	const fatal = [
		/renderer: /,
		/Uncaught/,
		/ERR_FILE_NOT_FOUND/,
		/Refused to (load|execute|connect)/i,
		/Failed to load resource/i,
		/is not defined/,
		/Cannot find module/,
	].filter((re) => re.test(err) || re.test(out));

	if (!ready) {
		console.error("\nSmoke failed: the window never finished loading.");
		return finish(1);
	}
	if (fatal.length > 0) {
		console.error("\nSmoke failed: " + fatal.map(String).join(", "));
		return finish(1);
	}
	if (code !== 0 && code !== null) {
		console.error(`\nSmoke failed: the app exited with code ${code}.`);
		return finish(1);
	}

	reportStaleShots();
	console.log("\nSmoke passed: the app booted, migrated and painted.");
	finish(0);
});

/**
 * Says how many screenshots came out identical, and does not fail the run for
 * it.
 *
 * `capturePage` returns whatever the compositor last produced. A window that is
 * not composited, because the display is off or the session is locked, writes a
 * folder where whole stretches of images are the same picture, each under a
 * different name, and every one of them looks plausible on its own. That is a set of screenshots nobody should read
 * as evidence, and until this line existed nothing said which kind of run had
 * just happened.
 *
 * It is a warning rather than a failure because the cause is the state of the
 * desktop, not the state of the code, and a check that fails because a screen
 * went to sleep is a check people learn to ignore.
 */
function reportStaleShots() {
	const dir = process.env.JUNO_SMOKE_SHOT ?? join(process.cwd(), ".smoke");
	let files;
	try {
		files = readdirSync(dir).filter((name) => name.endsWith(".png"));
	} catch {
		return;
	}
	if (files.length === 0) return;

	const seen = new Set();
	const repeats = [];
	for (const name of files) {
		const hash = createHash("sha256").update(readFileSync(join(dir, name))).digest("hex");
		if (seen.has(hash)) repeats.push(name);
		else seen.add(hash);
	}

	if (repeats.length === 0) {
		console.log(`Screenshots: ${files.length}, all different.`);
		return;
	}
	console.log(
		`Screenshots: ${files.length}, of which ${repeats.length} repeat an earlier image. ` +
			"Two captures of one screen in one state are the same, and so are captures of " +
			"a window that was not being composited. Look at which ones repeat before " +
			"reading them: " +
			repeats.join(", "),
	);
}

function finish(code) {
	try {
		rmSync(userData, { recursive: true, force: true });
	} catch {
		// A locked SQLite file on Windows is not a reason to fail the run.
	}
	process.exit(code);
}
