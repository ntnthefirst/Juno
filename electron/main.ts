/**
 * Entry point. Order matters more than usual here, so it is spelled out.
 *
 * 1. Scheme privileges, before ready. Electron ignores them afterwards.
 * 2. Single instance. Two processes on one SQLite file is corruption waiting.
 * 3. Database open and migrate, before anything can read it.
 * 4. Lock started, before IPC, so the guard has real state to consult.
 * 5. IPC registered, guard first.
 * 6. Window last, so it never paints against a half-built backend.
 */
import { app, dialog, globalShortcut, Menu, nativeImage, nativeTheme, powerSaveBlocker, shell } from "electron";
import { join } from "node:path";
import { closeDb, getConnection, openDb } from "./main/db";
import { runMigrations } from "./main/db/migrate";
import {
	backupsDir,
	databasePath,
	documentsDir,
	mailDir,
	outboxFilesDir,
	projectsDir,
	userDataDir,
} from "./main/db/paths";
import { safeStorageCredentialStore } from "./main/credential-store";
import { registerAllIpc } from "./main/ipc";
import { applyStoredTheme } from "./main/ipc/settings";
import { configureSpelling } from "./main/services/mail-writing";
import {
	addWord,
	installDictionaries,
	removeWord,
	useSettings as useSpellingSettings,
	watchRightClicks,
	words as spellingWords,
} from "./main/spelling";
import * as agentAudit from "./main/services/agent-audit";
import { configureClaudeDesktop } from "./main/services/claude-desktop";
import { serverStatus, startAgentSurface, startAutomationScheduler, stopAgentSurface } from "./main/mcp";
import { registerAppScheme, registerAppSchemePrivileges } from "./main/scheme";
import { configureBackups, createBeforeMigrations, setCloseHook } from "./main/services/backup";
import { configureDocuments, printForeignPage, printPdf } from "./main/services/document-pdf";
import { configureMailDocuments } from "./main/services/mail-document";
import { configureConversion } from "./main/services/document-convert";
import { configureAgentPictures } from "./main/services/agent-pictures";
import { rasterise } from "./main/services/picture-raster";
import * as documentWorking from "./main/services/document-working";
import { configureWorkingCopies } from "./main/services/document-working";
import { configurePreview, forgetPreviews, tidyPreviewCache } from "./main/services/file-preview";
import { configureOfficePreview } from "./main/services/office-preview";
import { configurePreviewCache } from "./main/services/preview-cache";
import { convertWithPowerPoint, convertWithWord, officeIsConverting, powerpointInstalled, stopConverting, wordInstalled } from "./main/services/word-convert";
import { configureDocumentStorage } from "./main/services/documents";
import { apply as applyDocumentsFolder, configureDocumentsFolder } from "./main/services/documents-folder";
import { configurePageImages } from "./main/services/page-images";
import { configureClipboard, memoryClipboard } from "./main/services/clipboard";
import { systemClipboard } from "./main/services/clipboard-system";
import { configureOutboxFiles, prune as pruneOutboxFiles } from "./main/services/mail-outbox-files";
import { configureProjectStorage } from "./main/services/project-storage";
import * as projectRunner from "./main/services/project-runner";
import * as notifications from "./main/services/notifications";
import { ensureRemindersSeeded } from "./main/services/reminders-derive";
import * as lock from "./main/services/lock";
import * as documentActions from "./main/services/document-actions";
import { configureCredentialStore } from "./main/services/mail-credentials";
import { configureMicrosoftSignIn } from "./main/services/mail-sign-in";
import { openImapWriter } from "./main/services/mail-imap-write";
import { openImapSource } from "./main/services/mail-imap";
import { configureMailboxSource } from "./main/services/mail-source";
import { configureMailboxWriter } from "./main/services/mail-writer";
import * as mailSend from "./main/services/mail-send";
import { imapSentAppender, smtpTransport } from "./main/services/mail-smtp";
import * as mailActions from "./main/services/mail-actions";
import * as mailFolders from "./main/services/mail-folders";
import * as mailRules from "./main/services/mail-rules";
import * as mailSync from "./main/services/mail-sync";
import * as calendarSubscriptions from "./main/services/calendar-subscriptions";
import { ensureMailBlocksSeeded } from "./main/services/mail-blocks";
import { adoptRecordValues, create as createSavedDesign, ensureMailTemplatesSeeded } from "./main/services/mail-templates";
import { configureMailTransport } from "./main/services/mail-transport";
import { configureMailThreads } from "./main/services/mail-threads";
import { convertNotesToPages } from "./main/services/notes-to-pages";
import { ensureSeeded } from "./main/services/seed";
import * as settings from "./main/services/settings";
import { configureBackground, launchedHidden, runsInBackground, syncBackground } from "./main/background";
import { installNotifications } from "./main/notifications";
import * as desktop from "./main/services/desktop";
import { badgeCount, desktopPorts, isWindows, releaseDesktop, startBadge, syncBadge, trayExists } from "./main/tray";
import { focusMainWindow, getMainWindow, onMainWindowCreated, openMainWindow } from "./main/windows";
import { applyDevDockIcon, followSystemTheme, installSessionPolicy } from "./main/windows/chrome";
import { closeSplash, showSplash, splashStep } from "./main/windows/splash";
import { installOnQuit, startUpdates } from "./main/services/updates";
import { devDataDir } from "./main/dev-data";

const isDev = Boolean(process.env.JUNO_DEV);

/** When the boot reached each stage, on this process's clock. Read by the smoke run's timings. */
const bootMarks = { ready: 0, windowCreated: 0, readyToShow: null as number | null };

// A development run never touches installed data. Set before anything reads a
// path, because app.getPath("userData") is resolved on first use and cached.
if (isDev) app.setPath("userData", devDataDir());

// Windows names a toast after this identity and sends a press on one of its
// buttons back through it. It has to match the id the installer gives the Start
// menu shortcut, or a toast is labelled with the raw id and its buttons have
// nowhere to arrive. A development run keeps to itself so the two never mix.
if (process.platform === "win32") {
	app.setAppUserModelId(isDev ? process.execPath : "be.digistra.juno");
	app.setToastActivatorCLSID("{45d8f049-2782-4b30-8e40-adbb6dca64f3}");
}

registerAppSchemePrivileges();

if (!app.requestSingleInstanceLock()) {
	app.quit();
} else {
	// One main window, and a second launch focuses it rather than opening one.
	// windows/index.ts is what actually holds that rule.
	// With no window up (a background start), a second launch opens one.
	app.on("second-instance", () => openMainWindow(isDev));

	app.whenReady().then(async () => {
		bootMarks.ready = performance.now();
		// Before the first window, so the splash is the first thing carrying the
		// right icon rather than the second.
		applyDevDockIcon();

		// A smoke run works out of sight, unless it is asked to be in front.
		if (process.env.JUNO_SMOKE && !process.env.JUNO_SMOKE_FRONT) {
			(await import("./main/smoke-quiet")).keepWindowsOutOfSight();
		}

		// Up before any of the slow work, and down when the window can paint.
		// A smoke run has nobody watching and an always-on-top window would sit
		// over the screenshots it takes. A start at login shows nothing at all.
		// Paths are injected here rather than read inside each service, so no
		// service has to import `electron` and every one stays testable in plain
		// Node.
		settings.configureSettings(userDataDir());
		// Before the first page exists, so every right click is seen, and before a
		// language is set, so Chromium finds the shipped dictionaries and fetches none.
		installDictionaries();
		watchRightClicks();
		configureSpelling({ apply: useSpellingSettings, words: spellingWords, addWord, removeWord });
		useSpellingSettings(await settings.getMailWriting());
		// Before the splash and the first window, so both open in the chosen theme.
		await applyStoredTheme();
		followSystemTheme();
		const hidden = await launchedHidden();
		if (!process.env.JUNO_SMOKE && !hidden) showSplash();
		configureBackups({ directory: backupsDir(), databaseFile: databasePath() });
		// The folder new documents go to is the owner's to choose, and an unusable
		// one falls back to the default. Page pictures stay under the default.
		configurePageImages(documentsDir());
		// A smoke run copies and pastes, and must not overwrite what the person running it has copied.
		configureClipboard(process.env.JUNO_SMOKE ? memoryClipboard() : systemClipboard);
		configureDocumentsFolder({
			defaultDirectory: documentsDir(),
			apply: (directory) => {
				configureDocuments(directory);
				configureDocumentStorage(directory);
			},
		});
		await applyDocumentsFolder();
		// The three things a file explorer needs Electron for, handed in so the
		// services stay testable in plain Node (decisions 75 to 77): opening a
		// working copy, a thumbnail Windows draws, and a printer and Word for PDF.
		configureWorkingCopies({ openPath: (path) => shell.openPath(path) });
		configurePreview({
			thumbnail: async (path) => {
				const image = await nativeImage.createThumbnailFromPath(path, { width: 512, height: 512 });
				return image.isEmpty() ? null : image.toPNG();
			},
		});
		configureConversion({
			printHtml: ({ title, bodyHtml }) => printPdf({ title, bodyHtml, isSpecimen: false }),
			wordAvailable: wordInstalled,
			convertWithWord,
			powerpointAvailable: powerpointInstalled,
			convertWithPowerPoint,
		});
		// A mail is kept as a document by printing it in a window that fetches nothing (decision 88).
		configureMailDocuments({ printPage: printForeignPage });
		// An agent looks at a picture or a page through a window nobody sees (decision 87).
		configureAgentPictures({ rasterise });
		// A Word file or a deck is previewed as the PDF its own program makes,
		// kept under the data folder (decision 83). A smoke run starts no Office
		// program unless asked to, so it is the same run on every machine.
		configurePreviewCache({ directory: join(userDataDir(), "preview-cache") });
		const officeInPreviews = !process.env.JUNO_SMOKE || process.env.JUNO_SMOKE_OFFICE === "1";
		configureOfficePreview({
			wordAvailable: officeInPreviews ? wordInstalled : async () => false,
			powerpointAvailable: officeInPreviews ? powerpointInstalled : async () => false,
			convertWithWord,
			convertWithPowerPoint,
		});
		configureProjectStorage(projectsDir());
		configureMailThreads(mailDir());
		configureOutboxFiles(outboxFilesDir());
		// Sync never starts while locked and stops at the next step when the lock
		// comes on, per decision 15.
		// The mailbox rules run on the mail a sync has just pulled into the inbox,
		// and only while unlocked (decision 64).
		mailSync.configureMailSync({
			mailDir: mailDir(),
			isPaused: () => lock.isLocked(),
			afterInbox: (accountId, db) => mailRules.runForAccount(accountId, db, { isPaused: () => lock.isLocked() }),
			// A new mailbox gets its Drafts, Sent and Trash, and a message read while
			// the server was out of reach is marked read there now.
			afterPass: async (accountId, db) => {
				await mailFolders.ensureStandardFolders(accountId, db).catch(() => undefined);
				return mailActions.pushPendingSeen(accountId, db);
			},
		});
		configureMailboxSource(openImapSource);
		configureMailboxWriter(openImapWriter);
		configureMailTransport(smtpTransport, imapSentAppender);
		// The sender pauses with the lock too, and renders a PDF for an attached
		// document through the same path a Documents tab uses.
		mailSend.configureMailSend({
			isPaused: () => lock.isLocked(),
			renderDocumentPdf: async (id) => (await documentActions.renderPdf(id)).pdfPath,
			onSent: (accountId) => {
				void mailSync.syncAccount(accountId).catch(() => undefined);
			},
		});
		// safeStorage is usable now that the app is ready, and not before.
		configureCredentialStore(safeStorageCredentialStore);
		// Microsoft sign-in opens the system browser, never a window of Juno's.
		configureMicrosoftSignIn({ openExternal: (url) => shell.openExternal(url) });

		splashStep("Opening the database");
		const db = openDb(databasePath());

		splashStep("Applying migrations");
		// A copy first, and no migration if it cannot be made. A failure here would
		// otherwise be an unhandled rejection behind a splash that never closes, so
		// the owner is told what happened and the app exits.
		let migrations: ReturnType<typeof runMigrations>;
		try {
			await createBeforeMigrations(getConnection());
			migrations = runMigrations(getConnection());
		} catch (cause) {
			closeSplash();
			const reason = cause instanceof Error ? cause.message : String(cause);
			dialog.showErrorBox("Juno could not start", reason);
			app.exit(1);
			return;
		}
		if (migrations.applied.length > 0) {
			console.log(`Applied ${migrations.applied.length} migration(s):`, migrations.applied);
		}
		// The preview PDFs of versions deleted while Juno was not looking go now.
		try {
			tidyPreviewCache(db);
		} catch {
			// A cache that cannot be tidied is pruned again at the next write.
		}

		// Reference data is seeded before the window exists, so the first screen is
		// never a set of empty dropdowns. Idempotent, so this is cheap on every
		// launch after the first.
		splashStep("Preparing reference data");
		const seeded = await ensureSeeded(db);
		if (seeded.setsCreated || seeded.itemsCreated || seeded.itemsUpdated) {
			console.log(
				`Seed v${seeded.fromVersion} -> v${seeded.toVersion}: ` +
					`${seeded.setsCreated} set(s), ${seeded.itemsCreated} new item(s), ` +
					`${seeded.itemsUpdated} updated`,
			);
		}

		const mailTemplateSeed = await ensureMailTemplatesSeeded(db);
		if (mailTemplateSeed.created || mailTemplateSeed.updated) {
			console.log(`Mail templates: ${mailTemplateSeed.created} created, ${mailTemplateSeed.updated} updated`);
		}
		// After the seed, so a first install's example is checked too, and
		// before any window, so nothing renders a template still reading records.
		const adopted = await adoptRecordValues(db);
		if (adopted.converted) console.log(`Mail templates: ${adopted.converted} given inputs for record values`);

		const blockSeed = await ensureMailBlocksSeeded(db);
		if (blockSeed.created) console.log(`Intros and outros: ${blockSeed.created} created`);

		const reminderSeed = await ensureRemindersSeeded(db);
		if (reminderSeed.created) {
			console.log(`Reminders: ${reminderSeed.created} created`);
		}

		// Notes are no longer a place (decision 91): each one becomes a page.
		const notesConverted = await convertNotesToPages(db);
		if (notesConverted.converted) console.log(`Notes: ${notesConverted.converted} turned into pages`);

		// Housekeeping on the log, not on data anything is built from. A failure
		// here is a launch with a longer log, not a broken one, so it never stops
		// boot.
		try {
			const purged = agentAudit.purgeOldEvents(db);
			if (purged > 0) {
				console.log(`Audit log: ${purged} row(s) purged`);
			}
		} catch (cause) {
			console.error("Audit log purge failed:", cause instanceof Error ? cause.message : cause);
		}

		// Copies of files that went with a sent message, or with a draft that is
		// gone. The same kind of housekeeping, and it never stops boot either.
		try {
			pruneOutboxFiles(db);
		} catch (cause) {
			console.error("Outbox file cleanup failed:", cause instanceof Error ? cause.message : cause);
		}

		// Restoring a backup replaces the live file, which cannot happen while the
		// connection holds it open. The service asks for the close rather than
		// importing app lifecycle code itself.
		setCloseHook(() => closeDb());

		lock.start(await settings.getLock());
		// A preview address handed out before a lock must not answer after it:
		// the window dropped what it showed, and the file is read again on unlock.
		lock.onChange((state) => {
			if (state.locked) forgetPreviews();
		});

		splashStep("Starting services");
		registerAllIpc();

		// Writing Juno into the agent clients on this machine needs the address
		// the settings screen shows, so it is given the same answer rather than
		// working it out a second time.
		// Claude Desktop takes an extension rather than an address. The bridge
		// inside it is compiled beside the main process, and the icon ships in
		// the package for this alone.
		configureClaudeDesktop({
			status: () => serverStatus(),
			version: app.getVersion(),
			bridgePath: join(__dirname, "bridge", "claude-desktop.js"),
			iconPath: join(app.getAppPath(), "build", "icon.png"),
			outDir: join(userDataDir(), "agent"),
			open: (path) => shell.openPath(path),
		});

		// The agent surface comes up after IPC, because the gate it enforces is
		// answered over IPC, and after the lock, because every tool checks it. A
		// development run listens on its own port, so it can be open beside the
		// installed one, and a smoke run lets the system choose.
		await startAgentSurface({
			userDataDir: userDataDir(),
			defaultPort: app.isPackaged ? 5866 : 5867,
			version: app.getVersion(),
			ephemeralPort: Boolean(process.env.JUNO_SMOKE),
			onBackgroundChange: () => syncBackground(),
		});
		configureBackground(isDev);
		// The tray, the taskbar badge and the global shortcut are Windows only, and
		// the ports say so rather than each caller checking.
		desktop.configure(
			desktopPorts(isDev, async () => {
				await syncBackground();
				await syncBadge();
			}),
		);
		await syncBackground();
		installNotifications(isDev);
		startBadge();
		onMainWindowCreated((created) => created.once("ready-to-show", () => void syncBadge()));
		// An edit saved in another app comes back as a version when the person
		// returns to Juno (decision 75). Not while locked, and not more than once
		// every few seconds however often focus comes and goes.
		let lastEditCheck = 0;
		onMainWindowCreated((created) =>
			created.on("focus", () => {
				if (lock.isLocked() || Date.now() - lastEditCheck < 3000) return;
				lastEditCheck = Date.now();
				void documentWorking.checkAll().catch(() => undefined);
			}),
		);
		await desktop.applyShortcut();

		// In development only the mail host is served; the window comes from Vite.
		registerAppScheme(isDev ? null : join(app.getAppPath(), "dist"));

		// Installed on the session, so it covers the settings window too. It has
		// to happen before the first window loads anything.
		installSessionPolicy(isDev);

		const window = hidden ? null : openMainWindow(isDev);
		bootMarks.windowCreated = performance.now();
		window?.once("ready-to-show", () => {
			bootMarks.readyToShow = performance.now();
		});
		// Not on create: a window that exists but has not painted is a grey
		// rectangle, which is the exact gap the splash is covering.
		window?.once("ready-to-show", () => closeSplash());

		// One summary a day, never one per reminder. See services/notifications.ts.
		if (!process.env.JUNO_SMOKE) {
			notifications.start();
			mailSync.startScheduler();
			// Calendar subscriptions: once shortly after launch, then each on its
			// own interval, and never while locked.
			calendarSubscriptions.startScheduler(() => lock.isLocked());
			mailSend.startScheduler();
			// An automation is exactly the unattended case the lock pauses, so
			// the scheduler asks before every tick.
			startAutomationScheduler(() => lock.isLocked());
		}

		// Outside the smoke guard, and with no isDev check, because it decides
		// both for itself. An unpackaged run has no release to compare against,
		// so it loads the stored preference for the settings window to draw and
		// schedules nothing.
		void startUpdates();

		// Lets `npm run smoke` prove the real application boots, paints and reaches
		// its database, rather than proving only that it compiles.
		if (process.env.JUNO_SMOKE && window) {
			// The walk looks at the sheet on show, never at the modes kept behind it.
			const { lookOnlyAtWhatIsShown } = await import("./main/smoke-shown");
			lookOnlyAtWhatIsShown(window.webContents);
			// Electron 41 passes a single event object here. The old positional
			// signature still fires but logs a deprecation warning on every message.
			window.webContents.on("console-message", (event) => {
				if (event.level === "warning" || event.level === "error") {
					console.error(`renderer: ${event.message}`);
				}
			});
			window.webContents.once("did-finish-load", () => {
				setTimeout(() => {
					void (async () => {
						// Drives the real preload bridge, so this exercises IPC, the services
						// and the database exactly as a person clicking would. Verifying the
						// interface against a mock would prove nothing about any of them.

						// The line Juno says when it starts, with the address and the button
						// that copies it. It stays up for a few seconds only, so it is looked
						// for first, before anything slow.
						const startupNotice = (await window.webContents.executeJavaScript(
							`new Promise(async (resolve) => {
								for (let i = 0; i < 30; i++) {
									const toast = document.querySelector("[data-toast]");
									if (toast && toast.textContent.includes("MCP server enabled on http://127.0.0.1:")) {
										return resolve(toast.textContent);
									}
									await new Promise((r) => setTimeout(r, 200));
								}
								resolve("");
							})`,
						)) as string;
						if (!startupNotice.includes("Copy URL")) {
							throw new Error(`Smoke: Juno did not say where the agent server listens: "${startupNotice}"`);
						}
						console.log(`SMOKE_DEMO startup notice=${startupNotice}`);
						if (process.env.JUNO_SMOKE_SHOT) {
							const { mkdirSync, writeFileSync } = await import("node:fs");
							const { join: joinPath } = await import("node:path");
							mkdirSync(process.env.JUNO_SMOKE_SHOT, { recursive: true });
							writeFileSync(
								joinPath(process.env.JUNO_SMOKE_SHOT, "mcp-notice.png"),
								(await window.webContents.capturePage()).toPNG(),
							);
						}

						// JUNO_SMOKE_PERF=1: the timings a person would feel, on a business of
						// a realistic size, printed as SMOKE_PERF lines. See main/smoke-perf.ts.
						if (process.env.JUNO_SMOKE_PERF) {
							const { runPerfProbe } = await import("./main/smoke-perf");
							try {
								await runPerfProbe(window, bootMarks);
							} catch (error) {
								// Out at once with the reason, rather than waiting out the timeout.
								console.error(`Smoke: ${error instanceof Error ? error.message : String(error)}`);
								// A beat for the line to reach the pipe before the process goes.
								setTimeout(() => app.exit(1), 300);
								return;
							}
							// The timings are the whole of this run: the walk below expects a
							// first run, which the probe has already answered.
							console.log("SMOKE_READY perf");
							app.quit();
							return;
						}

						if (process.env.JUNO_SMOKE_DEMO) {
							// No server in a smoke run: the sync reads from a mailbox in memory.
							const { openSmokeMailbox, smokeTransport, smokeAppender } =
								await import("./main/smoke-mailbox");
							configureMailboxSource(openSmokeMailbox);
							configureMailTransport(smokeTransport, smokeAppender);

							// A first run with no data is the first thing a new owner sees, so each
							// screen that has an empty state is looked at before anything is seeded:
							// Clients (29:1426) and the others against Empty State (21:572).
							// There is no overview any more: Juno opens in Mail.
							if (process.env.JUNO_SMOKE_SHOT) {
								const { mkdirSync, writeFileSync } = await import("node:fs");
								const { join: joinPath } = await import("node:path");
								mkdirSync(process.env.JUNO_SMOKE_SHOT, { recursive: true });
								const emptyChecks: { name: string; nav: string | null; text: string[] }[] = [
									{ name: "clients", nav: "clients", text: ["No clients yet", "Add client"] },
									{ name: "projects", nav: "projects", text: ["No projects yet"] },
									{ name: "reminders", nav: null, text: [] },
									{ name: "files", nav: "files", text: ["No files yet", "Add files"] },
									{ name: "mail", nav: "mail", text: ["No mail accounts yet"] },
								];
								for (const step of emptyChecks) {
									const reached = await window.webContents.executeJavaScript(
										`(async () => {
											const target = ${JSON.stringify(step.nav)} === null
												? document.querySelector("header button[aria-label=Reminders]")
												: document.querySelector("nav button[data-nav=" + JSON.stringify(${JSON.stringify(step.nav)}) + "]");
											if (!target) return false;
											target.click();
											await new Promise((r) => setTimeout(r, 900));
											// The bell opens a list of what is due, and its foot opens the screen.
											if (${JSON.stringify(step.nav)} === null) {
												const open = [...document.querySelectorAll("[role=dialog][aria-label=Reminders] button")].find((b) => b.textContent.trim() === "Open reminders");
												if (!open) return false;
												open.click();
												await new Promise((r) => setTimeout(r, 900));
											}
											return true;
										})()`,
									);
									if (!reached) throw new Error(`Smoke: no way to reach the empty ${step.name} screen`);
									const shown = (await window.webContents.executeJavaScript(
										`document.querySelector("main[data-shown]")?.textContent ?? ""`,
									)) as string;
									for (const text of step.text) {
										if (!shown.includes(text)) throw new Error(`Smoke: the empty ${step.name} screen does not say "${text}"`);
									}
									for (const theme of ["light", "dark"] as const) {
										nativeTheme.themeSource = theme;
										await window.webContents.executeJavaScript(
											`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
										);
										await window.webContents.executeJavaScript(
											`Promise.race([
												new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))),
												new Promise((r) => setTimeout(() => r(null), 500)),
											])`,
										);
										await new Promise((r) => setTimeout(r, 300));
										writeFileSync(
											joinPath(process.env.JUNO_SMOKE_SHOT, `empty-${step.name}-${theme}.png`),
											(await window.webContents.capturePage()).toPNG(),
										);
									}
								}
								nativeTheme.themeSource = "system";
								await window.webContents.executeJavaScript(
									`document.documentElement.removeAttribute("data-theme"); document.querySelector("nav button[data-nav=mail]")?.click()`,
								);
								console.log("SMOKE_DEMO empty states=ok");
							}

							// A contract printed the way Convert to PDF prints, kept in the walk below.
							const offerPdf = (
								await printPdf({
									title: "Ontwikkelovereenkomst",
									bodyHtml:
										"<h1>Ontwikkelovereenkomst</h1><p>Tussen Juno en obet, voor het ontwerp en de bouw van een website.</p>" +
										"<h2>Artikel 1. Omvang</h2><p>Het ontwerp, de bouw en de oplevering van de site, met drie rondes feedback.</p>" +
										"<h2>Artikel 2. Prijs</h2><p>De prijs is 2 100,00 euro, te betalen bij oplevering.</p>",
									isSpecimen: false,
								})
							).toString("base64");
							// A saved design of the walk's own, the way an install that used mail
						// templates has them: hand-written HTML that asks for three values. No
						// window makes one any more, so it is written by the service. A copy
						// of it is how the walk reaches a canvas that was read from HTML.
						await createSavedDesign({
							name: "Herinnering betaling",
							subject: "Herinnering: {{ document.title }}",
							bodyHtml:
								"<p>Beste {{ document.contact_name }},</p><p>Volgens mijn administratie staat {{ document.title }} nog open. Mogelijk is de betaling al onderweg.</p><p>Met vriendelijke groeten,<br>{{ document.sender_name }}</p>",
							inputs: [
								{ key: "title", label: "Document", kind: "text", required: true },
								{ key: "contact_name", label: "Aanspreking", kind: "text", required: true },
								{ key: "sender_name", label: "Uw naam", kind: "text", required: true },
							],
						});
						const created = (await window.webContents.executeJavaScript(`(async () => {
								const b = window.juno;
								const statuses = await b.reference.getSet("client_status");
								const active = statuses.items.find((i) => i.key === "active") ?? statuses.items[0];
								const lead = statuses.items.find((i) => i.key === "lead") ?? statuses.items[0];
								const made = [];
								for (const c of [
									{ name: "obet", city: "Gent", postalCode: "9000", email: "hallo@obet.be", statusId: active.id },
									{ name: "bodhi", city: "Brugge", postalCode: "8000", email: "info@bodhi.be", statusId: active.id },
									{ name: "noir", city: "Antwerpen", postalCode: "2000", statusId: active.id },
									{ name: "hyge", city: "Leuven", postalCode: "3000", statusId: lead.id },
								]) {
									const client = await b.clients.create({ name: c.name, statusId: c.statusId });
									if (c.email) await b.clientEmails.create({ clientId: client.id, email: c.email });
									await b.clientAddresses.create({ clientId: client.id, addressLine1: "Kerkstraat 1", postalCode: c.postalCode, city: c.city });
									made.push(client);
								}
								await b.contacts.create({ clientId: made[0].id, name: "Laura", role: "Zaakvoerder", email: "laura@obet.be", isPrimary: true });
								const ps = await b.reference.getSet("project_status");
								const running = ps.items.find((i) => i.key === "active") ?? ps.items[0];
								await b.projects.create({ clientId: made[0].id, name: "Ontwikkelovereenkomst site", statusId: running.id, dueOn: "2026-11-14", agreedValueCents: 210000 });
								await b.projects.create({ clientId: made[1].id, name: "Project scope", statusId: running.id, dueOn: "2026-10-03", agreedValueCents: 125000 });
								const quotePage = await b.pages.create({ title: "Oak dining table, quote", clientId: made[0].id, blocks: [
									{ type: "heading", text: "The job" },
									{ type: "text", text: "A solid oak dining table for six, 200 by 90 cm, with a hardwax oil finish. Delivery and fitting in the dining room are included. See the <a href='https://www.example.com/oak'>oak supplier</a>." },
									{ type: "heading", text: "Materials and price" },
									{ type: "table", header: ["Item", "Quantity", "Price"], rows: [["Oak planks, 38 mm", "6", "€ 540,00"], ["Hardwax oil", "2", "€ 64,00"], ["Labour", "24 h", "€ 960,00"], ["Total", "", "€ 1 564,00"]] },
									{ type: "text", text: "" },
								] });
								await b.settings.setOwner({ businessName: "Juno", firstName: "Nathan", lastName: "Peeters", addressLine1: "Kerkstraat 1", postalCode: "9000", city: "Gent", vatNumber: "BE0123456789", establishmentNumber: "2123456789" });
								// Phase 1: a contract kept under the client and its project, as a
								// file brought in through the same bridge the interface uses. The
								// PDF was printed by the main process below, so the print path is
								// covered too.
								const offerBytes = Uint8Array.from(atob(${JSON.stringify(offerPdf)}), (c) => c.charCodeAt(0));
								const offer = await b.documents.importFile({
									source: { kind: "bytes", fileName: "Ontwikkelovereenkomst.pdf", data: offerBytes },
									clientId: made[0].id,
									projectId: (await b.projects.list({ clientId: made[0].id }))[0]?.id ?? null,
								});
								if (!offer.pdfPath) throw new Error("Smoke: the contract has no file");
								// A first install has no document templates any more (decision 82).
								if ("templates" in b) throw new Error("Smoke: the bridge still offers document templates");

								// Phase 2: a few reminders across the buckets, plus a delivered
								// project so a suggestion appears.
								const iso = (offset) => {
									const d = new Date();
									d.setDate(d.getDate() + offset);
									return d.toISOString().slice(0, 10);
								};
								await b.reminders.create({ title: "Chase the noir deposit", dueOn: iso(-4), category: "payment", clientId: made[2].id });
								await b.reminders.create({ title: "Send hyge the proposal", dueOn: iso(0), category: "other", clientId: made[3].id });
								await b.reminders.create({ title: "Renew the hosting for bodhi", dueOn: iso(5), category: "renewal", pattern: "years", interval: 1, leadDays: 30, clientId: made[1].id });
								await b.settings.setAccountingTool({ name: "the accounting tool", url: "https://example.invalid" });
								const ps2 = await b.reference.getSet("project_status");
								const delivered = ps2.items.find((i) => i.key === "delivered");
								const bodhiProjects = await b.projects.list({ clientId: made[1].id });
								if (delivered && bodhiProjects[0]) {
									await b.projects.update(bodhiProjects[0].id, { statusId: delivered.id });
								}

								// Phase 3: an account through the bridge, then a sync against the
								// in-memory mailbox the main process swapped in above. This is
								// what exercises the credential store, the scheme host and the
								// reader's frame policy.
								// Two addresses and a number, so the lists under Your business are
								// photographed with something in them. The second one is the case
								// the lists exist for: an address that is kept and never read.
								await b.settings.addOwnerEmail({ email: "hallo@juno.test", label: "general" });
								await b.settings.addOwnerEmail({ email: "nathan@vorigedomein.be", label: "old domain, forwards nowhere" });
								await b.settings.addOwnerPhone({ phone: "+32 470 00 00 00", label: "gsm" });
								const mailAccount = await b.mail.accounts.create({ email: "hallo@juno.test", label: "Juno", imapHost: "imap.juno.test", smtpHost: "smtp.juno.test", password: "smoke" });
								const synced = await b.mail.sync.run();
								if (synced.some((s) => s.phase !== "done")) throw new Error("Smoke: mail sync did not finish: " + JSON.stringify(synced));

								// Phase 4: the contract sent as an attachment with an
								// empty body, by a person, and a second message an agent would
								// have to wait on.
								const draft = await b.mail.outbox.createDraft({
									accountId: mailAccount.id, to: [{ name: "Laura", address: "laura@obet.be" }], subject: "Ontwikkelovereenkomst",
									bodyText: "", clientId: made[0].id, documentIds: [offer.id],
								});
								await b.mail.outbox.send(draft.id);
								await b.mail.outbox.createDraft({
									accountId: mailAccount.id, to: [{ name: null, address: "info@noir.be" }], subject: "Even navragen",
									bodyText: "Dag,\\n\\nIs de offerte goed ontvangen?\\n\\nGroeten", clientId: made[2].id,
								});
								// A draft with a picture at a web address, which the window
								// may not fetch. The Drafts step checks it is drawn as a box.
								await b.mail.outbox.createDraft({
									accountId: mailAccount.id, to: [{ name: null, address: "info@noir.be" }], subject: "Met logo",
									bodyText: "Dag", bodyHtml: '<p>Dag</p><img src="https://www.example.com/logo.png" alt="Logo" style="width:96px">', clientId: made[2].id,
								});

								// Phase 5: a weekly call anchored to this week's Tuesday, one
								// occurrence moved, an all-day offsite, and the range read back
								// through the same bridge the grid uses.
								const monday = new Date();
								monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
								const tuesday = new Date(monday); tuesday.setDate(monday.getDate() + 1);
								const ymd = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
								const call = await b.calendar.create({
									title: "Weekly call with obet", startLocal: ymd(tuesday) + "T10:00", endLocal: ymd(tuesday) + "T10:30",
									rrule: "FREQ=WEEKLY;BYDAY=TU", clientId: made[0].id, location: "Video",
								});
								const nextTuesday = new Date(tuesday); nextTuesday.setDate(tuesday.getDate() + 7);
								const thursday = new Date(tuesday); thursday.setDate(tuesday.getDate() + 9);
								await b.calendar.update(call.id, { startLocal: ymd(thursday) + "T14:00" }, { scope: "this", occurrenceStartLocal: ymd(nextTuesday) + "T10:00:00" });
								const wednesday = new Date(monday); wednesday.setDate(monday.getDate() + 2);
								const friday = new Date(monday); friday.setDate(monday.getDate() + 5);
								await b.calendar.create({ title: "Offsite, bodhi", startLocal: ymd(wednesday), endLocal: ymd(friday), allDay: true, clientId: made[1].id });
								await b.calendar.create({ title: "Review proposal", startLocal: ymd(wednesday) + "T09:30", endLocal: ymd(wednesday) + "T11:00", clientId: made[3].id });
								const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
								const onGrid = await b.calendar.list({ from: ymd(monday), to: ymd(sunday), includeReminders: true, includeDeadlines: true });
								if (onGrid.filter((i) => i.kind === "event").length !== 3) throw new Error("Smoke: expected three events this week, got " + JSON.stringify(onGrid));

								// Phase 6: an automation whose second step needs approval. The
								// agent's own call is made from the main process below, because
								// that is where a real one arrives.
								await b.automations.create({
									name: "Morning check",
									description: "The day, then something that needs a person.",
									steps: [
										{ tool: "briefing.today", args: {} },
										{ tool: "reminders.create", args: { title: "Ask the accountant about the quarter", due_on: iso(3) } },
									],
								});

								// Phase 7: a project that is not for a client, which is the case
								// the nullable client exists for, with somewhere to go and
								// something to start. The files are added from the main process
								// below: adding one opens a picker, and a picker has nobody to
								// answer it here.
								const own = await b.projects.create({
									name: "Juno", statusId: running.id,
									description: "The back office this is.",
									notes: "## Next\\n\\n- Release notes for **0.4**\\n- Check the installer on a clean machine",
								});
								await b.projects.links.create({ projectId: own.id, label: "Repository", target: "https://github.com/example/juno" });
								await b.projects.links.create({ projectId: own.id, label: "Designs", target: "https://figma.com/file/example" });
								await b.projects.commands.create({ projectId: own.id, label: "Dev server", command: "npm run dev" });
								await b.projects.commands.create({ projectId: own.id, label: "Database", command: "docker compose up -d", kind: "docker" });

								return { clients: (await b.clients.list()).length, projectId: own.id, quotePageId: quotePage.document.id };
							})()`)) as { clients: number; projectId: string; quotePageId: string };
							console.log(`SMOKE_DEMO clients=${created.clients}`);

						{
							// A picture is a file the page keeps, stored the way the picker
							// stores it, and a block names it by a relative path.
							const { deflateSync } = await import("node:zlib");
							const crcTable = Array.from({ length: 256 }, (_, n) => {
								let c = n;
								for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
								return c >>> 0;
							});
							const crc = (bytes: Buffer) => {
								let c = 0xffffffff;
								for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
								return (c ^ 0xffffffff) >>> 0;
							};
							const chunk = (type: string, data: Buffer) => {
								const head = Buffer.alloc(8);
								head.writeUInt32BE(data.length, 0);
								head.write(type, 4, "ascii");
								const tail = Buffer.alloc(4);
								tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
								return Buffer.concat([head, data, tail]);
							};
							const width = 360;
							const height = 120;
							const rows = Buffer.alloc((width * 3 + 1) * height);
							for (let y = 0; y < height; y += 1) {
								for (let x = 0; x < width; x += 1) {
									const at = y * (width * 3 + 1) + 1 + x * 3;
									rows[at] = 150 + Math.round((x / width) * 60);
									rows[at + 1] = 110 + Math.round((y / height) * 50);
									rows[at + 2] = 70;
								}
							}
							const header = Buffer.alloc(13);
							header.writeUInt32BE(width, 0);
							header.writeUInt32BE(height, 4);
							header[8] = 8;
							header[9] = 2;
							const png = Buffer.concat([
								Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
								chunk("IHDR", header),
								chunk("IDAT", deflateSync(rows)),
								chunk("IEND", Buffer.alloc(0)),
							]);
							const pageImages = await import("./main/services/page-images");
							const pageService = await import("./main/services/pages");
							const picture = pageImages.store(created.quotePageId, { fileName: "Oak table.png", data: new Uint8Array(png) });
							const current = await pageService.get(created.quotePageId);
							const at = current.blocks.findIndex((block) => block.type === "table");
							await pageService.update(created.quotePageId, {
								blocks: [...current.blocks.slice(0, at), picture, ...current.blocks.slice(at)],
							});

							// Files of each kind a Documents tab previews, kept under the first
							// client the way a drop keeps them: a picture, a Word file, a
							// workbook and a note, and one file kept under nothing, which the
							// Overview lists as a file without a client.
							// Made here rather than taken from the test fixtures, which the build leaves out.
							const { default: JSZip } = await import("jszip");
							type ExcelJs = typeof import("exceljs");
							const excel = await import("exceljs").then((module) => (module as ExcelJs & { default?: ExcelJs }).default ?? module);
							const escapeXml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
							const fixtures = {
								docxBytes: async (paragraphs: string[]) => {
									const zip = new JSZip();
									zip.file(
										"[Content_Types].xml",
										'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
									);
									zip.file(
										"_rels/.rels",
										'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
									);
									zip.file(
										"word/document.xml",
										'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
											paragraphs.map((text) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`).join("") +
											"</w:body></w:document>",
									);
									return zip.generateAsync({ type: "uint8array" });
								},
								xlsxBytes: async (sheets: Record<string, (string | number)[][]>) => {
									const workbook = new excel.Workbook();
									for (const [name, rows] of Object.entries(sheets)) workbook.addWorksheet(name).addRows(rows);
									return new Uint8Array(await workbook.xlsx.writeBuffer());
								},
							};
							const imports = await import("./main/services/document-import");
							const ownerId = current.document.clientId;
							const keep = (fileName: string, data: Uint8Array) =>
								imports.importFile({ source: { kind: "bytes", fileName, data, via: "drop" }, clientId: ownerId });
							await keep("Werktekening tafel.png", new Uint8Array(png));
							await keep(
								"Bestek keuken.docx",
								await fixtures.docxBytes([
									"Bestek voor de keuken in massieve eik.",
									"De kasten worden op maat gemaakt en ter plaatse geplaatst.",
									"Werkblad in eik van 38 mm, afgewerkt met hardwasolie.",
								]),
							);
							await keep(
								"Prijzen hout 2026.xlsx",
								await fixtures.xlsxBytes({
									Hout: [
										["Soort", "Dikte", "Prijs per m2"],
										["Eik", "38 mm", 92],
										["Essen", "32 mm", 74],
										["Beuk", "27 mm", 58],
									],
									Afwerking: [
										["Product", "Inhoud", "Prijs"],
										["Hardwasolie", "1 l", 32],
									],
								}),
							);
							await keep(
								"Afspraken levering.txt",
								new TextEncoder().encode(
									"Levering van de eiken tafel op vrijdag in de voormiddag.\nDe planken krijgen een week om te wennen in de werkplaats.\nBel De Smet een dag vooraf.\n",
								),
							);
							// One file of each kind decision 95 gave a preview, so the walk opens each.
							const text = (value: string) => new TextEncoder().encode(value);
							await keep(
								"Bericht Peeters.eml",
								text(
									[
										"From: Marie Peeters <marie@example.be>",
										"To: info@example.be",
										"Subject: Vraag over de levering",
										"Date: Tue, 01 Dec 2026 09:30:00 +0100",
										"MIME-Version: 1.0",
										"Content-Type: text/plain; charset=utf-8",
										"",
										"Dag, kan de tafel op vrijdag in de voormiddag geleverd worden? Laat het gerust weten.",
									].join("\r\n"),
								),
							);
							await keep(
								"Afspraken oplevering.ics",
								text(
									"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:oplevering@smoke\r\nDTSTART:20261211T090000Z\r\nDTEND:20261211T100000Z\r\nSUMMARY:Oplevering tafel\r\nLOCATION:Gent\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
								),
							);
							await keep(
								"Contact Peeters.vcf",
								text("BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Marie Peeters\r\nORG:Peeters Interieur\r\nEMAIL:marie@example.be\r\nTEL:+32 9 123 45 67\r\nEND:VCARD\r\n"),
							);
							const archive = new JSZip();
							archive.file("tekening-tafel.txt", "maten");
							archive.file("foto's/werkplaats.txt", "foto");
							await keep("Tekeningen.zip", await archive.generateAsync({ type: "uint8array" }));
							await keep("Uren week.tsv", text("Dag\tUren\nmaandag\t7\ndinsdag\t6\n"));
							const sheetFile = new JSZip();
							sheetFile.file("mimetype", "application/vnd.oasis.opendocument.spreadsheet");
							sheetFile.file(
								"content.xml",
								'<office:document-content xmlns:office="o" xmlns:table="t" xmlns:text="x"><office:body><office:spreadsheet><table:table table:name="Raming"><table:table-row><table:table-cell><text:p>Post</text:p></table:table-cell><table:table-cell><text:p>Bedrag</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell><text:p>Hout</text:p></table:table-cell><table:table-cell><text:p>1250</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>',
							);
							await keep("Kostenraming.ods", await sheetFile.generateAsync({ type: "uint8array" }));
							await keep(
								"Werkinstructies.md",
								text("# Werkinstructies\n\nVoor de oplevering van de tafel:\n\n- plank schuren\n- olie aanbrengen\n\nMet **zorg** afwerken.\n"),
							);
							{
								// A second of a quiet tone: a valid 8-bit mono WAV, so the player can report a duration.
								const rate = 8000;
								const wav = Buffer.alloc(44 + rate);
								wav.write("RIFF", 0, "ascii");
								wav.writeUInt32LE(36 + rate, 4);
								wav.write("WAVEfmt ", 8, "ascii");
								wav.writeUInt32LE(16, 16);
								wav.writeUInt16LE(1, 20);
								wav.writeUInt16LE(1, 22);
								wav.writeUInt32LE(rate, 24);
								wav.writeUInt32LE(rate, 28);
								wav.writeUInt16LE(1, 32);
								wav.writeUInt16LE(8, 34);
								wav.write("data", 36, "ascii");
								wav.writeUInt32LE(rate, 40);
								for (let at = 0; at < rate; at += 1) wav[44 + at] = 128 + Math.round(40 * Math.sin((at / rate) * 2 * Math.PI * 440));
								await keep("Werkplaats geluid.wav", new Uint8Array(wav));
							}
							// JSON, XML, a 3D model and a CAD drawing (decision 101), small enough to write out here.
							await keep("Bestelling 1042.json", text('{"order":1042,"client":"Peeters Interieur","paid":false,"note":null,"lines":[{"item":"Eiken tafel","quantity":1,"price":1250.50},{"item":"Stoel","quantity":4,"price":185}]}'));
							await keep("Factuur 1042.xml", text('<?xml version="1.0"?><Invoice id="1042"><!-- eindfactuur --><Buyer>Peeters Interieur</Buyer><Total currency="EUR">1990.50</Total></Invoice>'));
							{
								// A box of 80 by 60 by 20, two triangles a side.
								const at = (index: number) => `${index & 1 ? 80 : 0} ${index & 2 ? 60 : 0} ${index & 4 ? 20 : 0}`;
								const sides = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
								const facets = sides.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]).map((facet) => `facet normal 0 0 0\nouter loop\n${facet.map((index) => `vertex ${at(index!)}`).join("\n")}\nendloop\nendfacet`);
								await keep("Beugel tafelpoot.stl", text(`solid beugel\n${facets.join("\n")}\nendsolid beugel\n`));
							}
							{
								const pairs: [number, string | number][] = [[0, "SECTION"], [2, "HEADER"], [9, "$INSUNITS"], [70, 4], [0, "ENDSEC"], [0, "SECTION"], [2, "ENTITIES"]];
								const walls: [number, number, number, number][] = [[0, 0, 7000, 0], [7000, 0, 7000, 4600], [7000, 4600, 0, 4600], [0, 4600, 0, 0], [4200, 0, 4200, 3200]];
								for (const [x1, y1, x2, y2] of walls) pairs.push([0, "LINE"], [8, "Muren"], [10, x1], [20, y1], [11, x2], [21, y2]);
								pairs.push([0, "CIRCLE"], [8, "Meubels"], [10, 2000], [20, 2000], [40, 600]);
								pairs.push([0, "TEXT"], [8, "Tekst"], [10, 4600], [20, 2200], [40, 260], [1, "Keuken"], [0, "ENDSEC"], [0, "EOF"]);
								await keep("Plan keuken.dxf", text(pairs.map(([code, value]) => `${code}\n${value}`).join("\n")));
							}
							{
								// A font the app already bundles, from the copy beside the main process:
								// a packaged app has no @fontsource in its node_modules.
								const { readFileSync } = await import("node:fs");
								const font = readFileSync(join(__dirname, "fonts", "inter-latin-400-normal.woff2"));
								await keep("Lettertype Inter.woff2", new Uint8Array(font));
							}
							// The owner's own files, kept under no client and no project: Files.
							const own =(fileName: string, data: Uint8Array) =>
								imports.importFile({ source: { kind: "bytes", fileName, data, via: "drop" } });
							await own("Bonnetje bouwmarkt.txt", new TextEncoder().encode("Schroeven en lijm, 18,40 euro.\n"));
							await own("Logo Juno.png", new Uint8Array(png));
							await own(
								"Algemene voorwaarden 2026.docx",
								await fixtures.docxBytes([
									"Algemene voorwaarden van Juno.",
									"Een offerte is dertig dagen geldig.",
									"Facturen worden binnen dertig dagen betaald.",
								]),
							);
							await own("Prijslijst hout 2026.xlsx", await fixtures.xlsxBytes({ Hout: [["Soort", "Prijs per m2"], ["Eik", 92], ["Essen", 74]] }));
							await (await import("./main/services/pages")).create({
								title: "Werkplaats checklist",
								blocks: [
									{ id: "smoke-check-1", type: "check", text: "Beitels slijpen", done: true },
									{ id: "smoke-check-2", type: "check", text: "Schroeven en lijm bestellen", done: false },
								],
							});
							console.log("SMOKE_DEMO documents files=4 own=5");
						}

							// Two files on the project, added through the service rather than
							// the bridge: the bridge's only way in is a file picker, on purpose
							// (.claude/rules/security.md section 2, the renderer never names a
							// path). The icon is a real PNG, so the thumbnail path and the
							// app://asset origin are exercised with bytes that decode.
							{
								const { existsSync } = await import("node:fs");
								const projectAssets = await import("./main/services/project-assets");
								const projectsService = await import("./main/services/projects");
								const icon = join(app.getAppPath(), "build", "icon.png");
								if (existsSync(icon)) {
									const cover = await projectAssets.add({
										projectId: created.projectId,
										sourcePath: icon,
									});
									await projectAssets.add({
										projectId: created.projectId,
										sourcePath: icon,
										storage: "linked",
									});
									await projectsService.setCover(created.projectId, cover.id);
									const where = await projectsService.storage(created.projectId);
									if (where.fileCount !== 1) {
										throw new Error(
											`Smoke: the project folder holds ${where.fileCount} files, not the one managed copy`,
										);
									}
									console.log(`SMOKE_DEMO project files=${where.fileCount} at=${where.mode}`);
								}
							}

							// An agent call goes through the same host the socket calls, so the
							// smoke exercises the real gate rather than a stand-in. Nothing may
							// happen until a person approves it.
							const { callTool } = await import("./main/mcp");
							const agentActions = await import("./main/services/agent-actions");
							const automationService = await import("./main/services/automations");
							const clientService = await import("./main/services/clients");

							const before = (await clientService.list()).length;
							const parked = (await callTool(
								"clients.create",
								{ name: "parked-by-agent" },
								{ source: "mcp" },
							)) as {
								status?: string;
							};
							if (parked.status !== "pending") {
								throw new Error(`Smoke: clients.create did not park: ${JSON.stringify(parked)}`);
							}
							if ((await clientService.list()).length !== before) {
								throw new Error("Smoke: a parked call created a client anyway");
							}

							// The automation stops on the step that needs a person, and the
							// step after it never runs.
							const [automation] = await automationService.list();
							const runResult = await automationService.run(automation!.id, "manual");
							if (runResult.status !== "waiting") {
								throw new Error(`Smoke: the run did not wait: ${JSON.stringify(runResult)}`);
							}

							const waiting = await agentActions.list({ states: ["pending"] });
							if (waiting.length !== 2) {
								throw new Error(`Smoke: expected two requests waiting, got ${waiting.length}`);
							}
							console.log(`SMOKE_DEMO agent pending=${waiting.length}`);

							// What a real request carries: a mail to send, a record to change
							// and a message to delete, so the Agent screen is drawn with the
							// records named and the whole mail shown, not with ids. An unsent
							// message is deleted, never cancelled (decision 78).
							{
								const accountService = await import("./main/services/mail-accounts");
								const outboxService = await import("./main/services/mail-outbox");
								const [account] = await accountService.list();
								const [target] = await clientService.list();
								if (account && target) {
									const offer = await outboxService.createDraft({
										accountId: account.id,
										to: [{ name: "Laura", address: "laura@obet.test" }],
										subject: "Offerte website",
										bodyText: "Beste Laura,\n\nIn bijlage de aangepaste offerte.\n\nMet vriendelijke groeten,\nNathan",
										clientId: target.id,
									});
									// From a connected client, so the request offers a yes that covers more (decision 96).
									const sendRequest = (await callTool("mail.send", { id: offer.id }, { source: "mcp", connectionId: "smoke-demo" })) as { status?: string };
									if (sendRequest.status !== "pending") {
										throw new Error(`Smoke: mail.send did not park: ${JSON.stringify(sendRequest)}`);
									}
									await callTool("clients.update", { id: target.id, notes: "Prefers email over phone." }, { source: "mcp" });
									const spare = await outboxService.createDraft({
										accountId: account.id,
										to: [{ name: null, address: "tom@obet.test" }],
										subject: "Herinnering",
										bodyText: "Hallo.",
									});
									await callTool("mail.outbox.delete", { id: spare.id }, { source: "mcp" });
									// One sent by hand while the request waited (it closes on its own),
									// one rejected, and two reads, so the answered cards and the log show
									// every kind of row.
									await callTool("mail.send", { id: spare.id }, { source: "mcp" });
									agentActions.closeForSentDraft(spare.id);
									const declined = (await callTool("clients.update", { id: target.id, notes: "Call back on Monday." }, { source: "mcp" })) as { actionId: string };
									await agentActions.reject(declined.actionId);
									await callTool("clients.list", {}, { source: "mcp" });
									await callTool("reminders.list", {}, { source: "mcp" });
									console.log("SMOKE_DEMO agent requests with records and a mail preview");
								}
							}

							// The server, for real: the listener, the token and the protocol over
							// HTTP, exactly as a client sends it. The handshake that hands a token
							// out is covered by its own tests; here a token is made the way the
							// settings screen makes one.
							{
								const server = await serverStatus();
								if (!server.running) throw new Error(`Smoke: the agent server is not listening: ${server.error}`);
								const post = (body: unknown, token: string | null) =>
									fetch(server.url, {
										method: "POST",
										headers: {
											"Content-Type": "application/json",
											Accept: "application/json, text/event-stream",
											...(token ? { Authorization: `Bearer ${token}` } : {}),
										},
										body: JSON.stringify(body),
									});

								const refused = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, null);
								if (refused.status !== 401) throw new Error(`Smoke: a client with no token got ${refused.status}`);

								const { createToken, revoke } = await import("./main/services/agent-connections");
								const made = createToken("smoke");
								try {
									const listed = (await (
										await post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, made.token)
									).json()) as { result?: { tools?: unknown[] } };
									const count = listed.result?.tools?.length ?? 0;
									if (count < 90) throw new Error(`Smoke: the server listed ${count} tools`);
									console.log(`SMOKE_DEMO server tools=${count}`);

									const called = (await (
										await post(
											{
												jsonrpc: "2.0",
												id: 3,
												method: "tools/call",
												params: { name: "briefing.today", arguments: {} },
											},
											made.token,
										)
									).json()) as { result?: { isError?: boolean; content?: { text: string }[] } };
									const reply = called.result?.content?.[0]?.text ?? "";
									if (called.result?.isError || !reply.includes("headline")) {
										throw new Error(`Smoke: the server call failed: ${reply}`);
									}
									console.log("SMOKE_DEMO server briefing=ok");
								} finally {
									revoke(made.connection.id);
								}
							}
							// The sender is not scheduled in a smoke run, so it is asked directly,
							// and the row has to come out the other side as sent.
							const sentCount = await mailSend.processQueue();
							const outboxRows = await (
								await import("./main/services/mail-outbox")
							).list({ states: ["sent"] });
							if (sentCount !== 1 || outboxRows.length !== 1 || outboxRows[0]!.attachments.length !== 1) {
								throw new Error(
									`Smoke: the outbox did not send the document mail: ${JSON.stringify(outboxRows)}`,
								);
							}
							console.log(`SMOKE_DEMO outbox sent=${outboxRows[0]!.messageId}`);

							// printToPDF on a window that has not finished loading produces a
							// blank page and does not error, so the bytes are what has to be
							// checked, not the path. A blank A4 is about a kilobyte; a rendered
							// contract is several.
							{
								const { statSync, readFileSync: readPdfBytes } = await import("node:fs");
								const keptRows = await (await import("./main/services/documents")).list({});
								const printed = keptRows.find((row) => row.title === "Ontwikkelovereenkomst" && row.pdfPath !== null);
								if (!printed?.pdfPath) throw new Error("Smoke: the printed contract has no PDF");
								const size = statSync(printed.pdfPath).size;
								if (size < 2000) {
									throw new Error(`Smoke: the printed PDF is ${size} bytes, which is a blank page`);
								}
								const head = readPdfBytes(printed.pdfPath).subarray(0, 5).toString("latin1");
								if (head !== "%PDF-") {
									throw new Error(`Smoke: the printed file starts with ${head}, not a PDF header`);
								}
								// Printed at A4, whatever the printer was told to default to, on one sheet.
								const { PDFDocument } = await import("pdf-lib");
								const printedPdf = await PDFDocument.load(readPdfBytes(printed.pdfPath));
								const { width: sheetWidth, height: sheetHeight } = printedPdf.getPage(0).getSize();
								if (Math.round(sheetWidth) !== 595 || Math.round(sheetHeight) !== 842 || printedPdf.getPageCount() !== 1) {
									throw new Error(`Smoke: the contract printed ${printedPdf.getPageCount()} sheets of ${sheetWidth} x ${sheetHeight}, not one A4`);
								}
								console.log(`SMOKE_DEMO printed pdf=${size} sheets=1`);
							}
							window.webContents.reload();
							await new Promise((r) => {
								window.webContents.once("did-finish-load", () => setTimeout(r, 900));
							});
							// Selects a row, so the screenshot covers the detail pane as well as
							// the list. One click on a row opens it, as a person's does.
							await window.webContents.executeJavaScript(
								`(() => { const b = [...document.querySelectorAll("tbody tr[data-list-row]")]
									.find((el) => [...el.querySelectorAll("td span")].some((part) => part.textContent.trim() === "obet"));
									if (b) b.click(); return Boolean(b); })()`,
							);
							await new Promise((r) => setTimeout(r, 900));
						}

						// A screenshot is the only part of this that can catch a window that
						// loads without error and still renders nothing.
						const shotDir = process.env.JUNO_SMOKE_SHOT;
						if (shotDir) {
							const { writeFileSync, mkdirSync } = await import("node:fs");
							const { join: joinPath } = await import("node:path");
							mkdirSync(shotDir, { recursive: true });

							/**
							 * Captures the frame that is on screen now rather than the one
							 * before it, as far as that is possible at all.
							 *
							 * `capturePage` resolves against whatever the compositor last
							 * produced, so a capture taken straight after a change hands back
							 * the previous frame. Waiting for two animation frames puts the
							 * change through layout, paint and composite first, and that is
							 * what this does.
							 *
							 * It is not a guarantee, and the difference matters. A window that
							 * is minimised, or on a display that is off, is not composited at
							 * all, so no frame is produced and no wait can conjure one: the run
							 * writes a folder where whole runs of images are identical, and
							 * nothing in the run says so. The wait
							 * is raced against a timer for exactly that case, because a bare
							 * await on an animation frame that will never arrive does not
							 * resolve late, it hangs the run until the outer timeout kills it
							 * with no line saying where.
							 *
							 * The smoke script counts identical images afterwards and says so.
							 * Read that line before using any of these as evidence.
							 */
							/**
							 * The new-record windows (decision 60) open over the page this script
							 * drives, so a step that presses New or Add cannot see them from inside
							 * the page. The addresses they loaded are kept here, and a step asks for
							 * the one it expects and closes it.
							 */
							const newRecordUrls: string[] = [];
							// Kept when the load starts, not when it ends: a step closes the window
							// after a fixed pause, and on a busy machine that can be before it loaded.
							app.on("browser-window-created", (_event, created) => {
								created.webContents.on("did-start-navigation", (details) => {
									if (details.isMainFrame && details.url.includes("#/new/")) newRecordUrls.push(details.url);
								});
							});
							const expectNewRecordWindow = async (kind: string, what: string, fragment = "") => {
								// A new window takes longer than five seconds on a machine busy with
								// something else, which failed whichever step came first.
								for (let waited = 0; waited < 10000; waited += 250) {
									if (newRecordUrls.some((url) => url.includes(`#/new/${kind}`) && url.includes(fragment))) break;
									await new Promise((resolve) => setTimeout(resolve, 250));
								}
								if (!newRecordUrls.some((url) => url.includes(`#/new/${kind}`) && url.includes(fragment))) {
									throw new Error(`Smoke: ${what} did not open the new ${kind} window`);
								}
								newRecordUrls.length = 0;
								(await import("./main/windows")).closeNewRecordWindow(false);
								await new Promise((resolve) => setTimeout(resolve, 400));
							};

							const capture = async (contents: Electron.WebContents) => {
								await contents.executeJavaScript(
									`Promise.race([
										new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))),
										new Promise((r) => setTimeout(() => r(null), 500)),
									])`,
								);
								return contents.capturePage();
							};

							/**
							 * Lifts a window over whatever is in front of it, for a run that
							 * somebody wants to watch: `JUNO_SMOKE_FRONT=1`. Without it the
							 * windows stay off the screen (main/smoke-quiet.ts), because a run
							 * that steals the screen is a run nobody starts twice.
							 */
							const front = (target: Electron.BrowserWindow | null) => {
								if (!process.env.JUNO_SMOKE_FRONT || !target || target.isDestroyed()) return;
								target.setAlwaysOnTop(true, "screen-saver");
								target.show();
								target.focus();
							};

							/** The small window a step opened, once it has drawn what it was opened on. */
							const openedRecordWindow = async (what: string) => {
								const { getNewRecordWindow } = await import("./main/windows");
								let child = getNewRecordWindow();
								for (let waited = 0; waited < 10000 && !child; waited += 250) {
									await new Promise((resolve) => setTimeout(resolve, 250));
									child = getNewRecordWindow();
								}
								if (!child) throw new Error(`Smoke: the ${what} window did not open`);
								const contents = child.webContents;
								contents.on("console-message", (event) => {
									if (event.level === "warning" || event.level === "error") {
										console.error(`renderer: ${event.message}`);
									}
								});
								if (contents.isLoading()) {
									await new Promise<void>((resolve) => contents.once("did-finish-load", () => resolve()));
								}
								await new Promise((resolve) => setTimeout(resolve, 900));
								front(child);
								newRecordUrls.length = 0;
								return child;
							};
							front(window);
							// A machine nobody is sitting at also turns its display off, and an
							// unlit display composites nothing either, so a front run keeps it on.
							if (process.env.JUNO_SMOKE_FRONT) powerSaveBlocker.start("prevent-display-sleep");

							// A throwaway user-data directory is a genuinely first install, so
							// the setup window opens in front of the application (decision 34).
							// Photograph it, then finish it the way a person would: if the flow
							// ever stops completing, the walk below fails rather than the app
							// silently trapping every new install behind a modal with no way out.
							{
								const { getSetupWindow } = await import("./main/windows");
								let setup = getSetupWindow();
								for (let wait = 0; wait < 40 && !setup; wait++) {
									await new Promise((r) => setTimeout(r, 250));
									setup = getSetupWindow();
								}
								if (!setup) throw new Error("Smoke: a first run did not open the setup window");
								front(setup);
								const flow = setup.webContents;

								const setupPresent = (await flow.executeJavaScript(
									`(() => {
										const buttons = [...document.querySelectorAll("button")].map((el) => el.textContent.trim());
										if (!buttons.includes("Set up Juno")) return "no first step";
										// Setup cannot be skipped as a whole any more. A way past it
										// reappearing here is the regression this asserts against.
										return buttons.includes("Skip setup") ? "still offers a skip" : "ok";
									})()`,
								)) as string;

								if (setupPresent !== "ok") throw new Error(`Smoke: the setup window ${setupPresent}`);

								for (const theme of ["light", "dark"] as const) {
									nativeTheme.themeSource = theme;
									await flow.executeJavaScript(
										`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
									);
									await new Promise((r) => setTimeout(r, 400));
									const image = await capture(flow);
									writeFileSync(joinPath(shotDir, `setup-welcome-${theme}.png`), image.toPNG());
								}
								// Back to light, so the screens photographed after this start from
								// the same place the loop below expects.
								nativeTheme.themeSource = "light";
								await flow.executeJavaScript(
									`document.documentElement.setAttribute("data-theme", "light")`,
								);

								// Walks the steps rather than skipping them, so each one is
								// photographed and each one's own controls are proven to advance.
								const steps = [
									{ id: "you", label: "About you" },
									{ id: "business", label: "Your business" },
									{ id: "appearance", label: "Appearance" },
									{ id: "lock", label: "Lock" },
									{ id: "mail", label: "Mail" },
								];
								await flow.executeJavaScript(
									`(() => { [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Set up Juno").click(); })()`,
								);
								for (const { id: step, label } of steps) {
									await new Promise((r) => setTimeout(r, 500));
									const image = await capture(flow);
									writeFileSync(joinPath(shotDir, `setup-${step}.png`), image.toPNG());
									// The name and the business name are the two answers setup
									// insists on, so a run against an empty profile has to type
									// them. Filling only what is empty means the demo run, which
									// seeded a profile already, still walks the same path.
									const advanced = (await flow.executeJavaScript(
										`(async () => {
											const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
											let typed = false;
											for (const input of document.querySelectorAll("input[required]")) {
												if (input.value.trim().length > 0) continue;
												setValue.call(input, "Smoke");
												input.dispatchEvent(new Event("input", { bubbles: true }));
												typed = true;
											}
											if (typed) await new Promise((r) => setTimeout(r, 200));
											const next = [...document.querySelectorAll("button")]
												.find((el) => ["Continue", "Skip for now", "Not now"].includes(el.textContent.trim()));
											if (!next) return false;
											next.click();
											return true;
										})()`,
									)) as boolean;
									if (!advanced)
										throw new Error(`Smoke: setup step ${step} had nothing to continue with`);
									// Pressing Continue on a step that refuses to be passed leaves
									// the rail where it was, which is the failure worth catching:
									// a required field nobody can satisfy is a dead end for every
									// new install, and it looks like a click that did not land.
									await new Promise((r) => setTimeout(r, 400));
									const now = (await flow.executeJavaScript(
										`(document.querySelector("[aria-current=step]")?.getAttribute("aria-label") ?? "")`,
									)) as string;
									if (now === label) throw new Error(`Smoke: setup would not move past ${label}`);
								}

								await new Promise((r) => setTimeout(r, 500));
								const done = await capture(flow);
								writeFileSync(joinPath(shotDir, `setup-done.png`), done.toPNG());

								// Takes the tour rather than skipping straight in, so the
								// walkthrough is proven live at least once per run: it is the one
								// screen this file otherwise has no way to reach, since it only ever
								// offers itself on a first run or an unseen upgrade.
								const startedTour = (await flow.executeJavaScript(
									`(() => {
										const tour = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Open Juno");
										if (!tour) return false;
										tour.click();
										return true;
									})()`,
								)) as boolean;
								if (!startedTour)
									throw new Error("Smoke: the last setup step had no way into the walkthrough");

								// The window closes itself on the way out, and the main window is
								// told so it can start the tour. Both have to happen, so wait for
								// the first before asking about the second.
								for (let wait = 0; wait < 40 && getSetupWindow(); wait++) {
									await new Promise((r) => setTimeout(r, 250));
								}
								if (getSetupWindow())
									throw new Error("Smoke: the setup window stayed open after it finished");

								await new Promise((r) => setTimeout(r, 700));
								const cardTitle = () =>
									window.webContents.executeJavaScript(
										`(() => { const c = document.querySelector("[role=dialog][aria-modal=true]"); return c ? (c.querySelector("h2")?.textContent.trim() ?? "") : ""; })()`,
									) as Promise<string>;

								const firstStop = await cardTitle();
								if (firstStop !== "Mail") {
									throw new Error(`Smoke: the walkthrough opened on "${firstStop}", not Mail`);
								}

								// Two stops forward, checking the card actually changed each time
								// rather than only that a click landed: a tour stuck on the first
								// card would still answer every one of these clicks.
								for (const expected of ["Styled mail", "Calendar"]) {
									const advanced = (await window.webContents.executeJavaScript(
										`(() => {
											const card = document.querySelector("[role=dialog][aria-modal=true]");
											const next = card ? [...card.querySelectorAll("button")].find((el) => el.textContent.trim() === "Next") : null;
											if (!next) return false;
											next.click();
											return true;
										})()`,
									)) as boolean;
									if (!advanced) throw new Error("Smoke: the walkthrough had no way to step forward");
									await new Promise((r) => setTimeout(r, 500));
									const title = await cardTitle();
									if (title !== expected) {
										throw new Error(
											`Smoke: the walkthrough showed "${title}" where "${expected}" was expected`,
										);
									}
								}

								const walkthroughImage = await capture(window.webContents);
								writeFileSync(joinPath(shotDir, `walkthrough.png`), walkthroughImage.toPNG());

								await window.webContents.executeJavaScript(
									`(() => {
										const card = document.querySelector("[role=dialog][aria-modal=true]");
										const close = card ? [...card.querySelectorAll("button")].find((el) => el.textContent.trim() === "Close the walkthrough") : null;
										if (close) close.click();
									})()`,
								);
								await new Promise((r) => setTimeout(r, 500));

								const shellUp = (await window.webContents.executeJavaScript(
									`Boolean(document.querySelector("nav button[data-nav]"))`,
								)) as boolean;
								if (!shellUp)
									throw new Error("Smoke: closing the walkthrough did not reveal the application");
							}

							// JUNO_SMOKE_ONLY=settings skips the walk over the screens and goes
							// straight to the settings window, which is what a change to settings
							// needs to look at and what the full walk makes eight minutes of waiting.
							// JUNO_SMOKE_ONLY=mail does the same for the mailbox and the composer, and
							// JUNO_SMOKE_ONLY=styled for the styled mail editor.
							const screens = process.env.JUNO_SMOKE_ONLY === "settings"
								? []
								: process.env.JUNO_SMOKE_ONLY === "mail"
								? ["Mail", "Drafts"]
								: process.env.JUNO_SMOKE_ONLY === "styled"
								? ["Styled mail"]
								: process.env.JUNO_SMOKE_DEMO
								? [
										"Reminders",
										"Clients",
										"Client record",
										"Projects",
										"Projects as a list",
										"Project record",
										"Calendar",
										"Week",
										"Mail",
										"Drafts",
										"Client documents",
										"Project documents",
										"Files",
										"Page",
										"Agent",
										"Agent log",
										"Styled mail",
									]
								: ["Clients"];
							for (const screen of screens) {
								// A dialog left open by the previous step would sit over this one.
								await window.webContents.executeJavaScript(
									`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
								);
								// Drafts is a view inside Mail; Week lives inside Calendar. Reminders are reached from the bell in the title bar, Styled
								// mail from Mail's New menu, and a client's documents and a page from a
								// client's Documents tab (decision 81). None of them is a mode; Files is.
								const sidebarEntry =
									screen === "Client record" || screen === "Client documents" || screen === "Page"
										? "Clients"
										: screen === "Project documents"
											? "Projects"
										: screen === "Project record" || screen === "Projects as a list"
											? "Projects"
											: screen === "Drafts" || screen === "Styled mail"
												? "Mail"
												: screen === "Week"
													? "Calendar"
													: screen === "Agent log"
														? "Agent"
														: screen;
								// Matched on data-nav, never on the label: a mode's name is drawn
								// only while the switcher is open. Reminders are the bell, and the
								// agent is in the status bar.
								const navId = sidebarEntry.toLowerCase();
								const click = () =>
									window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											if (${JSON.stringify(navId)} === "reminders") {
												// The bell lists what is due, and its foot opens the screen.
												const bell = document.querySelector("header button[aria-label=Reminders]");
												if (!bell) return false;
												bell.click();
												await wait(500);
												const foot = [...document.querySelectorAll("[role=dialog][aria-label=Reminders] button")].find((el) => el.textContent.trim() === "Open reminders");
												if (!foot) return false;
												foot.click();
												return true;
											}
											const b = document.querySelector("button[data-nav=" + JSON.stringify(${JSON.stringify(navId)}) + "]");
											if (!b) return false;
											b.click();
											// The agent item opens what is waiting, and its foot opens the screen.
											await wait(400);
											const open = [...document.querySelectorAll("[role=dialog][aria-label=Agent] button")].find((el) => el.textContent.trim() === "Open agent");
											if (open) open.click();
											return true; })()`,
									) as Promise<boolean>;

								const clicked = await click();
								if (!clicked) throw new Error(`Smoke: no way to reach ${screen} from the shell`);
								await new Promise((r) => setTimeout(r, 800));
								// A record's Documents tab: the client obet's, or its project's.
								const openRecordDocuments = (kind: "client" | "project") =>
									window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const until = async (find, tries = 40) => {
												for (let at = 0; at < tries; at++) {
													const found = find();
													if (found) return found;
													await wait(150);
												}
												return null;
											};
											if (${JSON.stringify(kind)} === "client") {
												const row = await until(() => [...document.querySelectorAll("main[data-shown] table tbody tr[data-list-row]")].find((el) => [...el.querySelectorAll("td span")].some((part) => part.textContent.trim() === "obet")));
												if (!row) return "no row for the client obet";
												row.click();
											} else {
												const group = document.querySelector("[role=group][aria-label=Layout]");
												const cards = group ? [...group.querySelectorAll("button")].find((el) => el.getAttribute("aria-label") === "Cards") : null;
												if (cards) { cards.click(); await wait(400); }
												const card = await until(() => [...document.querySelectorAll("main[data-shown] ul > li > [data-list-row]")].find((el) => el.textContent.includes("Ontwikkelovereenkomst site")));
												if (!card) return "no card for the project Ontwikkelovereenkomst site";
												card.click();
											}
											const tab = await until(() => [...document.querySelectorAll("main[data-shown] [role=tab]")].find((el) => el.textContent.trim().startsWith("Documents")));
											if (!tab) return "the record has no Documents tab";
											tab.click();
											const listed = await until(() => document.querySelector("main[data-shown] [data-explorer-item]"), 60);
											return listed ? "ok" : "the Documents tab lists nothing";
										})()`,
									) as Promise<string>;
								if (screen === "Client documents" || screen === "Page") {
									const opened = await openRecordDocuments("client");
									if (opened !== "ok") throw new Error(`Smoke: on the way to ${screen}, ${opened}`);
								}
								if (screen === "Project documents") {
									const opened = await openRecordDocuments("project");
									if (opened !== "ok") throw new Error(`Smoke: on the way to ${screen}, ${opened}`);
								}
								if (screen === "Files") {
									const opened = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const rows = () => [...document.querySelectorAll("main[data-shown] [data-explorer-item]")];
											for (let tries = 0; tries < 40 && !rows().some((el) => el.textContent.includes("Bonnetje bouwmarkt")); tries++) await wait(150);
											if (!rows().some((el) => el.textContent.includes("Bonnetje bouwmarkt"))) return "Files does not list the file kept under nothing";
											if (rows().some((el) => el.textContent.includes("Ontwikkelovereenkomst"))) return "Files lists a client's document";
											const section = document.querySelector("main[data-shown] section[aria-label='Files']");
											if (!section) return "no Files section";
											const heading = section.querySelector("h3");
											if (!heading || heading.textContent.trim() !== "Files") return "the heading is not Files";
											// New and Add files are in the title bar, and the search is
											// a glyph over the list until it is wanted.
											if (!document.querySelector("header button[data-new]")) return "no New in the title bar";
											if (![...document.querySelectorAll("header button")].some((el) => el.textContent.trim() === "Add files")) return "no Add files in the title bar";
											if (!section.querySelector("button[aria-label='Search files']")) return "no search over the list";
											// The selection is an explorer's: Ctrl A, then the bar counts it.
											rows()[0].focus();
											rows()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", ctrlKey: true, bubbles: true }));
											await wait(300);
											const count = section.querySelector("[aria-live=polite]")?.textContent.trim() ?? "";
											if (!/^\\d+ of \\d+ selected$/.test(count)) return "Ctrl A did not select every file: " + count;
											rows()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(200);
											return "ok";
										})()`,
									)) as string;
									if (opened !== "ok") throw new Error(`Smoke: Files: ${opened}`);
								}
								if (screen === "Styled mail") {
									// Styled mail is a column beside the mailbox, opened from Mail's
									// New menu: what a new styled mail can start from (decision 85).
									// The two saved designs are the example a first install is given
									// and the hand-written one the walk made.
									const pane = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const plus = document.querySelector("header button[data-new]");
											if (!plus) return "no New in the title bar";
											plus.click();
											await wait(300);
											const item = [...document.querySelectorAll("[role=menuitem]")].find((el) => el.textContent.trim().startsWith("Styled mail"));
											if (!item) return "no Styled mail in Mail's New menu";
											item.click();
											await wait(900);
											const aside = document.querySelector("aside[aria-label='Styled mail']");
											if (!aside) return "the styled mail column did not open";
											const cards = () => [...aside.querySelectorAll("ul[aria-label='Start from'] li")].map((el) => el.textContent);
											for (let tries = 0; tries < 30 && cards().length === 0; tries++) await wait(150);
											if (!cards().some((text) => text.includes("Herinnering betaling") && text.includes("Saved design"))) return "the saved design is not a card: " + cards().join(" | ");
											if (!cards().some((text) => text.includes("Voorbeeld met alle onderdelen"))) return "the example is not a card";
											const buttons = [...aside.querySelectorAll("button")].map((el) => el.textContent.trim());
											if (!buttons.includes("New, empty")) return "no New, empty";
											if (!buttons.includes("Use a copy")) return "no Use a copy";
											if (buttons.includes("Manage")) return "the column still offers Manage";
											for (let tries = 0; tries < 40 && aside.querySelectorAll("li iframe").length < 2; tries++) await wait(150);
											if (aside.querySelectorAll("li iframe").length < 2) return "a card does not show its message";
											if ([...aside.querySelectorAll("li iframe")].some((frame) => frame.getAttribute("sandbox") !== "")) return "a card's frame is not sandboxed";
											return "ok";
										})()`,
									)) as string;
									if (pane !== "ok") throw new Error(`Smoke: styled mail column ${pane}`);
									writeFileSync(joinPath(shotDir, `mail-styled-pane.png`), (await capture(window.webContents)).toPNG());
								}
								if (screen === "Page") {
									// Ctrl D on the page copies it with a picture of its own (decision
									// 104). The copy is looked at, then deleted, and the walk below opens
									// the original, whose picture still has to load.
									const themed = async (name: string) => {
										for (const theme of ["light", "dark"] as const) {
											nativeTheme.themeSource = theme;
											await window.webContents.executeJavaScript(
												`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
											);
											await new Promise((r) => setTimeout(r, 450));
											writeFileSync(joinPath(shotDir, `${name}-${theme}.png`), (await capture(window.webContents)).toPNG());
										}
									};
									const onCopy = (script: string) =>
										window.webContents.executeJavaScript(
											`(async () => {
												const wait = (ms) => new Promise((r) => setTimeout(r, ms));
												const until = async (find, tries = 40) => {
													for (let at = 0; at < tries; at++) {
														const found = find();
														if (found) return found;
														await wait(150);
													}
													return null;
												};
												const row = (text) => [...document.querySelectorAll("main[data-shown] [data-explorer-item]")].find((el) => el.textContent.includes(text));
												${script}
											})()`,
										) as Promise<string>;
									const duplicated = await onCopy(
										`const original = await until(() => row("Oak dining table, quote"));
										if (!original) return "the page is not on its client's Documents tab";
										window.__pageKey = original.getAttribute("data-explorer-item");
										original.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
										await wait(200);
										original.focus();
										original.dispatchEvent(new KeyboardEvent("keydown", { key: "d", code: "KeyD", ctrlKey: true, bubbles: true, cancelable: true }));
										if (!(await until(() => row("Oak dining table, quote (copy)")))) return "Ctrl D made no copy of the page";
										await wait(400);
										return "ok";`,
									);
									if (duplicated !== "ok") throw new Error(`Smoke: page copy: ${duplicated}`);
									await themed("page-copy-list");
									const opened = await onCopy(
										`row("Oak dining table, quote (copy)").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
										const picture = await until(() => document.querySelector("main[data-shown] figure img"));
										if (!picture) return "the copy shows no picture";
										const folder = /^app:[/][/]asset[/]page[/]([^/]+)[/]/.exec(picture.src)?.[1];
										if (!folder) return "the picture is not drawn from a page's folder";
										if (window.__pageKey.includes(folder)) return "the copy draws the original's picture";
										if (!(await until(() => picture.complete && picture.naturalWidth === 360))) return "the copy's picture did not load";
										if (!document.querySelector("main[data-shown] table")) return "the copy has no table";
										await wait(600);
										return "ok:" + folder;`,
									);
									if (!opened.startsWith("ok:")) throw new Error(`Smoke: page copy: ${opened}`);
									await themed("page-copy");
									await window.webContents.executeJavaScript(`window.juno.documents.remove(${JSON.stringify(opened.slice(3))})`);
									console.log("SMOKE_DEMO page copied with its picture");
									await click();
									await new Promise((r) => setTimeout(r, 800));
									const back = await openRecordDocuments("client");
									if (back !== "ok") throw new Error(`Smoke: after the page copy, ${back}`);
								}
								if (screen === "Page") {
									// A page opens from its client's Documents tab, with its table, and a
									// slash on the empty last line draws the block menu.
									const opened = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											await wait(500);
											const row = [...document.querySelectorAll("main[data-shown] [data-explorer-item]")].find((el) => el.textContent.includes("Oak dining table, quote"));
											if (!row) return "the page is not on its client's Documents tab";
											if (!row.textContent.includes("Page")) return "the row does not say it is a page";
											row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
											await wait(1100);
											const main = document.querySelector("main[data-shown]");
											if (!main.querySelector("[role=toolbar][aria-label=Format]")) return "no format toolbar";
											if (!main.querySelector("table")) return "the table is not drawn";
											// The toolbar draws a link and a picture button, a link in the text is a link,
											// and the picture is the file the page keeps.
											if (!main.querySelector("[role=toolbar] button[aria-label=Link]")) return "no link button";
											if (!main.querySelector("[role=toolbar] button[aria-label=Picture]")) return "no picture button";
											if (!main.querySelector("a[href='https://www.example.com/oak']")) return "the link in the text is gone";
											const picture = main.querySelector("figure img");
											if (!picture || !picture.src.startsWith("app://asset/page/")) return "the picture is not drawn from the page's folder";
											await new Promise((r) => (picture.complete ? r() : picture.addEventListener("load", r, { once: true })));
											if (picture.naturalWidth !== 360) return "the picture did not load";
											// Find reaches a table cell, which is an input and not text.
											document.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
											window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
											await wait(300);
											const findInput = document.querySelector("input[aria-label='Find']") ?? [...document.querySelectorAll("main[data-shown] input")].find((el) => /find/i.test(el.getAttribute("aria-label") ?? "") || /find/i.test(el.placeholder ?? ""));
											if (!findInput) return "the find bar did not open";
											const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
											setValue.call(findInput, "hardwax");
											findInput.dispatchEvent(new Event("input", { bubbles: true }));
											// The marks are drawn on an animation frame, which a busy machine can be late with.
											for (let tries = 0; tries < 20 && !main.querySelector("input[data-find]"); tries++) await wait(150);
											if (!main.querySelector("input[data-find]")) return "find did not reach the table cell (bar: " + (findInput.parentElement?.parentElement?.textContent ?? "") + ", value " + findInput.value + ", focused " + (document.activeElement === findInput) + ", cells with it " + [...main.querySelectorAll("input")].filter((el) => el.value.toLowerCase().includes("hardwax")).length + ", hidden " + document.visibilityState + ")";
											document.querySelector("button[aria-label='Close find']")?.click();
											await wait(300);
											const lines = [...main.querySelectorAll("[data-block-text]")];
											const last = lines[lines.length - 1];
											last.focus();
											document.execCommand("insertText", false, "/");
											await wait(400);
											if (!main.querySelector("[role=listbox][aria-label='Add a block']")) return "the slash menu did not open";
											return "ok";
										})()`,
									)) as string;
									if (opened !== "ok") throw new Error(`Smoke: page ${opened}`);
								}
								if (screen === "Agent") {
									// The requests tab is the default, and the pending request from
									// the agent call above has to be on it with its arguments.
									const shown = await window.webContents.executeJavaScript(
										`(() => {
											const text = document.querySelector("main[data-shown]").textContent;
											if (!text.includes("Waiting for you")) return "no waiting section";
											if (!text.includes("parked-by-agent")) return "the request is not shown";
											// A request is written in words: the mail it would send and
											// the records it names as buttons that open them, not ids.
											if (!text.includes("Offerte website") || !text.includes("Beste Laura")) return "the mail to send is not shown";
											if (!document.querySelector("main[data-shown] button[title^='Open ']")) return "no record is named as a link";
											// What has been answered stays in the list, with the sentence for each and, for a
											// mail the person sent, a way to read it.
											if (!text.includes("Answered")) return "no answered section";
											if (!text.includes("You rejected it at")) return "the rejected request is not answered";
											if (!text.includes("the request closed on its own")) return "the closed request is not answered";
											if (![...document.querySelectorAll("main[data-shown] button")].some((el) => el.textContent.trim() === "View mail")) return "no View mail on the closed request";
											if (text.includes("(id:") || /[0-9a-f]{8}-[0-9a-f]{4}-/.test(text.split("Technical details")[0])) return "a raw id is on a request";
											const approve = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Approve");
											return approve ? "ok" : "no approve button";
										})()`,
									);
									if (shown !== "ok") throw new Error(`Smoke: agent requests ${shown}`);
									// The send came from a connected client, so it offers a yes that
									// covers more (decision 96). Picked, it says what it covers.
									const offered = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											let group = null;
											for (let i = 0; i < 30 && !group; i++) {
												group = document.querySelector("main[data-shown] [role=radiogroup][aria-label='What your yes covers']");
												if (!group) await wait(150);
											}
											if (!group) return "the send offers no wider yes";
											const radios = [...group.querySelectorAll("[role=radio]")];
											if (radios.length < 2) return "only " + radios.length + " choices";
											if (radios[0].getAttribute("aria-checked") !== "true") return "the first choice is not the one picked";
											radios[1].click();
											await wait(500);
											const card = group.closest("article");
											if (!/Approve [0-9]+/.test(card.textContent)) return "the button does not say how many it approves";
											card.scrollIntoView({ block: "center" });
											await wait(500);
											return "ok";
										})()`,
									)) as string;
									if (offered !== "ok") throw new Error(`Smoke: agent grant choice ${offered}`);
									for (const theme of ["light", "dark"] as const) {
										nativeTheme.themeSource = theme;
										await window.webContents.executeJavaScript(
											`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
										);
										await new Promise((r) => setTimeout(r, 450));
										writeFileSync(joinPath(shotDir, `agent-grant-choice-${theme}.png`), (await capture(window.webContents)).toPNG());
									}
									await window.webContents.executeJavaScript(
										`document.querySelector("main[data-shown] [role=radiogroup][aria-label='What your yes covers'] [role=radio]")?.click()`,
									);
								}
								if (screen === "Projects") {
									// The cards, with the cover the seed set. A card with no image
									// would still draw, so this looks for the img rather than for
									// the tile: the thumbnail is served over app://asset, and a
									// policy that blocks it is exactly the failure worth catching.
									const grid = (await window.webContents.executeJavaScript(
										`(async () => {
											await new Promise((r) => setTimeout(r, 400));
											const main = document.querySelector("main[data-shown]");
											if (!document.querySelector("[role=group][aria-label=Layout]")) return "no layout switcher";
											const cards = main.querySelectorAll("ul > li > [data-list-row]");
											if (cards.length < 3) return "only " + cards.length + " cards";
											const image = main.querySelector("ul img");
											if (!image) return "no cover image on any card";
											if (!image.getAttribute("src").startsWith("app://asset/")) return "the cover is not served from the asset origin";
											if (!image.complete || image.naturalWidth === 0) return "the cover did not decode";
											if (!main.textContent.includes("Your own work")) return "the project with no client is not shown";
											return "ok";
										})()`,
									)) as string;
									if (grid !== "ok") throw new Error(`Smoke: projects ${grid}`);
								}
								if (screen === "Projects as a list") {
									// The other two layouts, which is the whole point of the
									// switcher. Going back to cards afterwards leaves the stored
									// preference where the record shot below expects it.
									const switched = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const main = document.querySelector("main[data-shown]");
											const group = document.querySelector("[role=group][aria-label=Layout]");
											if (!group) return "no layout switcher";
											const button = (label) => [...group.querySelectorAll("button")].find((el) => el.getAttribute("aria-label") === label);
											if (!button("List")) return "no list layout";
											button("List").click();
											await wait(500);
											if (!document.querySelector("main[data-shown] table tbody tr")) return "the list layout drew no rows";
											if (document.querySelector("main[data-shown] table img")) return "the list layout still draws thumbnails";
											button("Rows").click();
											await wait(500);
											if (!document.querySelector("main[data-shown] table img")) return "the rows layout draws no thumbnails";
											return "ok";
										})()`,
									)) as string;
									if (switched !== "ok") throw new Error(`Smoke: project layouts ${switched}`);
								}
								if (screen === "Project record") {
									// A conversation filed under the project, the way a person files one
									// from the reader's menu, so the project's Mail section has a row.
									const smokeThreads = await import("./main/services/mail-threads");
									const smokeProjects = await import("./main/services/projects");
									const ownProject = (await smokeProjects.list({})).find((project) => project.name.includes("Juno"));
									const [filedThread] = await smokeThreads.listThreads({ limit: 1 });
									if (!ownProject || !filedThread) throw new Error("Smoke: no project or thread to file together");
									await smokeThreads.linkProject(filedThread.id, ownProject.id);
									const smokeTime = await import("./main/services/time-entries");
									for (const [day, minutes, note] of [
										["2026-09-12", 60, "Contract and measurements"],
										["2026-09-24", 240, "Assembly"],
										["2026-10-02", 180, "Delivery and fitting"],
									] as const) {
										await smokeTime.create({ projectId: ownProject.id, startedAt: `${day}T09:00:00.000Z`, durationMinutes: minutes, note });
									}
									// A file of the project's own, so its Documents section has a row to preview from.
									const smokeImports = await import("./main/services/document-import");
									await smokeImports.importFile({
										source: { kind: "bytes", fileName: "Smoke measurements.txt", data: new TextEncoder().encode("Maten van de kast.\n") },
										projectId: ownProject.id,
									});
									const opened = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const group = document.querySelector("[role=group][aria-label=Layout]");
											const cards = group ? [...group.querySelectorAll("button")].find((el) => el.getAttribute("aria-label") === "Cards") : null;
											if (cards) { cards.click(); await wait(400); }
											const own = [...document.querySelectorAll("main[data-shown] ul > li > [data-list-row]")].find((el) => el.textContent.includes("Juno"));
											if (!own) return "no card for the project with no client";
											own.click();
											await wait(800);
											const main = document.querySelector("main[data-shown]");
											// A project opens on Activity: the details, links, commands and
											// notes, then the timeline under them.
											const first = main.querySelector("[role=tab]");
											if (!first || first.textContent.trim() !== "Activity") return "the project does not open on Activity";
											if (first.getAttribute("aria-selected") !== "true") return "Activity is not the open tab";
											if (!main.textContent.includes("Repository")) return "the links are not shown";
											if (!main.textContent.includes("npm run dev")) return "the commands are not shown";
											const tab = (name) => [...main.querySelectorAll("[role=tab]")].find((el) => el.textContent.trim().replace(/\\d+$/, "") === name);
											for (const name of ["Activity", "Documents", "Mail", "Time", "Calendar"]) {
												if (!tab(name)) return "no " + name + " tab";
											}
											if (tab("Overview") || tab("Timeline")) return "the project still has an Overview or a Timeline tab";
											if (!main.querySelector("button[aria-label='Add to this project']")) return "no Add menu";
											const notes = main.querySelector("[aria-label='Project notes']");
											if (!notes) return "no notes editor on the project";
											if (!notes.textContent.includes("Release notes")) return "the notes editor does not show the stored notes";
											if (!main.textContent.includes("Details")) return "no details column";
											if (main.querySelector("section[aria-label='Project files']")) return "the project files are still on the Activity tab";
											if (!main.textContent.includes("Repository")) return "the links are not shown";
											if (!main.textContent.includes("npm run dev")) return "the commands are not shown";
											if (main.textContent.includes("Dates and reminders")) return "the old dates section is still on the first tab";

											// The Mail tab lists the filed conversation.
											tab("Mail").click();
											await wait(700);
											if (!main.textContent.includes("Linked mail")) return "no linked mail card";
											if (!main.textContent.includes(${JSON.stringify(filedThread.subject)})) return "the filed conversation is not listed on the project";
											if (!main.textContent.includes("Mail stays in your mailbox")) return "no mailbox line on the mail tab";

											// The Time tab: the entries the smoke wrote, and the timer.
											tab("Time").click();
											await wait(700);
											if (!main.textContent.includes("Time entries")) return "no time entries card";
											if (!main.textContent.includes("Delivery and fitting")) return "the time entries are not listed";
											if (![...main.querySelectorAll("button")].find((el) => el.textContent.trim() === "Start timer")) return "no start timer button";

											// The timeline under the details on Activity reads the records back.
											tab("Activity").click();
											await wait(700);
											if (!main.textContent.includes("Project created")) return "no created line on the timeline";
											if (!main.textContent.includes("Time entry:")) return "no time entry on the timeline";

											// The Calendar tab: adding an event opens a page, and back returns to the tab.
											tab("Calendar").click();
											await wait(700);
											const addEvent = [...main.querySelectorAll("button")].find((el) => el.textContent.trim() === "Add event");
											if (!addEvent) return "no add event button on the project";
											// Adding an event opens the new event window (decision 60), which
											// the main process checks after this step. The tab stays put.
											addEvent.click();
											await wait(900);
											// The window is modal and takes focus, which closes any menu the
											// page opens next, so it is closed here once it has been seen.
											await window.juno.window.closeNewRecord(false);
											await wait(400);
											if (!document.querySelector("main[data-shown]").textContent.includes("Events and reminders linked to this project")) return "the calendar tab did not stay after adding an event";
											document.querySelector("main[data-shown] [role=tab]").click();
											await wait(500);

											// The "..." and Add menus are the platform's now (decision 59), drawn by
											// the main process, so the page can only prove the two buttons are there.
											if (!document.querySelector("header button[aria-label='More project actions']")) return "no actions menu";
											if (!main.querySelector("button[aria-label='Add to this project']")) return "no add menu";

											// The Documents tab holds the documents and, under them, the project's own files.
											tab("Documents").click();
											await wait(900);
											if (!main.querySelector("section[aria-label^='Documents of']")) return "no documents on the project's Documents tab";
											if (!main.querySelector("section[aria-label='Project files']")) return "the project files are not on the Documents tab";
											// Where the files are kept is one answer this screen still gives, from the files section.
											const otherWays = main.querySelector("button[aria-label='Other ways to add a file']");
											if (!otherWays) return "no other ways to add a file";
											otherWays.click();
											await wait(300);
											const where = [...document.querySelectorAll("[role=menuitem]")].find((el) => el.textContent.trim() === "Where the files are kept");
											if (!where) return "the menu does not say where the files are";
											where.click();
											await wait(600);
											const dialog = document.querySelector("[role=dialog]");
											if (!dialog) return "no storage dialog";
											if (!dialog.textContent.includes("Choose a folder")) return "the storage dialog offers no way to move it";
											return "ok";
										})()`,
									)) as string;
									if (opened !== "ok") throw new Error(`Smoke: project record ${opened}`);
									await expectNewRecordWindow("event", "Add event on a project", "projectId=");
									// Every tab and both menus, in both themes, with the storage dialog
									// closed first. The timer runs for the Time tab shots, so the title bar
									// pill is in them, and it is stopped again afterwards.
									await window.webContents.executeJavaScript(
										`(async () => {
											document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await new Promise((r) => setTimeout(r, 500));
										})()`,
									);
									const timeService = await import("./main/services/time-entries");
									if (shotDir) {
										const shoot = async (name: string, before: string, after = "") => {
											for (const theme of ["light", "dark"] as const) {
												nativeTheme.themeSource = theme;
												await window.webContents.executeJavaScript(
													`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
												);
												await window.webContents.executeJavaScript(`(async () => { ${before} })()`);
												await new Promise((r) => setTimeout(r, 450));
												writeFileSync(joinPath(shotDir, `project-${name}-${theme}.png`), (await capture(window.webContents)).toPNG());
												if (after) await window.webContents.executeJavaScript(`(async () => { ${after} })()`);
											}
										};
										const clickTab = (label: string) =>
											`const t = [...document.querySelectorAll("main[data-shown] [role=tab]")].find((el) => el.textContent.trim().replace(/\\d+$/, "") === ${JSON.stringify(label)}); t.click(); await new Promise((r) => setTimeout(r, 500));`;
										await shoot("activity", clickTab("Activity"));
										await shoot("documents", clickTab("Documents"));
										await shoot("mail", clickTab("Mail"));
										await shoot("calendar", clickTab("Calendar"));
										await timeService.start(ownProject.id, "Smoke timer");
										await shoot("time", clickTab("Time"));
										await timeService.stop();
										// The "..." and Add menus are native (decision 59), so they are not photographed.
									}
									// A document previewed from the project is drawn over it, and Escape
									// goes back to the same tab with the focus on the row and the page
									// scrolled where it was.
									const projectReturn = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const selectedTab = () => [...document.querySelectorAll("main[data-shown] [role=tab]")].find((el) => el.getAttribute("aria-selected") === "true")?.textContent.trim() ?? null;
											// The project's documents are on its Documents tab.
											[...document.querySelectorAll("main[data-shown] [role=tab]")].find((el) => el.textContent.trim().startsWith("Documents"))?.click();
											await wait(500);
											let row = null;
											for (let waited = 0; waited < 4000 && !row; waited += 100) {
												row = [...document.querySelectorAll("main[data-shown] [data-explorer-item]")].find((el) => el.textContent.includes("Smoke measurements"));
												if (!row) await wait(100);
											}
											if (!row) return "the project's Documents tab has no row for its file";
											const tab = selectedTab();
											row.scrollIntoView({ block: "center" });
											const scroller = [...document.querySelectorAll("main[data-shown] *")].find((el) => el.scrollTop > 0) ?? null;
											const top = scroller ? scroller.scrollTop : 0;
											row.focus();
											row.click();
											row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
											for (let waited = 0; waited < 4000 && !document.querySelector("[data-full-preview]"); waited += 100) await wait(100);
											if (!document.querySelector("[data-full-preview]")) return "a double click on a document row on the project opened no preview";
											await wait(400);
											document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(600);
											if (document.querySelector("[data-full-preview]")) return "Escape left the preview open";
											if (!document.querySelector("main[data-shown] [role=tablist]")) return "closing the preview did not return to the project";
											if (selectedTab() !== tab) return "closing the preview changed the project's tab from " + tab + " to " + selectedTab();
											if (document.activeElement !== row) return "closing the preview did not give the focus back to the row";
											if (scroller && Math.abs(scroller.scrollTop - top) > 2) return "closing the preview lost the scroll, " + scroller.scrollTop + " instead of " + top;
											return "ok";
										})()`,
									);
									if (projectReturn !== "ok") throw new Error(`Smoke: ${projectReturn}`);
									process.stdout.write("SMOKE_DEMO preview return from a project=ok\n");
								}
								if (screen === "Client record") {
									const opened = await window.webContents.executeJavaScript(
										`(async () => {
											// The list loads after the screen paints, and a busy machine
											// can take a few seconds, so wait for a row instead of looking once.
											let row = null;
											for (let waited = 0; waited < 5000 && !row; waited += 250) {
												row = document.querySelector("main[data-shown] table tbody tr[data-list-row]");
												if (!row) await new Promise((r) => setTimeout(r, 250));
											}
											if (!row) return "no client rows";
											row.click();
											// The record reads its details first, which a busy machine takes a while over.
											for (let waited = 0; waited < 5000 && !document.querySelector("main[data-shown] [role=tablist]"); waited += 250) await new Promise((r) => setTimeout(r, 250));
											const main = document.querySelector("main[data-shown]");
											if (!main.querySelector("[role=tablist]")) return "no tabs";
											// Dates and reminders belong to the client too: the section is
											// there, and adding one opens a page, not a dialog, and back
											// returns to the client.
											// The record opens on Activity. From 1280px the details and the
											// dates are in a column beside every tab; narrower, they are a tab.
											const firstTab = main.querySelector("[role=tab]");
											if (!firstTab || firstTab.textContent.trim() !== "Activity" || firstTab.getAttribute("aria-selected") !== "true") return "the client does not open on Activity";
											if (window.innerWidth >= 1280) {
												if (!main.querySelector("aside[aria-label=Details]")) return "no details column beside the client's tabs";
											} else {
												const details = [...main.querySelectorAll("[role=tab]")].find((el) => el.textContent.trim() === "Details");
												if (!details) return "no Details tab on a narrow window";
												details.click();
												await new Promise((r) => setTimeout(r, 500));
											}
											if (!main.textContent.includes("Dates and reminders")) return "no dates section on the client";
											// One Add beside the heading, and the menu says which.
											const add = [...main.querySelectorAll("section")]
												.find((el) => el.querySelector("h2")?.textContent.trim() === "Dates and reminders")
												?.querySelector("button[aria-haspopup=menu]");
											if (!add) return "no add button beside the client's dates";
											add.click();
											await new Promise((r) => setTimeout(r, 300));
											const addReminder = [...document.querySelectorAll("[role=menuitem]")].find((el) => el.textContent.trim().startsWith("Add reminder"));
											if (!addReminder) return "no add reminder item on the client";
											// Adding a reminder opens the new reminder window, prefilled with
											// the client, and the client stays where it is.
											addReminder.click();
											await new Promise((r) => setTimeout(r, 900));
											await window.juno.window.closeNewRecord(false);
											await new Promise((r) => setTimeout(r, 400));
											if (!document.querySelector("main[data-shown] [role=tablist]")) return "the client did not stay after adding a reminder";
											const timeline = [...main.querySelectorAll("[role=tab]")].find((el) => el.textContent.trim() === "Activity");
											if (!timeline) return "no activity tab";
											timeline.click();
											await new Promise((r) => setTimeout(r, 700));

											// The status beside the name is a button. Picking a status
											// it is not on already changes it and writes a timeline entry.
											const statusButton = main.querySelector("button[aria-label^='Change status for']");
											if (!statusButton) return "no status button";
											statusButton.click();
											await new Promise((r) => setTimeout(r, 300));
											const items = [...document.querySelectorAll("[role=menuitem]")];
											if (items.length === 0) return "no status menu";
											// An item with no check icon is not the current status.
											const pick = items.find((el) => !el.querySelector("svg"));
											if (!pick) return "every status is already picked";
											pick.click();
											await new Promise((r) => setTimeout(r, 700));
											if (!main.textContent.includes("Status changed from")) {
												return "no status change on the timeline";
											}
											return "ok";
										})()`,
									);
									if (opened !== "ok") throw new Error(`Smoke: client record ${opened}`);
									await expectNewRecordWindow("reminder", "Add reminder on a client", "clientId=");
									// The other tabs of the record (frames 90:8345, 90:8591, 90:8822
									// and 90:9064), then back to Activity, which the shot below shows.
									for (const tab of ["Projects", "Documents", "Mail", "Activity"]) {
										const switched = await window.webContents.executeJavaScript(
											`(async () => {
												const el = [...document.querySelectorAll("main[data-shown] [role=tab]")].find((t) => t.textContent.trim().startsWith(${JSON.stringify(tab)}));
												if (!el) return false;
												el.click();
												await new Promise((r) => setTimeout(r, 800));
												return true;
											})()`,
										);
										if (!switched) throw new Error(`Smoke: client record has no ${tab} tab`);
										if (tab === "Activity") break;
										for (const theme of ["light", "dark"] as const) {
											nativeTheme.themeSource = theme;
											await window.webContents.executeJavaScript(
												`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
											);
											await new Promise((r) => setTimeout(r, 400));
											const image = await capture(window.webContents);
											writeFileSync(joinPath(shotDir, `client-tab-${tab.toLowerCase()}-${theme}.png`), image.toPNG());
										}
										if (tab !== "Documents") continue;
										// A document previewed from the client's tab is drawn over the
										// client, and Escape goes back to the same tab with the focus
										// on the row it was opened from.
										const previewed = await window.webContents.executeJavaScript(
											`(async () => {
												const row = document.querySelector("main[data-shown] [data-explorer-item]");
												if (!row) return "no row";
												row.focus();
												row.click();
												row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
												for (let waited = 0; waited < 4000 && !document.querySelector("[data-full-preview]"); waited += 100) {
													await new Promise((r) => setTimeout(r, 100));
												}
												if (!document.querySelector("[data-full-preview]")) return "a double click on a document row on the client opened no preview";
												window.__previewRow = row.getAttribute("data-explorer-item");
												return "ok";
											})()`,
										);
										if (previewed === "no row") {
											process.stdout.write("SMOKE: the client has no document row, so the return from a preview was not checked\n");
											continue;
										}
										if (previewed !== "ok") throw new Error(`Smoke: ${previewed}`);
										await new Promise((r) => setTimeout(r, 600));
										for (const theme of ["light", "dark"] as const) {
											nativeTheme.themeSource = theme;
											await window.webContents.executeJavaScript(
												`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
											);
											await new Promise((r) => setTimeout(r, 400));
											writeFileSync(joinPath(shotDir, `client-document-preview-${theme}.png`), (await capture(window.webContents)).toPNG());
										}
										const returned = await window.webContents.executeJavaScript(
											`(async () => {
												document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
												await new Promise((r) => setTimeout(r, 600));
												if (document.querySelector("[data-full-preview]")) return "Escape left the preview open";
												const selected = [...document.querySelectorAll("main[data-shown] [role=tab]")].find((el) => el.getAttribute("aria-selected") === "true");
												if (!selected || !selected.textContent.trim().startsWith("Documents")) return "closing the preview did not return to the client's Documents tab";
												if (document.activeElement?.getAttribute("data-explorer-item") !== window.__previewRow) return "closing the preview did not give the focus back to the row";
												return "ok";
											})()`,
										);
										if (returned !== "ok") throw new Error(`Smoke: ${returned}`);
										process.stdout.write("SMOKE_DEMO preview return from a client=ok\n");
									}
								}
								if (screen === "Agent log") {
									const opened = await window.webContents.executeJavaScript(
										`(async () => {
											const tabs = [...document.querySelectorAll("[role=tab]")].map((el) => el.textContent.trim().replace(/\\d+$/, ""));
											if (tabs.join(",") !== "Requests,Log,Automations") return "the tabs are " + tabs.join(",");
											[...document.querySelectorAll("[role=tab]")].find((el) => el.textContent.trim().startsWith("Log")).click();
											await new Promise((r) => setTimeout(r, 700));
											const main = document.querySelector("main[data-shown]");
											if (!main.textContent.includes("kept for six months")) return "no log intro";
											const badges = [...main.querySelectorAll("tbody span")].map((el) => el.textContent.trim());
											if (!badges.includes("Read")) return "the log does not show a read";
											if (!badges.includes("Rejected")) return "the log does not show the rejected request";
											return "ok";
										})()`,
									);
									if (opened !== "ok") throw new Error(`Smoke: agent log ${opened}`);

										// The prompt a client's first connection raises, answered the
										// way a person answers it: the code is typed, not clicked. The
										// request is made through the service, as the listener does
										// when a client opens the authorisation page.
										const { createHash } = await import("node:crypto");
										const agentConnections = await import("./main/services/agent-connections");
										const redirectUri = "http://127.0.0.1:53682/callback";
										const smokeClient = agentConnections.registerClient({
											clientName: "Smoke client",
											redirectUris: [redirectUri],
										});
										const started = agentConnections.beginPairing({
											clientId: smokeClient.clientId,
											redirectUri,
											codeChallenge: createHash("sha256").update("smoke".repeat(10)).digest("base64url"),
											codeChallengeMethod: "S256",
											state: "smoke",
										});
										await new Promise((r) => setTimeout(r, 700));
										const prompt = (await window.webContents.executeJavaScript(
											`(() => document.querySelector("[role=dialog]")?.textContent ?? "")()`,
										)) as string;
										if (!prompt.includes("Smoke client") || !prompt.includes("Connect an app")) {
											throw new Error("Smoke: the connection prompt did not appear");
										}
										if (prompt.includes(started.code)) {
											throw new Error("Smoke: the connection prompt shows the code it is asking for");
										}
										for (const theme of ["light", "dark"] as const) {
											nativeTheme.themeSource = theme;
											await window.webContents.executeJavaScript(
												`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
											);
											await new Promise((r) => setTimeout(r, 300));
											const image = await capture(window.webContents);
											writeFileSync(joinPath(shotDir, `agent-pairing-${theme}.png`), image.toPNG());
										}
										// A wrong code first, which has to be refused and counted.
										window.webContents.focus();
										const wrong = started.code === "000000" ? "111111" : "000000";
										await window.webContents.insertText(wrong);
										await new Promise((r) => setTimeout(r, 700));
										const refused = (await window.webContents.executeJavaScript(
											`(() => document.querySelector("[role=dialog]")?.textContent ?? "")()`,
										)) as string;
										if (!refused.includes("2 tries left")) {
											throw new Error(`Smoke: a wrong code was not refused: ${refused}`);
										}
										await window.webContents.insertText(started.code);
										await new Promise((r) => setTimeout(r, 900));
										const gone = (await window.webContents.executeJavaScript(
											`document.querySelector("[role=dialog]") === null`,
										)) as boolean;
										const outcome = agentConnections.pairingStatus(started.pairingId);
										if (!gone || outcome.status !== "done" || outcome.denied) {
											throw new Error(`Smoke: typing the code did not let the client in: ${JSON.stringify(outcome)}`);
										}
										console.log("SMOKE_DEMO pairing=typed");
								}
								if (screen === "Clients") {
									// A notes field is CodeMirror now, not a textarea, and the only
									// way to know typing into one still reaches the document is to
									// type into one. The window that edits a client has one.
									// The client's "..." is the platform's menu (decision 59), which a page
									// cannot click, so Menu.popup is stood in for and chooses Edit.
									const realClientPopup = Menu.prototype.popup;
									Menu.prototype.popup = function (this: Menu, options) {
										this.items.find((item) => item.label === "Edit")?.click();
										options?.callback?.();
									};
									let editor: Electron.BrowserWindow;
									try {
										const reached = (await window.webContents.executeJavaScript(
											`(async () => {
												const wait = (ms) => new Promise((r) => setTimeout(r, ms));
												// A client of its own, so a bare install has one to open and a
												// demo run keeps its seeded four. It is removed again below.
												const made = await window.juno.clients.create({ name: "Notes smoke" });
												window.__notesSmokeClient = made.id;
												document.querySelector("nav button[data-nav=clients]").click();
												// The list reads again when it is shown, which a busy machine takes a while over.
												let row = null;
												for (let waited = 0; waited < 8000 && !row; waited += 250) {
													row = [...document.querySelectorAll("main[data-shown] table tbody tr[data-list-row]")].find((el) => el.textContent.includes("Notes smoke"));
													if (!row) await wait(250);
												}
												if (!row) return "no client row";
												row.click();
												await wait(700);
												const actions = document.querySelector("button[aria-label$=' actions']");
												if (!actions) return "no client actions menu";
												actions.click();
												return "ok";
											})()`,
										)) as string;
										if (reached !== "ok") throw new Error(`Smoke: notes editor ${reached}`);
										editor = await openedRecordWindow("edit client");
									} finally {
										Menu.prototype.popup = realClientPopup;
									}

									const noted = (await editor.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const label = [...document.querySelectorAll("label")].find((el) => el.textContent.trim() === "Notes");
											if (!label) return "no notes label";
											const content = document.getElementById(label.htmlFor);
											if (!content) return "no notes editor";
											content.focus();
											document.execCommand("insertText", false, "# Smoke run heading with **bold** text");
											await wait(300);
											if (!content.closest(".cm-editor") || !content.classList.contains("cm-content")) {
												return "the notes field is not a CodeMirror editor";
											}
											if (!content.textContent.includes("Smoke run heading") || !content.textContent.includes("bold")) {
												return "the typed text did not land";
											}
											// The whole point of the editor: the markup is visible on the
											// line the cursor is on and hidden everywhere else. Typing a
											// second line moves the cursor off the first, so the hash and
											// the asterisks should stop being in the document at all,
											// because hiding them is a replace decoration rather than a
											// colour. Asserting it here is the only place that would
											// notice the decorations silently stopping.
											document.execCommand("insertText", false, String.fromCharCode(10) + "plain second line");
											await wait(400);
											const shown = content.textContent;
											if (shown.includes("**")) return "the emphasis markers stayed visible off the cursor line";
											if (shown.includes("# Smoke")) return "the heading hash stayed visible off the cursor line";
											if (!shown.includes("Smoke run heading")) return "hiding the markup took the heading text with it";
											return "ok";
										})()`,
									)) as string;
									if (noted !== "ok") throw new Error(`Smoke: notes editor ${noted}`);

									const notesImage = await capture(editor.webContents);
									writeFileSync(joinPath(shotDir, `notes-editor.png`), notesImage.toPNG());

									// Leaves without saving: the client list this screen is about to
									// be photographed against has to stay exactly the seeded four. The
									// rail entry brings the list back from the client that was open.
									(await import("./main/windows")).closeNewRecordWindow(false);
									await new Promise((r) => setTimeout(r, 600));
									await window.webContents.executeJavaScript(
										`window.juno.clients.remove(window.__notesSmokeClient)`,
									);
									await window.webContents.executeJavaScript(
										`document.querySelector("nav button[data-nav=clients]").click()`,
									);
									await new Promise((r) => setTimeout(r, 600));
								}
								if (screen === "Client documents" || screen === "Project documents") {
									const client = screen === "Client documents";
									const prefix = client ? "client-documents-" : "project-documents-";
									const shoot = async (name: string, settle = 400) => {
										for (const theme of ["light", "dark"] as const) {
											nativeTheme.themeSource = theme;
											await window.webContents.executeJavaScript(
												`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
											);
											await new Promise((r) => setTimeout(r, settle));
											writeFileSync(joinPath(shotDir, `${name}-${theme}.png`), (await capture(window.webContents)).toPNG());
										}
									};
									const step = async (what: string, script: string) => {
										const result = (await window.webContents.executeJavaScript(
											`(async () => {
												const wait = (ms) => new Promise((r) => setTimeout(r, ms));
												const rows = () => [...document.querySelectorAll("main[data-shown] [data-explorer-item]")];
												const row = (text) => rows().find((el) => el.textContent.includes(text));
												const until = async (find, tries = 40) => {
													for (let at = 0; at < tries; at++) {
														const found = find();
														if (found) return found;
														await wait(150);
													}
													return null;
												};
												${script}
											})()`,
										)) as string;
										if (result !== "ok") throw new Error(`Smoke: ${screen} ${what}: ${result}`);
									};

									// The tab as a list, with the bar the frames draw: the heading and a
									// count, then the view switch, New and Add files. A client's
									// list names the project of each document in a column of its own.
									await step(
										"list",
										`const section = document.querySelector("main[data-shown] section[aria-label^='Documents of']");
										if (!section) return "no Documents tab";
										const list = section.querySelector("[role=group][aria-label=Layout] button[aria-label=List]");
										if (!list) return "no view switch on the tab";
										if (list.getAttribute("aria-pressed") !== "true") list.click();
										await wait(300);
										for (const label of ["Add files"]) {
											if (![...section.querySelectorAll("button")].some((el) => el.textContent.trim() === label)) return "no " + label + " on the tab";
										}
										if (!section.querySelector("button[aria-label='New document']")) return "no New on the tab";
										const headers = [...section.querySelectorAll(".sticky > *")].map((el) => el.textContent.trim());
										const wanted = ${JSON.stringify(client)} ? ["Name", "Project", "Type", "Size", "Modified", "Status"] : ["Name", "Type", "Size", "Modified", "Status"];
										if (headers.join(",") !== wanted.join(",")) return "the columns are " + headers.join(",");
										const file = await until(() => row(${JSON.stringify(client ? "Prijzen hout 2026" : "PDF")}));
										if (!file) return "the tab does not list its files";
										if (${JSON.stringify(client)} && !rows().some((el) => el.textContent.includes("Ontwikkelovereenkomst site"))) return "the client's list does not name a project's document";
										const box = file.getBoundingClientRect();
										if (Math.round(box.height) !== 36) return "a row is " + Math.round(box.height) + "px tall";
										return "ok";`,
									);
									await shoot(prefix + "list");

									// Ctrl A selects every row, Escape lets go.
									await step(
										"selection",
										`const first = rows()[0];
										first.focus();
										first.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", ctrlKey: true, bubbles: true }));
										await wait(200);
										const held = rows().filter((el) => el.getAttribute("aria-selected") === "true").length;
										if (held !== rows().length) return "Ctrl A selected " + held + " of " + rows().length;
										// Cancelable, as a real key press is: the list takes it, and the record behind it stays open.
										first.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
										await wait(200);
										if (rows().some((el) => el.getAttribute("aria-selected") === "true")) return "Escape did not let the selection go";
										return "ok";`,
									);

									// The same list as tiles, with the pictures they draw.
									await step(
										"tiles",
										`const tiles = document.querySelector("main[data-shown] section[aria-label^='Documents of'] [role=group][aria-label=Layout] button[aria-label=Tiles]");
										if (!tiles) return "no tile layout";
										tiles.click();
										await wait(400);
										const picture = await until(() => document.querySelector("main[data-shown] [data-explorer-item] img"), 60);
										if (!picture) return "no tile drew a picture of its file";
										await wait(900);
										return "ok";`,
									);
									await shoot(prefix + "tiles");
									await step(
										"back to the list",
										`document.querySelector("main[data-shown] section[aria-label^='Documents of'] [role=group][aria-label=Layout] button[aria-label=List]").click();
										await wait(400);
										return rows().length > 0 ? "ok" : "the list came back empty";`,
									);

									// A preview of each kind: a PDF in the viewer, Word as its page, a workbook as cells, a picture.
									const preview = async (name: string, find: string, ready: string, painted = false) => {
										await step(
											`preview of ${name}`,
											`// Only a preview that is open is closed: Escape on the tab itself would close the record.
											if (document.querySelector("[data-full-preview]")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(300);
											const target = await until(() => row(${JSON.stringify(find)}));
											if (!target) return "no row for " + ${JSON.stringify(find)};
											target.click();
											target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
											const shown = await until(() => document.querySelector("[data-full-preview]"));
											if (!shown) return "a double click did not open the preview";
											const drawn = await until(() => document.querySelector("[data-full-preview] " + ${JSON.stringify(ready)}), 60);
											if (!drawn) return "the preview drew no " + ${JSON.stringify(ready)};
											const details = document.querySelector("[data-full-preview] aside[aria-label=Details]");
											if (details && ${JSON.stringify(name)} === "pdf") {
												for (const heading of ["Details", "Versions", "Timeline"]) {
													if (![...details.querySelectorAll("h3")].some((el) => el.textContent.startsWith(heading))) return "the column has no " + heading;
												}
											}
											await wait(500);
											return "ok";`,
										);
										if (painted) {
											// A page in a sandboxed frame is opaque to the window and to the main
											// process alike (no script can be run in it), so the pixels are the proof:
											// the frame exists well before its text is painted, and a grey page with
											// nothing on it is the state this waits out.
											const box = (await window.webContents.executeJavaScript(
												`(() => { const r = document.querySelector("[data-full-preview] iframe").getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; })()`,
											)) as { x: number; y: number; width: number; height: number };
											let inked = false;
											for (let attempt = 0; attempt < 50 && !inked; attempt++) {
												const pixels = (await window.webContents.capturePage(box)).toBitmap();
												// BGRA. Text on the white page is dark and nothing else in the frame is.
												for (let at = 0; at + 3 < pixels.length && !inked; at += 4) {
													inked = pixels[at]! < 90 && pixels[at + 1]! < 90 && pixels[at + 2]! < 90;
												}
												if (!inked) await new Promise((r) => setTimeout(r, 150));
											}
											if (!inked) throw new Error(`Smoke: documents tab preview of ${name}: the page stayed empty`);
										}
										await shoot(`${prefix}preview-${name}`);
									};
									/** A canvas is there before anything is drawn on it, so its pixels are the proof, as a frame's are. */
									const drawnCanvas = async (name: string) => {
										const box = (await window.webContents.executeJavaScript(
											`(() => { const r = document.querySelector("[data-full-preview] canvas").getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; })()`,
										)) as { x: number; y: number; width: number; height: number };
										for (let attempt = 0; attempt < 30; attempt++) {
											const pixels = (await window.webContents.capturePage(box)).toBitmap();
											let different = 0;
											for (let at = 0; at + 3 < pixels.length; at += 4) {
												if (Math.abs(pixels[at]! - pixels[0]!) + Math.abs(pixels[at + 1]! - pixels[1]!) + Math.abs(pixels[at + 2]! - pixels[2]!) > 60) different += 1;
											}
											if (different > 200) return;
											await new Promise((r) => setTimeout(r, 150));
										}
										throw new Error(`Smoke: documents tab preview of ${name}: nothing was drawn`);
									};
									if (client) {
										// A preview of each kind: a workbook as cells, a picture, Word as its page, a PDF in the viewer.
										await preview("sheet", "Prijzen hout 2026", "table");
										await preview("image", "Werktekening tafel", "img");
										await preview("word", "Bestek keuken", "iframe", true);

										// The zoom (decision 83): the button, then the keys, then back to fit.
										await step(
											"zoom of the Word preview",
											`const label = () => document.querySelector("[data-full-preview] [data-zoom-label]")?.textContent ?? "";
											const start = label();
											if (!start) return "the Word preview has no zoom controls";
											document.querySelector("[data-full-preview] button[aria-label='Zoom in']").click();
											await wait(300);
											const zoomed = label();
											if (zoomed === start) return "Zoom in left the label at " + start;
											window.dispatchEvent(new KeyboardEvent("keydown", { key: "=", code: "Equal", ctrlKey: true, bubbles: true }));
											await wait(300);
											if (label() === zoomed) return "Ctrl and plus left the label at " + zoomed;
											const frame = document.querySelector("[data-full-preview] iframe");
											if (!frame || getComputedStyle(frame).zoom === "1") return "the page was not zoomed";
											return "ok";`,
										);
										await shoot(`${prefix}preview-word-zoomed`);
										await step(
											"zoom back to fit",
											`window.dispatchEvent(new KeyboardEvent("keydown", { key: "0", code: "Digit0", ctrlKey: true, bubbles: true }));
											await wait(300);
											const label = document.querySelector("[data-full-preview] [data-zoom-label]")?.textContent;
											return label === "100%" ? "ok" : "Ctrl and 0 left the label at " + label;`,
										);
										process.stdout.write("SMOKE_DEMO preview zoom=ok\n");
										await preview("pdf", "PDF", "canvas");
										// A PDF's text lies over its page, so it can be selected, and the page is counted.
										await step(
											"text of the PDF preview",
											`const text = await until(() => document.querySelector("[data-full-preview] .textLayer span"), 60);
											if (!text) return "the PDF has no text laid over its page";
											const indicator = document.querySelector("[data-full-preview] [data-page-indicator]")?.textContent ?? "";
											return /^Page 1 of [0-9]+$/.test(indicator.trim()) ? "ok" : "the page indicator reads " + indicator;`,
										);
										process.stdout.write("SMOKE_DEMO preview pdf text=ok\n");

										// The kinds decision 95 added. A page made by the main process sits in a frame
										// nothing can read, so it is proved by its pixels, as Word is; the rest by what
										// they put in the page.
										await preview("eml", "Bericht Peeters", "iframe", true);
										await preview("ics", "Afspraken oplevering", "iframe", true);
										await preview("vcf", "Contact Peeters", "iframe", true);
										await preview("font", "Lettertype Inter", "iframe", true);
										await preview("tsv", "Uren week", "table");
										await step(
											"cells of the TSV preview",
											`const cells = document.querySelector("[data-full-preview] table")?.textContent ?? "";
											return cells.includes("maandag") && cells.includes("dinsdag") ? "ok" : "the TSV shows " + cells.slice(0, 80);`,
										);
										await preview("ods", "Kostenraming", "table");
										await step(
											"cells of the ODS preview",
											`const cells = document.querySelector("[data-full-preview] table")?.textContent ?? "";
											return cells.includes("Hout") && cells.includes("1250") ? "ok" : "the ODS shows " + cells.slice(0, 80);`,
										);
										await preview("zip", "Tekeningen", "table");
										await step(
											"listing of the ZIP preview",
											`const cells = document.querySelector("[data-full-preview] table")?.textContent ?? "";
											return cells.includes("tekening-tafel.txt") && cells.includes("werkplaats.txt") ? "ok" : "the ZIP lists " + cells.slice(0, 80);`,
										);
										await preview("markdown", "Werkinstructies", "[data-selectable] h1");
										await step(
											"text of the Markdown preview",
											`const page = document.querySelector("[data-full-preview] [data-selectable] h1")?.closest("[data-selectable]");
											if (!page || !page.querySelector("li")) return "the Markdown has no list";
											return page.querySelector("h1").textContent.includes("Werkinstructies") && page.querySelector("strong") ? "ok" : "the Markdown heading or emphasis is missing";`,
										);
										await preview("audio", "Werkplaats geluid", "audio");
										await step(
											"player of the audio preview",
											`const player = await until(() => {
												const element = document.querySelector("[data-full-preview] audio");
												return element && Number.isFinite(element.duration) && element.duration > 0 ? element : null;
											}, 60);
											if (!player) return "the player never reported a duration";
											return Math.abs(player.duration - 1) < 0.2 ? "ok" : "the recording lasts " + player.duration + " seconds, not 1";`,
										);
										await preview("json", "Bestelling 1042", "[data-line]");
										await step(
											"folding of the JSON preview",
											`const lines = () => [...document.querySelectorAll("[data-full-preview] [data-line]")];
											const before = lines().length;
											if (!lines().some((line) => line.textContent.includes("1250.50"))) return "a number was not kept as it is written";
											[...document.querySelectorAll("[data-full-preview] button")].find((el) => el.textContent.trim() === "Collapse all").click();
											await wait(300);
											if (lines().length >= before) return "Collapse all folded nothing";
											[...document.querySelectorAll("[data-full-preview] button")].find((el) => el.textContent.trim() === "Expand all").click();
											await wait(300);
											return lines().length === before ? "ok" : "Expand all shows " + lines().length + " lines, not " + before;`,
										);
										await preview("xml", "Factuur 1042", "[data-line]");
										await preview("model", "Beugel tafelpoot", "canvas");
										await drawnCanvas("model");
										await preview("drawing", "Plan keuken", "canvas");
										await drawnCanvas("drawing");
										process.stdout.write("SMOKE_DEMO preview kinds=eml,ics,vcf,font,tsv,ods,zip,markdown,audio,json,xml,model,drawing ok\n");

										// Next and Previous go through the list, and Escape closes the preview.
										await step(
											"previous and next",
											`if (document.querySelector("[data-full-preview]")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(300);
											const first = await until(() => row("Afspraken levering"));
											if (!first) return "the tab does not list the note";
											first.click();
											first.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
											if (!(await until(() => document.querySelector("[data-full-preview]")))) return "the preview did not open";
											const next = await until(() => document.querySelector("[data-full-preview] button[aria-label='Next file']"));
											const before = document.querySelector("[data-full-preview] h2")?.textContent;
											if (!next) return "no next file";
											if (!next.disabled) {
												next.click();
												await wait(500);
												if (document.querySelector("[data-full-preview] h2")?.textContent === before) return "Next did not change the file";
											}
											window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(400);
											if (document.querySelector("[data-full-preview]")) return "Escape did not close the preview";
											const selected = [...document.querySelectorAll("main[data-shown] [role=tab]")].find((el) => el.getAttribute("aria-selected") === "true");
											return selected && selected.textContent.trim().startsWith("Documents") ? "ok" : "closing the preview did not return to the Documents tab";`,
										);

										// A dropped file that looks like one already kept is shown beside it first.
										await step(
											"comparison",
											`const text = "Levering van de eiken tafel op vrijdag in de voormiddag.\\nDe planken krijgen een week om te wennen in de werkplaats.\\nBel De Smet twee dagen vooraf.\\n";
											const file = new File([text], "Afspraken levering.txt", { type: "text/plain", lastModified: Date.now() });
											const transfer = new DataTransfer();
											transfer.items.add(file);
											const target = document.querySelector("main[data-shown] section[aria-label^='Documents of']");
											if (!target) return "no Documents tab to drop on";
											target.dispatchEvent(new DragEvent("dragover", { dataTransfer: transfer, bubbles: true, cancelable: true }));
											target.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
											// A slow read shows the flow saying what it reads first, so wait for the question itself.
											const flow = await until(() => {
												const shown = document.querySelector("[data-add-files]");
												return shown && [...shown.querySelectorAll("button")].some((el) => el.textContent.startsWith("Add as a new version")) ? shown : null;
											}, 60);
											if (!flow) return "the dropped file was not compared with the one already kept";
											if (!flow.textContent.includes("Afspraken levering")) return "the comparison does not name the document it looks like";
											if (![...flow.querySelectorAll("button")].some((el) => el.textContent.startsWith("Add as a new version"))) return "no way to add it as a version";
											const panes = await until(() => (flow.querySelectorAll("section pre").length === 2 ? true : null), 60);
											if (!panes) return "the two files are not shown side by side";
											return "ok";`,
										);
										await shoot("add-compare");
										// What differs, word by word: "een dag" kept, "twee dagen" coming in.
										await step(
											"the words that differ",
											`const flow = document.querySelector("[data-add-files]");
											const words = await until(() => [...flow.querySelectorAll("button")].find((el) => el.textContent.trim() === "What differs"), 60);
											if (!words) return "the comparison offers no way to see what differs";
											words.click();
											const view = await until(() => flow.querySelector("section[aria-label='What differs']"), 30);
											if (!view) return "what differs is not shown";
											const added = [...view.querySelectorAll("ins")].map((el) => el.textContent).join(" ");
											const removed = [...view.querySelectorAll("del")].map((el) => el.textContent).join(" ");
											if (!added.includes("twee dagen") || !removed.includes("een dag")) return "the changed words are not marked: +" + added + " -" + removed;
											return "ok";`,
										);
										await shoot("add-compare-words");
										await step(
											"leaving the comparison",
											`const cancel = [...document.querySelectorAll("[data-add-files] button")].find((el) => el.textContent.trim() === "Cancel");
											if (!cancel) return "no way to cancel";
											cancel.click();
											await wait(500);
											return document.querySelector("[data-add-files]") ? "the comparison stayed open" : "ok";`,
										);
									} else {
										await preview("pdf", "PDF", "canvas");
										await step(
											"closing the preview",
											`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(400);
											return document.querySelector("[data-full-preview]") ? "Escape did not close the preview" : "ok";`,
										);
									}
								}
								if (screen === "Styled mail") {
									// A styled mail is a mail (decision 85): "New, empty" makes a
									// draft and opens it on the canvas, what is typed saves itself
									// to Drafts, and it is found there, reopened and deleted like
									// any draft. A typecheck proves none of that.
									const shootThemes = async (name: string) => {
										for (const theme of ["light", "dark"] as const) {
											nativeTheme.themeSource = theme;
											await window.webContents.executeJavaScript(
												`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
											);
											await new Promise((r) => setTimeout(r, 400));
											writeFileSync(joinPath(shotDir, `${name}-${theme}.png`), (await capture(window.webContents)).toPNG());
										}
									};
									const started = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const until = async (find, tries = 40) => {
												for (let at = 0; at < tries; at++) {
													const found = find();
													if (found) return found;
													await wait(150);
												}
												return null;
											};
											const aside = document.querySelector("aside[aria-label='Styled mail']");
											const empty = [...aside.querySelectorAll("button")].find((el) => el.textContent.trim() === "New, empty");
											empty.click();
											const fields = await until(() => document.querySelector("[data-styled-fields]"));
											if (!fields) {
												const alert = document.querySelector("[role=alert]");
												return "New, empty opened no editor" + (alert ? ": " + alert.textContent.trim() : "");
											}
											if (!document.querySelector('button[aria-label="Drag to change the height of the sheet"]')) return "a new styled mail did not open on a canvas";
											if (!document.querySelector('button[aria-label="Hide the layers"]')) return "no layers column";
											if (![...document.querySelectorAll("h3")].some((el) => el.textContent.trim() === "Breakpoints")) return "no design panel";
											const labels = [...fields.querySelectorAll("label")].map((el) => el.textContent.trim());
											for (const wanted of ["To", "Subject"]) {
												if (!labels.some((text) => text.startsWith(wanted))) return "no " + wanted + " field over the canvas";
											}
											const buttons = [...fields.querySelectorAll("button")].map((el) => el.textContent.trim());
											if (!buttons.includes("Send") || !buttons.includes("Delete")) return "no Send and Delete over the canvas";
											if (!fields.querySelector('button[aria-label="Attach"]')) return "no attach button beside the subject";
											// Nothing was changed yet, so nothing was written and it says so.
											const status = () => document.querySelector("[data-styled-status]").textContent.trim();
											if (status() !== "Saved to drafts") return "a new styled mail says " + status();
											// The folders make way for it, and the title bar is the way back.
											if (!document.querySelector("header").textContent.includes("Styled mail")) return "the title bar does not say Styled mail";
											const subjectLabel = [...fields.querySelectorAll("label")].find((el) => el.textContent.trim().startsWith("Subject"));
											const subject = document.getElementById(subjectLabel.htmlFor);
											subject.focus();
											Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(subject, "Smoke styled mail");
											subject.dispatchEvent(new Event("input", { bubbles: true }));
											await wait(200);
											if (status() !== "Unsaved changes") return "typing a subject did not show as unsaved: " + status();
											if (!(await until(() => status() === "Saved to drafts", 40))) return "the subject was not saved by itself: " + status();
											subject.blur();
											return "ok";
										})()`,
									)) as string;
									if (started !== "ok") throw new Error(`Smoke: a new styled mail ${started}`);
									await shootThemes("mail-styled-new");

									const kept = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const until = async (find, tries = 40) => {
												for (let at = 0; at < tries; at++) {
													const found = find();
													if (found) return found;
													await wait(150);
												}
												return null;
											};
											// Nothing is selected on a new canvas, so one Escape closes it.
											window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											if (!(await until(() => !document.querySelector("[data-styled-fields]")))) return "Escape did not close the editor";
											// The column is where it was, and what was just written is the first thing to start from.
											const aside = await until(() => document.querySelector("aside[aria-label='Styled mail']"));
											if (!aside) return "the styled mail column did not come back";
											const card = await until(() => [...aside.querySelectorAll("ul[aria-label='Start from'] li")].find((el) => el.textContent.includes("Smoke styled mail")));
											if (!card) return "the draft is not a card to start from";
											if (!card.textContent.includes("Draft, edited today")) return "the card does not say it is a draft: " + card.textContent;
											if (aside.querySelector("ul[aria-label='Start from'] li") !== card) return "the newest styled mail is not listed first";
											return "ok";
										})()`,
									)) as string;
									if (kept !== "ok") throw new Error(`Smoke: a styled draft ${kept}`);
									await shootThemes("mail-styled-start-from");

									const reopened = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const until = async (find, tries = 40) => {
												for (let at = 0; at < tries; at++) {
													const found = find();
													if (found) return found;
													await wait(150);
												}
												return null;
											};
											const nav = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith("Drafts"));
											if (!nav) return "no drafts entry";
											nav.click();
											const row = await until(() => [...document.querySelectorAll("li[data-draft-kind=outbox]")].find((el) => el.textContent.includes("Smoke styled mail")));
											if (!row) return "the styled mail is not in Drafts";
											const badge = row.querySelector("[data-styled-badge]");
											if (!badge || badge.textContent.trim() !== "Styled") return "its row has no Styled badge";
											const plain = [...document.querySelectorAll("li[data-draft-kind=outbox]")].find((el) => el.textContent.includes("Met logo"));
											if (plain && plain.querySelector("[data-styled-badge]")) return "a plain draft carries the Styled badge";
											// A click on an unsent message opens it in its editor.
											row.click();
											const fields = await until(() => document.querySelector("[data-styled-fields]"));
											if (!fields) return "the draft did not reopen in the styled editor";
											if (document.querySelector("[contenteditable][aria-label=Message]")) return "the draft opened in the plain composer";
											const subjectLabel = [...fields.querySelectorAll("label")].find((el) => el.textContent.trim().startsWith("Subject"));
											if (document.getElementById(subjectLabel.htmlFor).value !== "Smoke styled mail") return "the reopened draft lost its subject";
											// Delete asks first, and Keep leaves it alone.
											const press = (root, text) => [...root.querySelectorAll("button")].find((el) => el.textContent.trim() === text);
											press(fields, "Delete").click();
											const ask = await until(() => document.querySelector("[role=dialog]"));
											if (!ask || !ask.textContent.includes("Delete this styled mail?")) return "Delete did not ask first";
											press(ask, "Keep").click();
											await wait(300);
											if (!document.querySelector("[data-styled-fields]")) return "Keep closed the editor";
											press(document.querySelector("[data-styled-fields]"), "Delete").click();
											const again = await until(() => document.querySelector("[role=dialog]"));
											press(again, "Delete").click();
											if (!(await until(() => !document.querySelector("[data-styled-fields]")))) return "deleting did not close the editor";
											await wait(600);
											if ([...document.querySelectorAll("li[data-draft-kind=outbox]")].some((el) => el.textContent.includes("Smoke styled mail"))) return "the deleted draft is still in Drafts";
											return "ok";
										})()`,
									)) as string;
									if (reopened !== "ok") throw new Error(`Smoke: a styled draft ${reopened}`);
									console.log("SMOKE_DEMO styled mail started empty, saved to Drafts, reopened and deleted");
								}
								if (screen === "Styled mail") {
									// A copy of a saved design, here the hand-written one the walk
									// made, which is read into a canvas when it is copied. One
									// document underneath every view (docs/editors.md section 2):
									// switching to Code has to show the very markup the canvas
									// compiles to, not a blank editor or a stale one.
									const edited = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const until = async (find, tries = 40) => {
												for (let at = 0; at < tries; at++) {
													const found = find();
													if (found) return found;
													await wait(150);
												}
												return null;
											};
											const aside = document.querySelector("aside[aria-label='Styled mail']");
											if (!aside) return "the styled mail column is not open";
											const card = await until(() => [...aside.querySelectorAll("ul[aria-label='Start from'] li")].find((el) => el.textContent.includes("Herinnering betaling")));
											if (!card) return "no card for the saved design";
											card.querySelector("button").click();
											await wait(200);
											if (card.querySelector("button").getAttribute("aria-current") !== "true") return "a click did not pick the card";
											[...aside.querySelectorAll("button")].find((el) => el.textContent.trim() === "Use a copy").click();
											const fields = await until(() => document.querySelector("[data-styled-fields]"));
											if (!fields) {
												const alert = document.querySelector("[role=alert]");
												return "Use a copy opened no editor" + (alert ? ": " + alert.textContent.trim() : "");
											}
											// What the design asked for is written out, to be written over in place.
											const subjectLabel = [...fields.querySelectorAll("label")].find((el) => el.textContent.trim().startsWith("Subject"));
											if (document.getElementById(subjectLabel.htmlFor).value !== "Herinnering: Document") return "the copy's subject is " + document.getElementById(subjectLabel.htmlFor).value;
											// Hand-written markup the canvas has no block for comes across as code, drawn as it reads.
											const written = () => fields.parentElement.textContent;
											if (!(await until(() => written().includes("Beste Aanspreking,")))) return "the copy does not write the greeting out";
											if (written().includes("{{")) return "the copy still has a placeholder on the canvas";
											const codeView = document.querySelector('button[title="The HTML under it"]');
											if (!codeView) return "no code view";
											codeView.click();
											const code = await until(() => {
												const editor = document.querySelector('[aria-label="Body HTML"]');
												return editor && editor.textContent.includes("Volgens mijn administratie") ? editor : null;
											});
											if (!code) return "the code view does not show the body the canvas compiles to";
											const canvasView = document.querySelector('button[title="The canvas"]');
											if (!canvasView) return "no canvas view";
											canvasView.click();
											await wait(400);
											if (![...document.querySelectorAll("h3")].some((el) => el.textContent.trim() === "Breakpoints")) return "no breakpoints in the panel";
											if (!document.querySelector('button[aria-label="Drag to change the height of the sheet"]')) return "no height handle";
											const addText = document.querySelector('button[aria-label="Add text"]');
											if (!addText) return "no insert bar";
											addText.click();
											await wait(400);
											// A new text opens for typing with its words selected, so what is
											// typed replaces them, the way Figma's text tool works.
											const typing = document.querySelector('[role=textbox][aria-label="Text"]');
											if (!typing || document.activeElement !== typing) return "a new text block did not open for typing";
											document.execCommand("insertText", false, "Welkom");
											typing.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(300);
											if (document.querySelector('[role=textbox][aria-label="Text"]')) return "Escape did not close the new text";
											if (!document.querySelector('button[aria-label="Hide Welkom"]')) return "what was typed did not replace the placeholder";
											if (!document.querySelector('select[aria-label="Width resizing"]')) return "the design panel did not follow the selection";

											// Type from the panel, checked on what the canvas actually draws
											// rather than on the control that was pressed.
											const familyLabel = [...document.querySelectorAll("label")].find((el) => el.textContent.trim() === "Font family");
											const family = familyLabel ? document.getElementById(familyLabel.htmlFor) : null;
											if (!family) return "no typography panel";
											const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
											setValue.call(family, "Georgia");
											family.dispatchEvent(new Event("change", { bubbles: true }));
											await wait(300);
											const italic = document.querySelector('button[aria-label="Italic"]');
											if (!italic) return "no italic toggle";
											italic.click();
											await wait(300);
											const textBlocks = () => [...document.querySelectorAll('[title="Double-click to edit the text"]')];
											const block = textBlocks().pop();
											if (!block) return "the text block is not on the canvas";
											const drawn = getComputedStyle(block);
											if (!drawn.fontFamily.includes("Georgia")) return "the canvas did not take the font";
											if (drawn.fontStyle !== "italic") return "the canvas did not take the italic";

											// The eye: a hidden layer leaves the canvas and comes back.
											const shownBefore = textBlocks().length;
											const hide = document.querySelector('button[aria-label="Hide Welkom"]');
											if (!hide) return "no eye on the layer";
											hide.click();
											await wait(300);
											if (textBlocks().length !== shownBefore - 1) return "hiding a layer left it on the canvas";
											const show = document.querySelector('button[aria-label="Show Welkom"]');
											if (!show) return "a hidden layer has no way back";
											show.click();
											await wait(300);
											if (textBlocks().length !== shownBefore) return "showing a layer did not bring it back";

											// In place, the way a text layer is edited in Figma.
											const target = textBlocks().pop();
											const box = target.getBoundingClientRect();
											target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: box.left + 4, clientY: box.top + 4 }));
											await wait(400);
											if (!document.querySelector('[role=toolbar][aria-label="Text format"]')) return "no format bar while editing";
											if (!document.querySelector('[role=textbox][aria-label="Text"]')) return "the text did not open for editing";
											return "ok";
										})()`,
									)) as string;
									if (edited !== "ok") throw new Error(`Smoke: styled mail editor ${edited}`);

									const inlineImage = await capture(window.webContents);
									writeFileSync(
										joinPath(shotDir, `styled-mail-inline-edit.png`),
										inlineImage.toPNG(),
									);

									// Escape in the text closes the text and nothing else: the block
									// stays selected, so the panel is still pointed at it below.
									const closedText = (await window.webContents.executeJavaScript(
										`(async () => {
											const editor = document.querySelector('[role=textbox][aria-label="Text"]');
											if (!editor) return "the text editor went away early";
											editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await new Promise((r) => setTimeout(r, 300));
											if (document.querySelector('[role=textbox][aria-label="Text"]')) return "Escape did not close the text";
											if (!document.querySelector('select[aria-label="Width resizing"]')) return "Escape in the text let go of the block";
											return "ok";
										})()`,
									)) as string;
									if (closedText !== "ok")
										throw new Error(`Smoke: styled mail editor ${closedText}`);

									for (const theme of ["light", "dark"] as const) {
										nativeTheme.themeSource = theme;
										await window.webContents.executeJavaScript(
											`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
										);
										await new Promise((r) => setTimeout(r, 400));
										const image = await capture(window.webContents);
										writeFileSync(
											joinPath(shotDir, `styled-mail-editor-${theme}.png`),
											image.toPNG(),
										);
									}

									await (await import("./main/smoke-variable-chips")).checkVariableChips({
										contents: window.webContents,
										shoot: async (name) => {
											for (const theme of ["light", "dark"] as const) {
												nativeTheme.themeSource = theme;
												await window.webContents.executeJavaScript(
													`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
												);
												await new Promise((r) => setTimeout(r, 400));
												writeFileSync(joinPath(shotDir, `${name}-${theme}.png`), (await capture(window.webContents)).toPNG());
											}
										},
									});

									// Resizing is Figma's and it is what the canvas draws: the block is
									// the element the section lays out, so a width of 100 is a box 100
									// wide, outlined as one, not a line across the frame. Then the
									// keyboard: duplicate, delete, undo, a tool key, and the list.
									const resized = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const drawn = () => [...document.querySelectorAll('[title="Double-click to edit the text"]')].find((el) => el.textContent.trim() === "Welkom");
											const block = drawn();
											if (!block) return "no Welkom block";
											block.click();
											await wait(200);
											const section = block.parentElement;
											const mode = () => document.querySelector('select[aria-label="Width resizing"]');
											if (!mode()) return "no width resizing";
											if ([...mode().options].map((option) => option.value).join(",") !== "fixed,hug,fill") return "the width modes are not all there";
											const setMode = async (value) => {
												const select = mode();
												Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, value);
												select.dispatchEvent(new Event("change", { bubbles: true }));
												await wait(300);
											};
											await setMode("hug");
											if (drawn().offsetWidth >= section.clientWidth - 48) return "hugging did not shrink the block to its text";
											const label = document.querySelector('label[title="Width"]');
											const width = label ? document.getElementById(label.htmlFor) : null;
											if (!width) return "no width field";
											if (Number(width.value) !== drawn().offsetWidth) return "the width field does not say how wide the block is drawn";
											const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
											width.focus();
											setValue.call(width, "100");
											width.dispatchEvent(new Event("input", { bubbles: true }));
											width.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
											width.blur();
											await wait(300);
											if (drawn().offsetWidth !== 100) return "a width of 100 is not drawn 100 wide";
											if (mode().value !== "fixed") return "typing a width did not make it fixed";
											if (!getComputedStyle(drawn()).outlineStyle.includes("solid")) return "the selection is not outlined on the block itself";
											return "ok";
										})()`,
									)) as string;
									if (resized !== "ok") throw new Error(`Smoke: styled mail editor ${resized}`);
									writeFileSync(
										joinPath(shotDir, `styled-mail-fixed-width.png`),
										(await capture(window.webContents)).toPNG(),
									);

									const filled = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const drawn = () => [...document.querySelectorAll('[title="Double-click to edit the text"]')].find((el) => el.textContent.trim() === "Welkom");
											const section = drawn().parentElement;
											const select = document.querySelector('select[aria-label="Width resizing"]');
											Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "fill");
											select.dispatchEvent(new Event("change", { bubbles: true }));
											await wait(300);
											if (Math.abs(drawn().offsetWidth - (section.clientWidth - parseFloat(getComputedStyle(section).paddingLeft) - parseFloat(getComputedStyle(section).paddingRight))) > 1) return "fill did not stretch the block across its section";
											return "ok";
										})()`,
									)) as string;
									if (filled !== "ok") throw new Error(`Smoke: styled mail editor ${filled}`);

									// A breakpoint: the canvas is drawn at its width, a change made
									// there stays there, and the default is untouched by it.
									const narrowed = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const drawn = () => [...document.querySelectorAll('[title="Double-click to edit the text"]')].find((el) => el.textContent.trim() === "Welkom");
											const sheet = () => {
												const handle = document.querySelector('button[aria-label="Drag to change the height of the sheet"]');
												return handle ? handle.parentElement.firstElementChild.textContent.trim() : "";
											};
											const row = (name) => [...document.querySelectorAll("button[aria-pressed]")].find((el) => el.textContent.trim() === name);
											const add = document.querySelector('button[aria-label="Add a breakpoint"]');
											if (!add) return "no way to add a breakpoint";
											add.click();
											await wait(400);
											if (!/^Phone 480 x/.test(sheet())) return "the canvas is not drawn at the new breakpoint: " + sheet();
											if (!drawn()) return "the block is not on the canvas at the breakpoint";
											const sizeLabel = document.querySelector('label[title="Font size"]');
											const size = sizeLabel ? document.getElementById(sizeLabel.htmlFor) : null;
											if (!size) return "no font size at the breakpoint";
											size.focus();
											Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(size, "12");
											size.dispatchEvent(new Event("input", { bubbles: true }));
											size.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
											size.blur();
											await wait(300);
											if (getComputedStyle(drawn()).fontSize !== "12px") return "a size set at the breakpoint is not on its canvas";
											row("Default").click();
											await wait(300);
											if (getComputedStyle(drawn()).fontSize === "12px") return "a change at the breakpoint reached the default";
											if (!/^Default /.test(sheet())) return "the default is not drawn at its own width: " + sheet();
											row("Phone").click();
											await wait(300);
											if (getComputedStyle(drawn()).fontSize !== "12px") return "the breakpoint lost its change";
											return "ok";
										})()`,
									)) as string;
									if (narrowed !== "ok") throw new Error(`Smoke: styled mail editor ${narrowed}`);
									writeFileSync(
										joinPath(shotDir, `styled-mail-breakpoint.png`),
										(await capture(window.webContents)).toPNG(),
									);

									// What is sent: the canvas with nothing around it, and the
									// breakpoint as a media query in its head.
									const sent = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const view = document.querySelector('button[title="The message as it will be sent"]');
											if (!view) return "no preview view";
											view.click();
											let frame = null;
											for (let tries = 0; tries < 30 && !frame; tries++) {
												await wait(150);
												frame = document.querySelector('iframe[title="Message preview"]');
											}
											if (!frame) return "the message did not render";
											const html = frame.getAttribute("srcdoc") || "";
											if (!html.includes("data-juno-canvas")) return "the preview is not the canvas";
											if (html.includes("border-top:3px")) return "the canvas is still sent in the house frame";
											if (!html.includes("@media only screen and (max-width:480px)")) return "the breakpoint is not in the message";
											if (!document.querySelector('[role=group][aria-label="Preview width"]')) return "the preview has no breakpoints to look at";
											return "ok";
										})()`,
									)) as string;
									if (sent !== "ok") throw new Error(`Smoke: styled mail editor ${sent}`);
									writeFileSync(
										joinPath(shotDir, `styled-mail-sent.png`),
										(await capture(window.webContents)).toPNG(),
									);

									// A colour the way Figma picks one, on the default again.
									const picked = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const canvas = document.querySelector('button[title="The canvas"]');
											if (!canvas) return "no canvas view";
											canvas.click();
											await wait(400);
											const row = [...document.querySelectorAll("button[aria-pressed]")].find((el) => el.textContent.trim() === "Default");
											if (!row) return "no default breakpoint";
											row.click();
											await wait(300);
											const addFill = document.querySelector('button[aria-label="Add fill"]');
											if (!addFill) return "no way to add a fill";
											addFill.click();
											await wait(300);
											const swatch = document.querySelector('button[aria-label="Pick fill"]');
											if (!swatch) return "the fill has no swatch";
											swatch.click();
											await wait(300);
											const picker = document.querySelector('[role=dialog][aria-label="Fill"]');
											if (!picker) return "the swatch did not open a picker";
											if (picker.querySelectorAll("[role=slider]").length !== 3) return "the picker has no square, hue and opacity";
											return "ok";
										})()`,
									)) as string;
									if (picked !== "ok") throw new Error(`Smoke: styled mail editor ${picked}`);
									writeFileSync(
										joinPath(shotDir, `styled-mail-color-picker.png`),
										(await capture(window.webContents)).toPNG(),
									);
									const closedPicker = (await window.webContents.executeJavaScript(
										`(async () => {
											document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
											await new Promise((r) => setTimeout(r, 300));
											if (document.querySelector('[role=dialog][aria-label="Fill"]')) return "Escape did not close the picker";
											if (!document.querySelector('select[aria-label="Width resizing"]')) return "Escape in the picker let go of the block";
											return "ok";
										})()`,
									)) as string;
									if (closedPicker !== "ok")
										throw new Error(`Smoke: styled mail editor ${closedPicker}`);

									const keyed = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const layerRows = () => [...document.querySelectorAll('button[title="Drag to reorder. Alt and an arrow move it too"]')];
											const blockRows = () => layerRows().filter((el) => el.dataset.layerKind === "block");
											const press = async (key, code, mods = {}) => {
												document.body.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods }));
												await wait(300);
											};
											if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
											const start = blockRows().length;
											const welkom = () => blockRows().filter((el) => el.textContent.trim() === "Welkom").length;
											await press("d", "KeyD", { ctrlKey: true });
											if (blockRows().length !== start + 1 || welkom() !== 2) return "Ctrl+D did not duplicate the block";
											await press("Delete", "Delete");
											if (blockRows().length !== start) return "Delete did not remove the selected block";
											await press("z", "KeyZ", { ctrlKey: true });
											if (blockRows().length !== start + 1) return "Ctrl+Z did not bring the deleted block back";
											await press("z", "KeyZ", { ctrlKey: true });
											if (blockRows().length !== start || welkom() !== 1) return "a second Ctrl+Z did not undo the duplicate";
											await press("Z", "KeyZ", { ctrlKey: true, shiftKey: true });
											if (blockRows().length !== start + 1) return "Ctrl+Shift+Z did not redo";
											await press("z", "KeyZ", { ctrlKey: true });
											await press("t", "KeyT");
											const typing = document.querySelector('[role=textbox][aria-label="Text"]');
											if (!typing || document.activeElement !== typing) return "T did not add a text open for typing";
											typing.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(300);
											if (blockRows().length !== start + 1) return "T did not add a block";
											await press("Backspace", "Backspace");
											if (blockRows().length !== start) return "Backspace did not remove the new block";
											await press("?", "Slash", { shiftKey: true });
											if (!document.querySelector('[role=region][aria-label="Keyboard shortcuts"]')) return "? did not open the list of shortcuts";
											return "ok";
										})()`,
									)) as string;
									if (keyed !== "ok") throw new Error(`Smoke: styled mail editor ${keyed}`);
									writeFileSync(
										joinPath(shotDir, `styled-mail-shortcuts.png`),
										(await capture(window.webContents)).toPNG(),
									);
									await window.webContents.executeJavaScript(
										`document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
									);
									await new Promise((r) => setTimeout(r, 300));

									// The toolbar floats over the canvas, a layer moves with Alt and an
									// arrow, and "Convert to HTML" turns the block that was just styled
									// into code the canvas draws exactly as it drew the block.
									const converted = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											if (!document.querySelector('[role=toolbar][aria-label="Canvas tools"]')) return "no floating toolbar";
											const layerRows = () => [...document.querySelectorAll('button[title="Drag to reorder. Alt and an arrow move it too"]')];
											const blockRows = () => layerRows().filter((el) => el.dataset.layerKind === "block");
											if (document.querySelector('[role=region][aria-label="Keyboard shortcuts"]')) return "Escape did not close the list of shortcuts";
											const tekst = blockRows().find((el) => el.textContent.trim() === "Welkom");
											if (!tekst) return "no layer for the text block";
											tekst.click();
											await wait(200);
											const before = blockRows().map((el) => el.textContent.trim());
											tekst.focus();
											tekst.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
											await wait(300);
											const after = blockRows().map((el) => el.textContent.trim());
											if (after.indexOf("Welkom") !== before.indexOf("Welkom") - 1) return "Alt and an arrow did not move the layer";
											const moved = blockRows().find((el) => el.textContent.trim() === "Welkom");
											moved.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
											await wait(300);
											if (blockRows().map((el) => el.textContent.trim()).join("|") !== before.join("|")) return "the layer did not move back";

											const convert = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Convert to HTML");
											if (!convert) return "no Convert to HTML";
											convert.click();
											for (let tries = 0; tries < 20 && document.querySelector('select[aria-label="Width resizing"]'); tries++) await wait(150);
											if (document.querySelector('select[aria-label="Width resizing"]')) return "the panel still shows the design controls";
											const field = (text) => {
												const label = [...document.querySelectorAll("label")].find((el) => el.textContent.trim() === text);
												return label ? document.getElementById(label.htmlFor) : null;
											};
											const html = field("HTML");
											const css = field("CSS");
											if (!html || !css) return "no HTML and CSS fields";
											if (!html.value.includes("Welkom")) return "the HTML field does not hold the block";
											if (!css.value.includes("font-style:italic")) return "the CSS field does not hold the block's style";
											// A text block converts to the paragraph it was sent as.
											const drawn = [...document.querySelectorAll("main[data-shown] p")].find((el) => el.textContent.trim() === "Welkom" && el.children.length === 0);
											if (!drawn) return "the converted block is not on the canvas";
											const style = getComputedStyle(drawn);
											if (!style.fontFamily.includes("Georgia") || style.fontStyle !== "italic") return "the converted block does not look the same";
											return "ok";
										})()`,
									)) as string;
									if (converted !== "ok") throw new Error(`Smoke: styled mail editor ${converted}`);
									writeFileSync(
										joinPath(shotDir, `styled-mail-code-block.png`),
										(await capture(window.webContents)).toPNG(),
									);

									// A container nests inside another (docs/editors.md section 2): F
									// while a container is selected lands the new one inside it. A
									// block added the same way lands in the nested
									// section, the layers show the nesting by depth, Alt and an arrow
									// still moves a block within its own parent, and the compiled message
									// carries the nesting through to a second `<section>`.
									const nested = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const press = async (key, code) => {
												document.body.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }));
												await wait(300);
											};
											const type = async (text) => {
												const editor = document.querySelector('[role=textbox][aria-label="Text"]');
												if (!editor) return false;
												document.execCommand("insertText", false, text);
												editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
												await wait(300);
												return true;
											};
											const containerRows = () => [...document.querySelectorAll('[data-layer-kind="container"]')];
											const blockRows = () => [...document.querySelectorAll('[data-layer-kind="block"]')];

											const top = containerRows().find((el) => el.dataset.layerDepth === "0");
											if (!top) return "no top-level container in the layers";
											top.click();
											await wait(200);
											const containersBefore = containerRows().length;
											await press("f", "KeyF");
											if (containerRows().length !== containersBefore + 1) return "F did not add a nested section";
											const nestedRow = containerRows().find((el) => el !== top && el.dataset.layerDepth !== "0");
											if (!nestedRow) return "the new section is not nested under the top-level one";

											const blocksBefore = blockRows().length;
											await press("t", "KeyT");
											if (!(await type("Genest"))) return "T did not open a new text for typing";
											if (blockRows().length !== blocksBefore + 1) return "T did not add a block";
											const first = blockRows().find((el) => el.textContent.trim() === "Genest");
											if (!first) return "the new block is not in the layers";
											if (first.dataset.layerDepth !== String(Number(nestedRow.dataset.layerDepth) + 1)) {
												return "the new block did not land inside the nested section";
											}

											// A second block beside the first, so Alt and an arrow has
											// something to reorder within that same parent.
											first.click();
											await wait(200);
											await press("t", "KeyT");
											if (!(await type("Tweede"))) return "T did not open a second text for typing";
											const second = blockRows().find((el) => el.textContent.trim() === "Tweede");
											if (!second || second.dataset.layerDepth !== first.dataset.layerDepth) {
												return "the second block did not land beside the first, in the same parent";
											}
											const siblings = () =>
												blockRows()
													.filter((el) => el.dataset.layerDepth === first.dataset.layerDepth)
													.map((el) => el.textContent.trim());
											const before = siblings();
											second.focus();
											second.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
											await wait(300);
											const after = siblings();
											if (after.indexOf("Tweede") !== before.indexOf("Tweede") - 1) {
												return "Alt and an arrow did not move the block within its nested parent";
											}

											// An apostrophe and an ampersand typed into a text go into the
											// message escaped once, and read as the same words again.
											second.click();
											await wait(200);
											await press("t", "KeyT");
											if (!(await type("Apostrof's & meer"))) return "T did not open a third text for typing";

											const view = document.querySelector('button[title="The message as it will be sent"]');
											if (!view) return "no preview view";
											view.click();
											// The frame may already exist from an earlier look at the
											// preview, so wait for its document to carry these edits
											// rather than for the frame itself.
											let html = "";
											for (let tries = 0; tries < 40; tries++) {
												await wait(150);
												const frame = document.querySelector('iframe[title="Message preview"]');
												html = frame ? frame.getAttribute("srcdoc") || "" : "";
												if (html.includes("Genest") && html.includes("Tweede") && html.includes("Apostrof")) break;
											}
											if (!html) return "the message did not render";
											if (!html.includes("Genest") || !html.includes("Tweede")) return "the compiled HTML does not carry the nested blocks";
											if (!html.includes("Apostrof&#39;s &amp; meer") || /&amp;#|&amp;amp;/.test(html)) return "an apostrophe or an ampersand was not escaped exactly once";
											// A section opened inside another before that one closes.
											if (!/<section[^>]*>(?:(?!<\\/section>)[\\s\\S])*<section/.test(html)) {
												return "the compiled HTML has no section nested inside another";
											}
											const canvasView = document.querySelector('button[title="The canvas"]');
											if (canvasView) {
												canvasView.click();
												await wait(300);
											}
											return "ok";
										})()`,
									) as string;
									if (nested !== "ok") throw new Error(`Smoke: styled mail editor ${nested}`);
									writeFileSync(joinPath(shotDir, `styled-mail-nested.png`), (await capture(window.webContents)).toPNG());

									// The toolbar's groups (TODO 4a). Every group has a button that adds
									// its last-used element and a chevron that opens its menu; both are
									// used here on the real toolbar, and so are the keys: a group's letter,
									// Shift with it for the menu, and an element's own key inside it. A
									// text is nested in a header, and the compiled message follows what
									// is added and what is changed in the design panel.
									// A screenshot in the theme the walk is in (dark, after the two
									// above) and in light, and back to dark: the new controls have to be
									// looked at in both.
									const shootBoth = async (name: string) => {
										writeFileSync(joinPath(shotDir, `${name}.png`), (await capture(window.webContents)).toPNG());
										for (const theme of ["light", "dark"] as const) {
											nativeTheme.themeSource = theme;
											await window.webContents.executeJavaScript(
												`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
											);
											await new Promise((r) => setTimeout(r, 400));
											if (theme === "light") writeFileSync(joinPath(shotDir, `${name}-light.png`), (await capture(window.webContents)).toPNG());
										}
									};

									const grouped = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const press = async (key, code, mods = {}, target = document.body) => {
												target.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods }));
												await wait(300);
											};
											const rows = (kind) => [...document.querySelectorAll('[data-layer-kind="' + kind + '"]')];
											const named = (kind, start) => rows(kind).find((el) => el.textContent.trim().startsWith(start));
											const type = async (text) => {
												const editor = document.querySelector("[role=textbox]");
												if (!editor) return false;
												document.execCommand("insertText", false, text);
												editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
												await wait(300);
												return true;
											};
											const compiled = async (has) => {
												document.querySelector('button[title="The message as it will be sent"]').click();
												let html = "";
												for (let tries = 0; tries < 40; tries++) {
													await wait(150);
													const frame = document.querySelector('iframe[title="Message preview"]');
													html = frame ? frame.getAttribute("srcdoc") || "" : "";
													if (has(html)) break;
												}
												document.querySelector('button[title="The canvas"]').click();
												await wait(300);
												return html;
											};
											const setSelect = async (labelText, value) => {
												const label = [...document.querySelectorAll("label")].find((el) => el.textContent.trim() === labelText);
												const select = label ? document.getElementById(label.htmlFor) : null;
												if (!select) return false;
												Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, value);
												select.dispatchEvent(new Event("change", { bubbles: true }));
												await wait(300);
												return true;
											};
											const openMenu = async (group) => {
												const chevron = document.querySelector('button[aria-label="' + group + ' menu"]');
												if (!chevron) return false;
												chevron.click();
												await wait(300);
												return document.querySelector('[role=menu][aria-label="' + group + ' menu"]') !== null;
											};
											const pick = async (id) => {
												const item = document.querySelector('[role=menuitem][data-element="' + id + '"]');
												if (!item) return false;
												item.click();
												await wait(300);
												return true;
											};

											for (const [group, name] of [["containers", "Containers"], ["text", "Text"], ["columns", "Columns"], ["media", "Media"], ["other", "Other"]]) {
												if (!document.querySelector('[data-tool-group="' + group + '"] button')) return "the toolbar has no " + name + " group";
												if (!document.querySelector('button[aria-label="' + name + ' menu"]')) return "the " + name + " group has no chevron";
											}

											// Containers: the key adds the last-used one, and Shift and F opens
											// the menu, where H is a header.
											const top = rows("container").find((el) => el.dataset.layerDepth === "0");
											if (!top) return "no top-level container to start from";
											top.click();
											await wait(200);
											const containers = rows("container").length;
											await press("f", "KeyF");
											if (rows("container").length !== containers + 1) return "F did not add a container";
											await press("F", "KeyF", { shiftKey: true });
											const menu = document.querySelector('[role=menu][aria-label="Containers menu"]');
											if (!menu) return "Shift+F did not open the Containers menu";
											if (!menu.contains(document.activeElement)) return "the menu did not take the focus";
											if (menu.querySelectorAll("[role=menuitem]").length !== 8) return "the Containers menu does not list its eight elements";
											const keys = [...menu.querySelectorAll("kbd")].map((el) => el.textContent.trim()).join("");
											if (keys !== "SDHFMAIN") return "the rows of the Containers menu do not show their keys: " + keys;
											await press("H", "KeyH", { shiftKey: true }, document.activeElement);
											if (document.querySelector("[role=menu]")) return "picking an element did not close the menu";
											if (rows("container").length !== containers + 2) return "H in the Containers menu did not add a header";
											const header = named("container", "Header");
											if (!header) return "the new header is not in the layers under its name";
											if (!header.textContent.includes("header")) return "the layers do not show the header tag";

											// A text in the header. A letter typed into the open text belongs to
											// the text, not to the toolbar.
											const blocks = () => rows("block");
											await press("t", "KeyT");
											const typing = document.querySelector('[role=textbox][aria-label="Text"]');
											if (!typing || document.activeElement !== typing) return "T did not add a text open for typing";
											const beforeTyping = rows("container").length;
											typing.dispatchEvent(new KeyboardEvent("keydown", { key: "f", code: "KeyF", bubbles: true, cancelable: true }));
											await wait(300);
											if (rows("container").length !== beforeTyping) return "a letter typed into a text added a container";
											if (!(await type("In de kop"))) return "the text closed early";
											const kop = blocks().find((el) => el.textContent.trim().startsWith("In de kop"));
											if (!kop) return "the text is not in the layers";
											if (kop.dataset.layerDepth !== String(Number(named("container", "Header").dataset.layerDepth) + 1)) {
												return "the text is not nested in the header";
											}
											const nestedHtml = await compiled((html) => html.includes("In de kop"));
											if (!/<header[^>]*>(?:(?!<\\/header>)[\\s\\S])*In de kop/.test(nestedHtml)) return "the compiled HTML has no header holding the text";

											// Text: the chevron and its menu, and the button that remembers.
											if (!(await openMenu("Text"))) return "the Text chevron did not open its menu";
											if (document.querySelectorAll("[role=menuitem]").length !== 14) return "the Text menu does not list its fourteen elements";
											if (!document.querySelector('[role=menuitem][data-element="button"]')) return "the Text menu has no Button";
											if (document.querySelector('button[aria-label="Add button"]')) return "the toolbar still has a Button tool of its own";
											if (!(await pick("h3"))) return "no Heading 3 in the Text menu";
											if (!(await type("Kopje"))) return "a new heading did not open for typing";
											const remembered = document.querySelector('[data-tool-group="text"] button').getAttribute("aria-label");
											if (remembered !== "Add heading 3") return "the Text button did not take the last-used element: " + remembered;
											const headingHtml = await compiled((html) => html.includes("Kopje"));
											if (!/<h3[^>]*>Kopje<\\/h3>/.test(headingHtml)) return "the compiled HTML has no h3";
											let stored = "";
											try { stored = window.localStorage.getItem("juno.mailTemplates.lastElements") || ""; } catch { stored = ""; }
											if (!stored.includes('"text":"h3"')) return "the last-used element was not remembered on this machine";

											// A tag changed in the design panel, within its group.
											blocks().find((el) => el.textContent.trim().startsWith("In de kop")).click();
											await wait(300);
											if (!(await setSelect("Text element", "blockquote"))) return "no Text element list in the design panel";
											const quote = await compiled((html) => html.includes("<blockquote"));
											if (!/<blockquote[^>]*>In de kop<\\/blockquote>/.test(quote)) return "changing the tag to blockquote did not reach the compiled HTML";
											if (!(await setSelect("Text element", "h4"))) return "no Text element list after the first change";
											const asHeading = await compiled((html) => html.includes("<h4"));
											if (!/<h4[^>]*>In de kop<\\/h4>/.test(asHeading)) return "a text turned into a heading did not compile as one";
											if (!(await setSelect("Text element", "ul"))) return "no Text element list after the second change";
											const asList = await compiled((html) => html.includes("<ul"));
											if (!/<ul[^>]*><li>In de kop<\\/li><\\/ul>/.test(asList)) return "a heading turned into a list did not compile as one";
											const kept = blocks().filter((el) => el.textContent.trim().startsWith("In de kop")).length;
											if (kept !== 1) return "changing the tag lost or copied the element";

											named("container", "Header").click();
											await wait(300);
											if (!(await setSelect("Container element", "footer"))) return "no Container element list in the design panel";
											const footerHtml = await compiled((html) => html.includes("<footer"));
											if (!/<footer[^>]*>(?:(?!<\\/footer>)[\\s\\S])*In de kop/.test(footerHtml)) return "changing the container to a footer did not reach the compiled HTML";
											if (/<header/.test(footerHtml)) return "the header is still sent as a header";
											if (!named("container", "Footer")) return "the layers still call the footer a header";

											// A list opens for typing like a text does, and what is typed stays
											// an item of it.
											await press("T", "KeyT", { shiftKey: true });
											if (!document.querySelector('[role=menu][aria-label="Text menu"]')) return "Shift+T did not open the Text menu";
											await press("U", "KeyU", { shiftKey: true }, document.activeElement);
											if (!(await type("Eerste punt"))) return "a new list did not open for typing";
											const listHtml = await compiled((html) => html.includes("Eerste punt"));
											if (!/<ul[^>]*><li>Eerste punt<\\/li><\\/ul>/.test(listHtml)) return "what was typed into a new list is not an item of it";
											return "ok";
										})()`,
									) as string;
									if (grouped !== "ok") throw new Error(`Smoke: styled mail editor ${grouped}`);
									await shootBoth("styled-mail-grouped");

									// Columns: added from the key and from the menu, with a cell chosen
									// as the place a new text lands, and rows and cells changed in the
									// design panel.
									const columned = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const press = async (key, code, mods = {}, target = document.body) => {
												target.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods }));
												await wait(300);
											};
											const rows = (kind) => [...document.querySelectorAll('[data-layer-kind="' + kind + '"]')];
											const type = async (text) => {
												const editor = document.querySelector("[role=textbox]");
												if (!editor) return false;
												document.execCommand("insertText", false, text);
												editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
												await wait(300);
												return true;
											};
											const compiled = async (has) => {
												document.querySelector('button[title="The message as it will be sent"]').click();
												let html = "";
												for (let tries = 0; tries < 40; tries++) {
													await wait(150);
													const frame = document.querySelector('iframe[title="Message preview"]');
													html = frame ? frame.getAttribute("srcdoc") || "" : "";
													if (has(html)) break;
												}
												document.querySelector('button[title="The canvas"]').click();
												await wait(300);
												return html;
											};
											const setNumber = async (title, value) => {
												const label = document.querySelector('label[title="' + title + '"]');
												const field = label ? document.getElementById(label.htmlFor) : null;
												if (!field) return false;
												field.focus();
												Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
												field.dispatchEvent(new Event("input", { bubbles: true }));
												field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
												field.blur();
												await wait(300);
												return true;
											};

											await press("c", "KeyC");
											if (rows("columns").length !== 1) return "C did not add a columns table";
											if (rows("cell").length !== 2) return "a new columns table does not have two cells";
											const chevron = document.querySelector('button[aria-label="Columns menu"]');
											chevron.click();
											await wait(300);
											const item = document.querySelector('[role=menuitem][data-element="columns"]');
											if (!item) return "the Columns menu has no columns";
											item.click();
											await wait(300);
											if (rows("columns").length !== 2 || rows("cell").length !== 4) return "the Columns menu did not add a second table";
											const tables = await compiled((html) => (html.match(/data-juno-columns/g) || []).length === 2);
											if (!/<table[^>]*role="presentation"[^>]*data-juno-columns/.test(tables)) return "the compiled HTML has no presentation table";

											// A cell: its width, and a text that lands in it.
											const cell = rows("cell")[0];
											cell.click();
											await wait(300);
											if (!(await setNumber("Width", "30"))) return "no width field for a cell";
											const cellHtml = await compiled((html) => html.includes('width="30%"'));
											if (!cellHtml.includes('width="30%"')) return "a cell width set in the design panel is not in the compiled HTML";
											const cellDepth = Number(rows("cell")[0].dataset.layerDepth);
											rows("cell")[0].click();
											await wait(300);
											await press("t", "KeyT");
											if (!(await type("In de cel"))) return "T with a cell selected did not open a text";
											const inCell = rows("block").find((el) => el.textContent.trim().startsWith("In de cel"));
											if (!inCell || Number(inCell.dataset.layerDepth) !== cellDepth + 1) return "a text added with a cell selected did not land in the cell";

											// Rows and cells of the table itself.
											rows("columns")[0].click();
											await wait(300);
											const before = rows("cell").length;
											document.querySelector('button[aria-label="Add row"]').click();
											await wait(300);
											if (rows("cell").length !== before + 2) return "Add row did not add a row of cells";
											document.querySelector('button[aria-label="Remove row 2"]').click();
											await wait(300);
											if (rows("cell").length !== before) return "Remove row did not take the row out";
											document.querySelector('button[aria-label="Add a cell to row 1"]').click();
											await wait(300);
											if (rows("cell").length !== before + 1) return "Add a cell did not add a cell";
											return "ok";
										})()`,
									) as string;
									if (columned !== "ok") throw new Error(`Smoke: styled mail editor ${columned}`);
									await shootBoth("styled-mail-columns");

									// Media and the rest, then the menu photographed open.
									const media = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const press = async (key, code, mods = {}, target = document.body) => {
												target.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods }));
												await wait(300);
											};
											const rows = (kind) => [...document.querySelectorAll('[data-layer-kind="' + kind + '"]')];
											const footer = rows("container").find((el) => el.textContent.trim().startsWith("Footer"));
											if (!footer) return "the footer went away";
											footer.click();
											await wait(300);
											const blocks = rows("block").length;
											await press("i", "KeyI");
											if (rows("block").length !== blocks + 1) return "I did not add a picture";
											await press("e", "KeyE");
											if (rows("block").length !== blocks + 2) return "E did not add a divider";
											await press("E", "KeyE", { shiftKey: true });
											const other = document.querySelector('[role=menu][aria-label="Other menu"]');
											if (!other) return "Shift+E did not open the Other menu";
											await press("D", "KeyD", { shiftKey: true }, document.activeElement);
											if (rows("block").length !== blocks + 3) return "D in the Other menu did not add a divider";
											const chevron = document.querySelector('button[aria-label="Media menu"]');
											chevron.click();
											await wait(300);
											const menu = document.querySelector('[role=menu][aria-label="Media menu"]');
											if (!menu) return "the Media chevron did not open its menu";
											if (menu.querySelectorAll("[role=menuitem]").length !== 2) return "the Media menu offers more than a picture and a linked picture";
											if (!/no client that matters/.test(menu.textContent)) return "the Media menu does not say why there is no video";
											if (/video|audio|embed/i.test([...menu.querySelectorAll("[role=menuitem]")].map((el) => el.textContent).join(" "))) return "the Media menu offers video, audio or an embed";
											return "ok";
										})()`,
									) as string;
									if (media !== "ok") throw new Error(`Smoke: styled mail editor ${media}`);
									await shootBoth("styled-mail-groups");

									const linked = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const press = async (key, code, mods = {}, target = document.body) => {
												target.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods }));
												await wait(300);
											};
											const rows = (kind) => [...document.querySelectorAll('[data-layer-kind="' + kind + '"]')];
											const compiled = async (has) => {
												document.querySelector('button[title="The message as it will be sent"]').click();
												let html = "";
												for (let tries = 0; tries < 40; tries++) {
													await wait(150);
													const frame = document.querySelector('iframe[title="Message preview"]');
													html = frame ? frame.getAttribute("srcdoc") || "" : "";
													if (has(html)) break;
												}
												document.querySelector('button[title="The canvas"]').click();
												await wait(300);
												return html;
											};
											const setText = async (labelText, value) => {
												const label = [...document.querySelectorAll("label")].find((el) => el.textContent.trim() === labelText);
												const field = label ? document.getElementById(label.htmlFor) : null;
												if (!field) return false;
												Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
												field.dispatchEvent(new Event("input", { bubbles: true }));
												await wait(300);
												return true;
											};

											// Escape closes a menu and nothing else.
											await press("Escape", "Escape", {}, document.activeElement);
											if (document.querySelector("[role=menu]")) return "Escape did not close the menu";
											if (!document.querySelector('button[aria-label="Delete block"]')) return "Escape in the menu let go of the selection";

											const blocks = rows("block").length;
											await press("I", "KeyI", { shiftKey: true });
											if (!document.querySelector('[role=menu][aria-label="Media menu"]')) return "Shift+I did not open the Media menu";
											await press("L", "KeyL", { shiftKey: true }, document.activeElement);
											if (rows("block").length !== blocks + 1) return "L in the Media menu did not add a linked picture";
											const remembered = document.querySelector('[data-tool-group="media"] button').getAttribute("aria-label");
											if (remembered !== "Add linked picture") return "the Media button did not take the last-used element: " + remembered;

											// The picture links through an on-click action in the Actions
											// section. A link with a scheme the message refuses is said to be
											// refused, and a safe one is not. The picture has no address of its
											// own here: the canvas would try to load one, and its content policy
											// refuses every address that is not the app's own.
											if (!(await setText("Link address", "http://insecure.example"))) return "no link address field on a picture";
											if (![...document.querySelectorAll("p")].some((el) => el.textContent.startsWith("Only https addresses are kept"))) return "an http link was not shown as refused";
											if (!(await setText("Link address", "https://example.be"))) return "the link field went away";
											if ([...document.querySelectorAll("p")].some((el) => el.textContent.startsWith("Only https addresses are kept"))) return "an https link was shown as refused";
											if (!document.querySelector("[data-layer-linked]")) return "a linked picture has no link glyph in the layers";
											const sent = await compiled((html) => /<hr /.test(html));
											if (sent.includes("insecure.example")) return "an http link reached the message";
											if (!/<hr[^>]*>/.test(sent)) return "the divider is not in the compiled HTML";

											// What the compiler makes of a picture with an address, through the
											// real bridge: inside its link when the link is safe, and a plain
											// picture when it is not.
											const viaBridge = await window.juno.mail.templates.preview({
												layout: {
													version: 2,
													children: [
														{
															kind: "container",
															tag: "header",
															children: [
																{ kind: "image", src: "https://example.be/logo.png", alt: "Logo", href: "https://example.be" },
																{ kind: "image", src: "https://example.be/other.png", alt: "Other", href: "javascript:alert(1)" },
																{ kind: "image", src: "https://example.be/plain.png", alt: "Plain", href: "" },
															],
														},
													],
												},
											});
											const pictures = viaBridge.bodyHtml;
											if ((pictures.match(/data-juno-link/g) || []).length !== 1) return "only the picture with a safe link should be inside a link";
											if (!/<a href="https:\\/\\/example.be" data-juno-link="1"[^>]*><img[^>]*logo.png/.test(pictures)) return "the picture is not inside its link in the compiled HTML";
											if (pictures.includes("javascript")) return "an unsafe link reached the message";
											if (!/<header[^>]*>/.test(pictures)) return "the header container is not written as a header";

											// Convert to HTML for a container: the footer and everything in
											// it become one block that is sent as it was.
											const footer = rows("container").find((el) => el.textContent.trim().startsWith("Footer"));
											footer.click();
											await wait(300);
											const containers = rows("container").length;
											const convert = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Convert to HTML");
											if (!convert) return "a container has no Convert to HTML";
											convert.click();
											for (let tries = 0; tries < 20 && rows("container").length === containers; tries++) await wait(150);
											if (rows("container").length !== containers - 1) return "converting the footer left it in the layers as a container";
											if (rows("columns").length !== 0) return "the tables it held are still in the layers";
											const converted = await compiled((html) => html.includes("<footer data-juno-block=\\"html\\""));
											if (!/<footer data-juno-block="html"[^>]*>(?:(?!<\\/footer>)[\\s\\S])*<table[^>]*role="presentation"/.test(converted)) return "the converted footer is not sent as the footer with its table";
											if (!converted.includes("In de kop") || !converted.includes("In de cel")) return "converting lost what was in the footer";
											return "ok";
										})()`,
									) as string;
									if (linked !== "ok") throw new Error(`Smoke: styled mail editor ${linked}`);
									writeFileSync(joinPath(shotDir, `styled-mail-converted.png`), (await capture(window.webContents)).toPNG());

									// The design panel's sections (TODO 4d): Layout holds only how an
									// element arranges what is in it, Spacing holds padding and margin,
									// the radius sits with the opacity in Appearance, and W and H are
									// with Position. A container is given a margin and a padding from
									// Spacing and a place in the 3 by 3 alignment box, and the compiled
									// message is checked; then a text block, whose Layout is how its words
									// sit, and which has no Clip content.
									const spaced = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const rows = (kind) => [...document.querySelectorAll('[data-layer-kind="' + kind + '"]')];
											const compiled = async (has) => {
												document.querySelector('button[title="The message as it will be sent"]').click();
												let html = "";
												for (let tries = 0; tries < 40; tries++) {
													await wait(150);
													const frame = document.querySelector('iframe[title="Message preview"]');
													html = frame ? frame.getAttribute("srcdoc") || "" : "";
													if (has(html)) break;
												}
												document.querySelector('button[title="The canvas"]').click();
												await wait(300);
												return html;
											};
											const setNumber = async (title, value) => {
												const label = document.querySelector('label[title="' + title + '"]');
												const field = label ? document.getElementById(label.htmlFor) : null;
												if (!field) return false;
												field.focus();
												Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
												field.dispatchEvent(new Event("input", { bubbles: true }));
												field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
												field.blur();
												await wait(300);
												return true;
											};
											const setSelectByLabel = async (aria, value) => {
												const select = document.querySelector('select[aria-label="' + aria + '"]');
												if (!select) return false;
												Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, value);
												select.dispatchEvent(new Event("change", { bubbles: true }));
												await wait(300);
												return true;
											};
											const panel = (title) => {
												const heading = [...document.querySelectorAll("h3")].find((el) => el.textContent.trim() === title);
												return heading ? heading.closest("section") : null;
											};
											const box = () => document.querySelector('[role=group][aria-label="Alignment"]');
											const cell = (name) => box() ? box().querySelector('button[aria-label="' + name + '"]') : null;
											const style = (html, name) => {
												const found = new RegExp('<\\\\w+ data-juno-section="' + name + '"[^>]*style="([^"]*)"').exec(html);
												return found ? found[1] : "";
											};

											// The first container at the top of the layers, named so its
											// style can be found in the compiled message.
											const top = rows("container").find((el) => el.dataset.layerDepth === "0");
											if (!top) return "no top-level container";
											top.click();
											await wait(300);
											const nameField = [...document.querySelectorAll("input")].find((el) => /^(Section|Div|Header|Footer|Main|Article|Aside|Nav) name$/.test(el.getAttribute("aria-label") || ""));
											if (!nameField) return "the container has no name field";
											Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(nameField, "Ruimte");
											nameField.dispatchEvent(new Event("input", { bubbles: true }));
											await wait(300);

											// The sections, in the order every element has them.
											const titles = [...document.querySelectorAll("h3")].map((el) => el.textContent.trim());
											const order = ["Position", "Layout", "Spacing", "Appearance", "Fill", "Stroke", "Effects", "Actions"].map((title) => titles.indexOf(title));
											if (order.some((at, index) => at < 0 || (index > 0 && at < order[index - 1]))) return "the container's sections are not Position, Layout, Spacing, Appearance, Fill, Stroke, Effects, Actions: " + titles.join(", ");
											const position = panel("Position");
											const layoutSection = panel("Layout");
											const spacing = panel("Spacing");
											const appearance = panel("Appearance");
											if (!position.querySelector('label[title="Width"]') || !position.querySelector('label[title="Height"]')) return "W and H are not with Position";
											if (layoutSection.querySelector('label[title="Width"]') || layoutSection.querySelector('label[title="Corner radius"]')) return "Layout still holds the size or the radius";
											if (layoutSection.querySelector('label[title="Padding left and right"]')) return "Layout still holds the padding";
											if (!appearance.querySelector('label[title="Corner radius"]') || !appearance.querySelector('label[title="Opacity"]')) return "the radius is not with the opacity in Appearance";
											if (!spacing.querySelector('label[title="Padding left and right"]') || !spacing.querySelector('label[title="Margin left and right"]')) return "Spacing has no padding and margin";
											if (![...layoutSection.querySelectorAll("label")].some((el) => el.textContent.trim() === "Clip content")) return "a container has no Clip content in Layout";
											if (!box()) return "Layout has no alignment box";
											if (box().querySelectorAll("button").length !== 9) return "the alignment box does not have nine places";

											// Margin and padding from Spacing.
											if (!(await setNumber("Margin top and bottom", "14"))) return "no margin field";
											if (!(await setNumber("Padding left and right", "30"))) return "no padding field";
											let html = await compiled((h) => style(h, "Ruimte").includes("margin-top:14px"));
											let css = style(html, "Ruimte");
											if (!/margin-top:14px;margin-bottom:14px/.test(css)) return "the margin from Spacing is not in the compiled message: " + css;
											if (!/padding:\\d+px 30px \\d+px 30px/.test(css)) return "the padding from Spacing is not in the compiled message: " + css;

											// The 3 by 3 box sets the distribution and the alignment in one click.
											cell("Align middle centre").click();
											await wait(300);
											if (cell("Align middle centre").getAttribute("aria-pressed") !== "true") return "the centre of the box is not pressed after a click on it";
											html = await compiled((h) => style(h, "Ruimte").includes("align-items:center"));
											css = style(html, "Ruimte");
											if (!/justify-content:center;align-items:center/.test(css)) return "the middle centre place did not set both alignments: " + css;
											cell("Align bottom right").click();
											await wait(300);
											html = await compiled((h) => style(h, "Ruimte").includes("flex-end"));
											css = style(html, "Ruimte");
											if (!/justify-content:flex-end;align-items:flex-end/.test(css)) return "the bottom right place did not set both alignments: " + css;

											// Stretch stays reachable and visible, and the Auto gap is space between.
											const stretch = document.querySelector('button[aria-label="Stretch across"]');
											if (!stretch) return "no stretch toggle beside the box";
											stretch.click();
											await wait(300);
											if (document.querySelector('button[aria-label="Stretch across"]').getAttribute("aria-pressed") !== "true") return "the stretch toggle did not turn on";
											if (![...box().querySelectorAll("button")].some((el) => el.dataset.lit === "line")) return "a stretched box does not light the line it leaves";
											html = await compiled((h) => /align-items:stretch/.test(style(h, "Ruimte")));
											if (!/justify-content:flex-end;align-items:stretch/.test(style(html, "Ruimte"))) return "stretch did not reach the compiled message: " + style(html, "Ruimte");
											if (!(await setSelectByLabel("Gap between blocks spacing", "between"))) return "no Auto option on the gap";
											html = await compiled((h) => style(h, "Ruimte").includes("space-between"));
											if (!/justify-content:space-between/.test(style(html, "Ruimte"))) return "the Auto gap did not write space between";
											cell("Align top left").click();
											await wait(300);
											html = await compiled((h) => /align-items:flex-start/.test(style(h, "Ruimte")));
											if (!/justify-content:space-between;align-items:flex-start/.test(style(html, "Ruimte"))) return "a click on the box while the gap is Auto changed the distribution: " + style(html, "Ruimte");

											// A centred container: the margin sides its alignment sets say Auto.
											if (!(await setNumber("Width", "400"))) return "no width field on the container";
											const centre = document.querySelector('[role=group][aria-label="Where it sits across what holds it"] button[title="Align centre"]');
											if (!centre) return "a container in the frame has no place across it once it is narrower";
											centre.click();
											await wait(300);
											const marginPair = document.querySelector('label[title="Margin left and right"]');
											const autoField = marginPair ? document.getElementById(marginPair.htmlFor) : null;
											if (!autoField || !autoField.disabled || autoField.getAttribute("placeholder") !== "Auto") return "a centred container's left and right margins do not say Auto";
											html = await compiled((h) => /margin-left:auto/.test(style(h, "Ruimte")));
											css = style(html, "Ruimte");
											if (!/margin-left:auto;margin-right:auto;margin-top:14px;margin-bottom:14px/.test(css)) return "the auto sides were not kept ahead of the margin: " + css;

											// The canvas draws what the compiler wrote: in the middle, with
											// the margin above it.
											const drawn = document.querySelector('[data-canvas-id][class*="outline-2"]');
											if (!drawn) return "the selected container is not outlined on the canvas";
											const outer = drawn.parentElement.getBoundingClientRect();
											const inner = drawn.getBoundingClientRect();
											if (inner.left - outer.left < 20 || Math.abs(inner.left - outer.left - (outer.right - inner.right)) > 1.5) return "the canvas does not draw a centred container in the middle";
											if (getComputedStyle(drawn).marginTop !== "14px") return "the canvas does not draw the margin: " + getComputedStyle(drawn).marginTop;

											// Back to something a person would keep, for the screenshot.
											if (!(await setSelectByLabel("Gap between blocks spacing", "fixed"))) return "no Fixed option on the gap";
											cell("Align middle centre").click();
											await wait(300);

											// A text: its Layout is how the words sit, Typography no longer
											// holds that, and there is nothing to clip.
											let found = false;
											for (const candidate of rows("block")) {
												candidate.click();
												await wait(250);
												if ([...document.querySelectorAll("label")].some((el) => el.textContent.trim() === "Text element")) {
													found = true;
													break;
												}
											}
											if (!found) return "no text block to look at";
											const textLayout = panel("Layout");
											if (!textLayout || !textLayout.querySelector('[role=group][aria-label="Horizontal alignment"]')) return "a text's Layout has no horizontal alignment";
											if (textLayout.querySelector('label[title="Padding left and right"]') || [...textLayout.querySelectorAll("label")].some((el) => el.textContent.trim() === "Clip content")) return "a text's Layout holds spacing or Clip content";
											if (panel("Typography") && panel("Typography").querySelector('[role=group][aria-label="Horizontal alignment"]')) return "the text alignment is still in Typography";
											if (!panel("Spacing") || !panel("Spacing").querySelector('label[title="Margin top and bottom"]')) return "a text has no margin in Spacing";
											if (!panel("Position").querySelector('label[title="Width"]')) return "a text's W is not with Position";
											const centreText = textLayout.querySelector('[role=group][aria-label="Horizontal alignment"] button[title="Align centre"]');
											centreText.click();
											await wait(300);
											if (centreText.getAttribute("aria-pressed") !== "true") return "the text alignment button did not press";

											// The container is left selected for the picture.
											rows("container").find((el) => el.dataset.layerDepth === "0").click();
											await wait(300);
											return "ok";
										})()`,
									) as string;
									if (spaced !== "ok") throw new Error(`Smoke: styled mail editor ${spaced}`);
									await shootBoth("styled-mail-spacing");
									// The same panel scrolled to Spacing and Appearance, which the
									// first shot cuts off.
									// Only the panel's own scroller moves: scrollIntoView would also
									// scroll every clipped ancestor and photograph a shifted window.
									const lowered = await window.webContents.executeJavaScript(
										`(() => {
											const heading = [...document.querySelectorAll("h3")].find((el) => el.textContent.trim() === "Spacing");
											if (!heading) return "no Spacing section";
											let scroller = heading.parentElement;
											while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
											if (!scroller) return "the design panel does not scroll";
											scroller.scrollTop += heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
											// Nothing inside the editor may make the window's main area
											// taller than it is: a clipped overflow there is what a focus
											// or a scroll into view shifts the whole window by.
											const main = document.querySelector("main[data-shown]");
											if (main.scrollHeight > main.clientHeight + 1) return "the main area overflows by " + (main.scrollHeight - main.clientHeight) + "px";
											return "ok";
										})()`,
									) as string;
									if (lowered !== "ok") throw new Error(`Smoke: styled mail editor ${lowered}`);
									await new Promise((r) => setTimeout(r, 300));
									await shootBoth("styled-mail-spacing-lower");

									// Actions (TODO 4b): the section after Effects, with an on-click link
									// and a hover fill added from the real panel on a text, checked in the
									// message that is sent, and the Button in the Text menu.
									const actioned = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const press = async (key, code, mods = {}, target = document.body) => {
												target.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods }));
												await wait(300);
											};
											const rows = (kind) => [...document.querySelectorAll('[data-layer-kind="' + kind + '"]')];
											const panel = (title) => {
												const heading = [...document.querySelectorAll("h3")].find((el) => el.textContent.trim() === title);
												return heading ? heading.closest("section") : null;
											};
											const compiled = async (has) => {
												document.querySelector('button[title="The message as it will be sent"]').click();
												let html = "";
												for (let tries = 0; tries < 40; tries++) {
													await wait(150);
													const frame = document.querySelector('iframe[title="Message preview"]');
													html = frame ? frame.getAttribute("srcdoc") || "" : "";
													if (has(html)) break;
												}
												document.querySelector('button[title="The canvas"]').click();
												await wait(300);
												return html;
											};
											const setText = async (labelText, value) => {
												const label = [...document.querySelectorAll("label")].find((el) => el.textContent.trim() === labelText);
												const field = label ? document.getElementById(label.htmlFor) : null;
												if (!field) return false;
												Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
												field.dispatchEvent(new Event("input", { bubbles: true }));
												await wait(300);
												return true;
											};
											const addAction = async (label) => {
												const add = panel("Actions").querySelector('button[aria-label="Add action"]');
												if (!add) return "no way to add an action";
												add.click();
												await wait(200);
												const item = [...panel("Actions").querySelectorAll("[role=menuitem]")].find((el) => el.textContent.trim() === label);
												if (!item) return "the Add action menu does not offer " + label;
												item.click();
												await wait(300);
												return "ok";
											};

											// A text block to work on.
											let found = false;
											for (const candidate of rows("block")) {
												candidate.click();
												await wait(250);
												if ([...document.querySelectorAll("label")].some((el) => el.textContent.trim() === "Text element")) {
													found = true;
													break;
												}
											}
											if (!found) return "no text block to give an action";

											// After Effects, before anything of the kind's own.
											const titles = [...document.querySelectorAll("h3")].map((el) => el.textContent.trim());
											if (titles.indexOf("Actions") < 0 || titles.indexOf("Actions") < titles.indexOf("Effects")) return "Actions does not follow Effects: " + titles.join(", ");
											if (panel("Actions").querySelector("[role=menu]")) return "the Add menu is open before it was asked for";

											// On click: an address typed into the row is a link in the message.
											let step = await addAction("On click");
											if (step !== "ok") return step;
											const again = panel("Actions").querySelector('button[aria-label="Add action"]');
											again.click();
											await wait(200);
											if ([...panel("Actions").querySelectorAll("[role=menuitem]")].some((el) => el.textContent.trim() === "On click")) return "a second on-click action is still offered";
											again.click();
											await wait(200);
											if (!(await setText("Link address", "example.be/aanbod"))) return "the click row has no address field";
											if (!panel("Actions").textContent.includes("Outlook on Windows makes only the text inside a link clickable")) return "a linked block does not say what Outlook on Windows does";
											if (!document.querySelector("[data-layer-linked]")) return "a linked layer has no link glyph";

											// On hover: a fill.
											step = await addAction("On hover: fill");
											if (step !== "ok") return step;
											if (!panel("Actions").textContent.includes("Works in Apple Mail")) return "a hover row does not say where it works";
											if (!panel("Actions").textContent.includes("Not in Gmail or Outlook on Windows")) return "a hover row does not say where it does not work";

											const html = await compiled((h) => h.includes("https://example.be/aanbod") && h.includes(":hover"));
											const wrapped = /<a href="https:\\/\\/example.be\\/aanbod" data-juno-link="1" style="display:block;text-decoration:none;color:inherit[^"]*"><p[^>]*data-juno-id="([^"]+)"/.exec(html);
											if (!wrapped) return "the sent message has no link round the text: " + html.slice(0, 600);
											const id = wrapped[1];
											if (!html.includes('class="jb-' + id + '"')) return "the text has no class for its hover rule";
											if (!new RegExp("\\\\.jb-" + id + ":hover\\\\{background-color:#[0-9a-f]{6} !important;background-image:none !important\\\\}").test(html)) return "the head has no hover rule for the text";

											// The scripts stay out: the section offers a link and a hover, nothing else.
											const offered = [];
											panel("Actions").querySelector('button[aria-label="Add action"]').click();
											await wait(200);
											for (const item of panel("Actions").querySelectorAll("[role=menuitem]")) offered.push(item.textContent.trim());
											panel("Actions").querySelector('button[aria-label="Add action"]').click();
											await wait(200);
											if (offered.join("|") !== "On hover: text colour|On hover: underline|On hover: opacity") return "the Add action menu offers " + offered.join("|");
											if (/script|focus|scroll|timer/i.test(panel("Actions").textContent)) return "the Actions section mentions a trigger a message cannot have";

											// The Button is in the Text menu, and adds a linked, filled text.
											if (document.querySelector('button[aria-label="Add button"]')) return "the toolbar still has a Button tool";
											const countBefore = rows("block").length;
											await press("b", "KeyB");
											if (rows("block").length !== countBefore) return "B on its own still adds something";
											await press("T", "KeyT", { shiftKey: true });
											if (!document.querySelector('[role=menu][aria-label="Text menu"]')) return "Shift+T did not open the Text menu";
											await press("B", "KeyB", { shiftKey: true }, document.activeElement);
											if (rows("block").length !== countBefore + 1) return "B in the Text menu did not add the Button";
											const typing = document.querySelector('[role=textbox][aria-label="Text"]');
											if (!typing) return "the new Button did not open for typing";
											typing.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(300);
											const clickRow = [...document.querySelectorAll("label")].find((el) => el.textContent.trim() === "Link address");
											if (!clickRow) return "the Button has no empty on-click link row";
											if (!panel("Actions").textContent.includes("Empty, so it is sent without a link")) return "an empty link does not say it is sent without one";
											if (!(await setText("Link address", "example.be/boek"))) return "no address field on the Button";
											const buttonHtml = await compiled((h) => h.includes("example.be/boek"));
											if (!/<a href="https:\\/\\/example.be\\/boek" data-juno-link="1"[^>]*><p[^>]*style="[^"]*background-color:#4a3fa0[^"]*border-radius:4px/.test(buttonHtml)) return "the Button is not a filled, rounded text inside its link: " + buttonHtml.slice(0, 800);
											return "ok";
										})()`,
									) as string;
									if (actioned !== "ok") throw new Error(`Smoke: styled mail editor ${actioned}`);

									// Back on the linked text, with the section scrolled into view for the photograph.
									const shown = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const link = document.querySelector("[data-layer-linked]");
											const row = link ? link.closest("button") : null;
											if (!row) return "no linked layer to select";
											row.click();
											await wait(300);
											const heading = [...document.querySelectorAll("h3")].find((el) => el.textContent.trim() === "Actions");
											if (!heading) return "no Actions section on the linked text";
											let scroller = heading.parentElement;
											while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
											if (!scroller) return "the design panel does not scroll";
											scroller.scrollTop += heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
											await wait(300);
											return "ok";
										})()`,
									) as string;
									if (shown !== "ok") throw new Error(`Smoke: styled mail editor ${shown}`);
									await shootBoth("styled-mail-actions");

									// Escape lets go of what is selected before it leaves, so the
									// first one drops the block that was just inserted and the second
									// one closes the editor. Everything done above is in Drafts by
									// then: a styled mail saves itself as it is written.
									for (let press = 0; press < 2; press++) {
										await window.webContents.executeJavaScript(
											`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
										);
										await new Promise((r) => setTimeout(r, 400));
										if (press === 0) {
											// Nothing selected is the frame: its size, its fill and the
											// fonts the message links.
											const framePanel = await window.webContents.executeJavaScript(
												`[...document.querySelectorAll("h3")].some((el) => el.textContent.trim() === "Fonts")`,
											);
											if (!framePanel)
												throw new Error(
													"Smoke: styled mail editor has no Fonts on the frame panel",
												);
											const frameImage = await capture(window.webContents);
											writeFileSync(
												joinPath(shotDir, `styled-mail-frame.png`),
												frameImage.toPNG(),
											);
										}
									}
									const closedCopy = (await window.webContents.executeJavaScript(
										`(async () => {
											for (let tries = 0; tries < 40 && document.querySelector("[data-styled-fields]"); tries++) await new Promise((r) => setTimeout(r, 150));
											return document.querySelector("[data-styled-fields]") ? "Escape did not close the editor" : "ok";
										})()`,
									)) as string;
									if (closedCopy !== "ok") throw new Error(`Smoke: styled mail editor ${closedCopy}`);
									const smokeOutbox = await import("./main/services/mail-outbox");
									const copyDraft = (await smokeOutbox.list({ states: ["draft"] })).find((m) => m.subject === "Herinnering: Document");
									if (!copyDraft?.styled) throw new Error("Smoke: the copy of the saved design was not kept as a styled draft");
									if (copyDraft.updatedAt === copyDraft.createdAt || !copyDraft.bodyHtml?.startsWith("<!doctype html>")) {
										throw new Error("Smoke: what was laid out on the canvas was not saved to the draft");
									}
									if (copyDraft.to.length !== 0) throw new Error("Smoke: a copy of a saved design came with recipients");
									console.log("SMOKE_DEMO styled mail copied from a saved design and saved as it was edited");

									// The example a first install is given. This database is
									// fresh, so it is here beside the one the walk made and none of
									// the four retired templates are. Nothing asks for its values any
									// more: a copy has each written out, with nothing left in braces.
									// Every picture in it is at a web address, which this window refuses
									// to load, so the steps below also prove that neither the canvas
									// nor a preview tries: a refused load fails the run.
									const exampleFacts = await window.webContents.executeJavaScript(
										`(async () => {
											const b = window.juno;
											const page = await b.mail.styled.list({ limit: 100 });
											const designs = page.items.filter((item) => item.kind === "design");
											const example = designs.find((item) => item.name === "Voorbeeld met alle onderdelen");
											if (!example) return "a fresh install has no example";
											if (designs.length !== 2) return "a fresh install has saved designs it was not given: " + designs.map((item) => item.name).join(", ");
											const detail = await b.mail.styled.get("design", example.id);
											if (detail.subject !== "Voorbeeld: bericht voor Klant") return "the example's subject reads " + detail.subject;
											if (JSON.stringify(detail.layout).includes("{{")) return "a copy of the example would still have a placeholder in it";
											if (JSON.stringify(detail.layout).includes('"kind":"field"')) return "a copy of the example would still have an input block in it";
											const shown = await b.mail.styled.preview("design", example.id);
											if (!shown.bodyHtml.includes("Beste Aanspreking,")) return "the example does not write its greeting out";
											if (shown.bodyHtml.includes("ontbreekt")) return "the example marks a value as missing";
											return "ok:" + example.updatedAt;
										})()`,
									) as string;
									if (!exampleFacts.startsWith("ok:")) throw new Error(`Smoke: the example ${exampleFacts}`);
									const exampleUpdatedAt = exampleFacts.slice(3);

									// Opened as a copy in the editor: the layers name its parts and the
									// picture at a web address is a box that says who loads it.
									const exampleOpen = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const until = async (find, tries = 40) => {
												for (let at = 0; at < tries; at++) {
													const found = find();
													if (found) return found;
													await wait(150);
												}
												return null;
											};
											const aside = await until(() => document.querySelector("aside[aria-label='Styled mail']"));
											if (!aside) return "the styled mail column is not open";
											const card = await until(() => [...aside.querySelectorAll("ul[aria-label='Start from'] li")].find((el) => el.textContent.includes("Voorbeeld met alle onderdelen")));
											if (!card) return "no card for the example";
											const frame = await until(() => card.querySelector("iframe"));
											if (!frame) return "the example's card shows no message";
											if (!frame.getAttribute("srcdoc").includes("data-juno-remote-image")) return "the card does not stand a box in for a picture at a web address";
											// A double click uses a copy, the same as the button.
											card.querySelector("button").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
											if (!(await until(() => document.querySelector("[data-styled-fields]")))) {
												const alert = document.querySelector("[role=alert]");
												return "a double click opened no editor" + (alert ? ": " + alert.textContent.trim() : "");
											}
											await wait(1500);
											const layers = [...document.querySelectorAll("[data-layer-kind]")].map((el) => el.textContent.trim());
											for (const name of ["Kop", "Inhoud", "Twee kolommen", "Vergelijking", "Scheidingslijn", "Voettekst"]) {
												if (!layers.some((text) => text.startsWith(name))) return "no layer named " + name;
											}
											if (!document.body.textContent.includes("not by Juno.")) return "the canvas does not say who loads the logo";
											if (document.querySelector('img[src^="http"]')) return "the canvas is drawing a picture at a web address";
											return "ok";
										})()`,
									) as string;
									if (exampleOpen !== "ok") throw new Error(`Smoke: the example in the editor ${exampleOpen}`);
									// Nothing is selected on opening, so the frame's panel is showing.
									await shootBoth("styled-mail-example");

									// The other half of it: the table, the button, the code and the footer.
									const exampleLower = await window.webContents.executeJavaScript(
										`(async () => {
											const footer = document.querySelector('[data-canvas-id="voorbeeld-voet"]');
											if (!footer) return "the footer is not on the canvas";
											footer.scrollIntoView({ block: "end" });
											await new Promise((r) => setTimeout(r, 400));
											return "ok";
										})()`,
									) as string;
									if (exampleLower !== "ok") throw new Error(`Smoke: the example in the editor ${exampleLower}`);
									await shootBoth("styled-mail-example-lower");

									const exampleSent = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											if (document.querySelector('button[title="What this template asks for"]')) return "the editor still has an inputs view";
											const view = document.querySelector('button[title="The message as it will be sent"]');
											if (!view) return "no preview view";
											view.click();
											let frame = null;
											for (let tries = 0; tries < 30 && !frame; tries++) {
												await wait(150);
												frame = document.querySelector('iframe[title="Message preview"]');
											}
											if (!frame) return "the message did not render";
											const html = frame.getAttribute("srcdoc") || "";
											if (!html.includes("data-juno-remote-image")) return "the preview does not stand a box in for the logo";
											if (/<img[^>]+src="https:/.test(html)) return "the preview still asks for a picture at a web address";
											if (html.includes("ontbreekt") || html.includes("{{")) return "the preview has a value nobody wrote out";
											if (!html.includes("@media only screen and (max-width:480px)")) return "the phone breakpoint is not in the message";
											return "ok";
										})()`,
									) as string;
									if (exampleSent !== "ok") throw new Error(`Smoke: the example in the editor ${exampleSent}`);
									await shootBoth("styled-mail-example-view");

									const examplePhone = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const phone = [...document.querySelectorAll('[role=group][aria-label="Preview width"] button')].find((el) => el.textContent.trim().startsWith("Phone"));
											if (!phone) return "the preview has no Phone width";
											phone.click();
											await wait(600);
											return phone.getAttribute("aria-pressed") === "true" ? "ok" : "the Phone width did not take";
										})()`,
									) as string;
									if (examplePhone !== "ok") throw new Error(`Smoke: the example in the editor ${examplePhone}`);
									await shootBoth("styled-mail-example-phone");

									// Looking at a copy changes nothing about what it was copied from,
									// and a copy that was only looked at is not written to either. The
									// drafts the walk made are then taken out again, so the screens
									// after this one count what they counted before.
									const exampleLeft = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											for (let press = 0; press < 3 && document.querySelector("[data-styled-fields]"); press++) {
												window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
												await wait(600);
											}
											if (document.querySelector("[data-styled-fields]")) return "Escape did not leave the editor";
											const b = window.juno;
											const page = await b.mail.styled.list({ limit: 100 });
											const example = page.items.find((item) => item.kind === "design" && item.name === "Voorbeeld met alle onderdelen");
											if (!example) return "the example went away";
											const copies = page.items.filter((item) => item.kind === "draft");
											const looked = copies.find((item) => item.name === "Voorbeeld: bericht voor Klant");
											if (!looked) return "the copy of the example is not in the list";
											const read = await b.mail.outbox.get(looked.id);
											if (read.updatedAt !== read.createdAt) return "opening the copy wrote to it";
											for (const copy of copies) await b.mail.outbox.remove(copy.id);
											await wait(600);
											return example.updatedAt;
										})()`,
									) as string;
									if (exampleLeft !== exampleUpdatedAt) throw new Error(`Smoke: copying the example wrote to it (${exampleLeft})`);
								}
								if (screen === "Calendar") {
									// Opens a recurring occurrence, asks to edit it, answers the
									// recurrence question, and checks the small window came up for
									// the whole series. Proves the detail, the scope dialog and the
									// window chain through the real bridge before the grid is
									// photographed.
									//
									// Three different shapes: the detail is a side panel, the
									// recurrence question a dialog (decision 30), and the form a
									// window of its own (decision 109).
									const walked = await window.webContents.executeJavaScript(
										`(async () => {
											const chip = [...document.querySelectorAll("button[draggable=true]")].find((el) => el.textContent.includes("Weekly call"));
											if (!chip) return "no recurring chip";
											chip.click();
											await new Promise((r) => setTimeout(r, 400));
											const detail = document.querySelector("aside[aria-label]");
											if (!detail) return "no side panel";
											if (!detail.textContent.includes("Every week on Tuesday")) return "the side panel does not show the rule";

											// A click outside the panel closes it, the same way Escape
											// does. Escape is the other path this walk checks below.
											document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
											await new Promise((r) => setTimeout(r, 200));
											if (document.querySelector("aside[aria-label]")) return "a click outside did not close the side panel";

											chip.click();
											await new Promise((r) => setTimeout(r, 400));
											const reopened = document.querySelector("aside[aria-label]");
											if (!reopened) return "the side panel did not reopen";
											const edit = [...reopened.querySelectorAll("button")].find((el) => el.getAttribute("aria-label") === "Edit");
											if (!edit) return "the side panel has no edit";
											edit.click();
											await new Promise((r) => setTimeout(r, 500));
											const ask = document.querySelector("[role=dialog]");
											if (!ask || !ask.textContent.includes("This and following occurrences")) return "no scope question";
											[...ask.querySelectorAll("button")].find((el) => el.textContent.trim() === "All occurrences").click();
											return "ok";
										})()`,
									);
									if (walked !== "ok") throw new Error(`Smoke: calendar ${walked}`);
									await expectNewRecordWindow("event", "editing a series", "scope=all");
								}
								if (screen === "Calendar") {
									// A reminder on the grid is not read-only: its panel offers the
									// same actions as the Reminders screen, and deleting it can be
									// undone from the toast.
									const acted = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const chip = () => [...document.querySelectorAll("button[title]")].find((b) => b.getAttribute("title") === "Send hyge the proposal");
											// The panel's actions are icon buttons beside the close cross, so they are found by name.
											const named = (text) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text || b.getAttribute("aria-label") === text);
											if (!chip()) return "no reminder chip";
											chip().click();
											await wait(500);
											for (const need of ["Complete", "Snooze", "Edit", "Delete"]) {
												if (!named(need)) return "the reminder panel has no " + need;
											}
											return "panel";
										})()`,
									);
									if (acted !== "panel") throw new Error(`Smoke: calendar reminder actions ${acted}`);
									// The panel as it is: Edit and Delete beside the close cross, and
									// Snooze beside Complete at the bottom.
									await capture(window.webContents);
									writeFileSync(joinPath(shotDir, "calendar-panel.png"), (await capture(window.webContents)).toPNG());
									const deleted = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const chip = () => [...document.querySelectorAll("button[title]")].find((b) => b.getAttribute("title") === "Send hyge the proposal");
											const named = (text) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text || b.getAttribute("aria-label") === text);
											named("Delete").click();
											await wait(700);
											if (chip()) return "the reminder is still on the grid after delete";
											if (!document.body.textContent.includes("Send hyge the proposal deleted.")) return "no undo toast";
											named("Undo").click();
											await wait(700);
											return chip() ? "ok" : "undo did not bring the reminder back";
										})()`,
									);
									if (deleted !== "ok") throw new Error(`Smoke: calendar reminder actions ${deleted}`);
								}
								if (screen === "Week") {
									// The running timer is in the status bar on every screen, and the
									// Stop in its panel is the same call as the Time tab's. It is started
									// through the service, found here on the calendar, and stopped there.
									{
										const timers = await import("./main/services/time-entries");
										const [anyProject] = await window.webContents.executeJavaScript(`window.juno.projects.list()`);
										if (!anyProject) throw new Error("Smoke: no project to run a timer on");
										await timers.start(anyProject.id, "Smoke pill");
										await new Promise((r) => setTimeout(r, 600));
										const stopped = await window.webContents.executeJavaScript(
											`(async () => {
												const wait = (ms) => new Promise((r) => setTimeout(r, ms));
												const item = () => document.querySelector("footer[aria-label=Status] button[aria-label^='Timer running on']");
												const shown = item();
												if (!shown) return "no timer in the status bar while one runs";
												shown.click();
												await wait(400);
												const stop = [...document.querySelectorAll("[role=dialog][aria-label=Timer] button")].find((el) => el.textContent.trim() === "Stop");
												if (!stop) return "the timer's panel has no Stop";
												stop.click();
												await wait(600);
												if (item()) return "the timer stayed in the status bar after stopping";
												return "ok";
											})()`,
										);
										if (stopped !== "ok") throw new Error(`Smoke: timer pill ${stopped}`);
										if (timers.running()) throw new Error("Smoke: the timer still runs after the pill stopped it");
									}
									const switched = await window.webContents.executeJavaScript(
										`(async () => {
											// By accessible name, not by text: the view switch carries a
											// long label and a short one and lets CSS pick, so its text
											// content is "WeekW" at every width.
											const b = document.querySelector("button[aria-label='Week']");
											if (!b) return "no week button";
											b.click();
											// The week waits for its items before it slides in, which a
											// busy machine can take longer than one fixed pause over.
											for (let tries = 0; tries < 20 && !document.querySelector("[role=button][aria-label]"); tries++) await new Promise((r) => setTimeout(r, 150));
											return document.querySelector("[role=button][aria-label]") ? "ok" : "no events drawn";
										})()`,
									);
									if (switched !== "ok") throw new Error(`Smoke: calendar week view ${switched}`);
									// The agenda (frame 26:1292) is photographed from here, then the view
									// goes back to the week the shot below expects.
									const agenda = await window.webContents.executeJavaScript(
										`(async () => {
											const b = document.querySelector("button[aria-label='Agenda']");
											if (!b) return "no agenda button";
											b.click();
											await new Promise((r) => setTimeout(r, 700));
											return "ok";
										})()`,
									);
									if (agenda !== "ok") throw new Error(`Smoke: calendar agenda view ${agenda}`);
									for (const theme of ["light", "dark"] as const) {
										nativeTheme.themeSource = theme;
										await window.webContents.executeJavaScript(
											`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
										);
										await new Promise((r) => setTimeout(r, 400));
										const image = await capture(window.webContents);
										writeFileSync(joinPath(shotDir, `calendar-agenda-${theme}.png`), image.toPNG());
									}
									await window.webContents.executeJavaScript(
										`document.querySelector("button[aria-label='Week']")?.click()`,
									);
									await new Promise((r) => setTimeout(r, 600));
								}
								if (screen === "Drafts") {
									// A draft with a picture at a web address opens in the composer,
									// which parks it so the window fetches nothing, and saving from
									// the composer puts the address back.
									const pictured = await window.webContents.executeJavaScript(
										`(async () => {
											const nav = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith("Drafts"));
											if (!nav) return "no drafts entry";
											nav.click();
											await new Promise((r) => setTimeout(r, 600));
											// One list, both kinds of row: Juno's own unsent messages and the
											// threads in the server's Drafts folder.
											const kinds = new Set([...document.querySelectorAll("li[data-draft-kind]")].map((el) => el.getAttribute("data-draft-kind")));
											if (!kinds.has("outbox")) return "no unsent message in the list";
											if (!kinds.has("thread")) return "no server draft in the list";
											const row = [...document.querySelectorAll("main[data-shown] ul li[data-draft-kind]")].find((el) => el.textContent.includes("Met logo"));
											if (!row) return "no draft with a picture";
											// A click on an unsent message opens it in its editor.
											row.click();
											await new Promise((r) => setTimeout(r, 600));
											await new Promise((r) => setTimeout(r, 900));
											const host = document.querySelector("[contenteditable][aria-label=Message]");
											if (!host) return "no editor";
											if (host.querySelector("img[src]") || !host.querySelector("img[data-juno-src]")) return "the editor loads the picture: " + host.innerHTML.slice(0, 200);
											host.append(document.createTextNode(" Tot dan."));
											host.dispatchEvent(new Event("input", { bubbles: true }));
											await new Promise((r) => setTimeout(r, 1500));
											document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await new Promise((r) => setTimeout(r, 900));
											return "ok";
										})()`,
									);
									if (pictured !== "ok") throw new Error(`Smoke: drafts picture ${pictured}`);
									const saved = (await (await import("./main/services/mail-outbox")).list({ states: ["draft"] })).find((m) => m.subject === "Met logo");
									if (!saved?.bodyHtml?.includes('src="https://www.example.com/logo.png"') || saved.bodyHtml.includes("data-juno-src") || !saved.bodyText.includes("Tot dan.")) {
										throw new Error(`Smoke: the composer did not save the picture's address: ${saved?.bodyHtml}`);
									}
									console.log("SMOKE_DEMO draft picture parked and restored");
									// A draft an agent writes opens in the editor, the way one a person
									// started would. There is no banner to approve and no send for it.
									await (await import("./main/services/mail-outbox")).createDraft({
										accountId: saved.accountId,
										to: [{ name: null, address: "kris@example.test" }],
										subject: "Written by the agent",
										bodyText: "Hello Kris.",
										actor: "agent",
									});
									const agentEditor = await window.webContents.executeJavaScript(
										`(async () => {
											await new Promise((r) => setTimeout(r, 1200));
											const host = document.querySelector("[contenteditable][aria-label=Message]");
											const subject = [...document.querySelectorAll("input")].some((el) => el.value === "Written by the agent");
											if (!host || !subject) return "the agent's draft did not open in the editor";
											if (document.body.textContent.includes("An assistant prepared")) return "the old approval banner is back";
											document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await new Promise((r) => setTimeout(r, 900));
											return "ok";
										})()`,
									);
									if (agentEditor !== "ok") throw new Error(`Smoke: agent draft ${agentEditor}`);
									console.log("SMOKE_DEMO agent draft opened in the editor");
									// The merged list itself, in both themes, before a row takes the pane.
									await window.webContents.executeJavaScript(
										`(async () => {
											const nav = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith("Drafts"));
											if (nav) nav.click();
											await new Promise((r) => setTimeout(r, 600));
										})()`,
									);
									for (const theme of ["light", "dark"] as const) {
										nativeTheme.themeSource = theme;
										await window.webContents.executeJavaScript(
											`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
										);
										await new Promise((r) => setTimeout(r, 300));
										const shot = await capture(window.webContents);
										writeFileSync(joinPath(shotDir, `drafts-list-${theme}.png`), shot.toPNG());
									}
									// A server draft opens as a thread, like any other folder's.
									const server = await window.webContents.executeJavaScript(
										`(async () => {
											const nav = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith("Drafts"));
											if (!nav) return "no drafts entry";
											nav.click();
											await new Promise((r) => setTimeout(r, 600));
											const row = document.querySelector("li[data-draft-kind=thread]");
											if (!row) return "no server draft row";
											row.click();
											await new Promise((r) => setTimeout(r, 800));
											// It shows beside the list, which stays where it is.
											if (row.getAttribute("aria-current") !== "true") return "the server draft is not showing beside the list";
											const text = document.querySelector("main[data-shown] h2")?.closest("div")?.parentElement?.textContent ?? document.body.textContent;
											if (!text.includes("Offerte website") && !text.includes("Nieuw dit najaar")) return "the thread did not open";
											return "ok";
										})()`,
									);
									if (server !== "ok") throw new Error(`Smoke: server draft ${server}`);
									console.log("SMOKE_DEMO drafts list both kinds, server draft opens as a thread");
									const opened = await window.webContents.executeJavaScript(
										`(async () => {
											const nav = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith("Drafts"));
											if (!nav) return "no drafts entry";
											nav.click();
											await new Promise((r) => setTimeout(r, 600));
											const row = document.querySelector("main[data-shown] ul li[data-draft-kind]");
											if (!row) return "no rows";
											row.click();
											await new Promise((r) => setTimeout(r, 600));
											return "ok";
										})()`,
									);
									if (opened !== "ok") throw new Error(`Smoke: drafts ${opened}`);

									// A message that did not go leaves Drafts for Outbox, which is
									// listed after Sent, and the line at the foot of the folders
									// turns yellow for it and opens to the list of what it counts.
									// The step above leaves a draft open in the composer, which
									// would cover the list and could save over the change below.
									await window.webContents.executeJavaScript(
										`(async () => {
											document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await new Promise((r) => setTimeout(r, 1500));
										})()`,
									);
									// Drafts can be held together to send or delete, and a draft
									// open in the composer closes when another folder is clicked.
									const held = await window.webContents.executeJavaScript(
										`(async () => {
											const nav = (label) => [...document.querySelectorAll("button")].find((el) => el.textContent.trim().replace(/\\d+$/, "") === label);
											nav("Drafts")?.click();
											await new Promise((r) => setTimeout(r, 900));
											const boxes = [...document.querySelectorAll("li[data-draft-kind=outbox] input[type=checkbox]")];
											if (boxes.length < 2) return "fewer than two drafts to hold: " + boxes.length;
											boxes[0].click();
											boxes[1].click();
											await new Promise((r) => setTimeout(r, 300));
											const bar = document.querySelector("[role=toolbar][aria-label=Selection]");
											if (!bar || !/2 (of \\d+ )?selected/.test(bar.textContent)) return "no bar for two held drafts: " + (bar?.textContent ?? "none");
											const labels = [...bar.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.textContent).trim());
											if (!labels.some((l) => l.startsWith("Send")) || !labels.some((l) => l.startsWith("Delete"))) return "the bar offers " + labels.join(", ");
											boxes[0].click();
											boxes[1].click();
											await new Promise((r) => setTimeout(r, 300));
											document.querySelector("li[data-draft-kind=outbox]")?.click();
											await new Promise((r) => setTimeout(r, 1200));
											if (!document.querySelector("[contenteditable][aria-label=Message]")) return "the draft did not open";
											nav("Inbox")?.click();
											await new Promise((r) => setTimeout(r, 1500));
											if (document.querySelector("[contenteditable][aria-label=Message]")) return "the draft stayed open over Inbox";
											return "ok";
										})()`,
									);
									if (held !== "ok") throw new Error(`Smoke: drafts held ${held}`);
									console.log("SMOKE_DEMO drafts held together, and an open draft closes on another folder");
									const smokeOutbox = await import("./main/services/mail-outbox");
									const failing = (await smokeOutbox.list({ states: ["draft"] })).find((m) => m.subject === "Even navragen");
									if (!failing) throw new Error("Smoke: no draft to fail for Outbox");
									smokeOutbox.markFailed(failing.id, "Could not reach smtp.juno.test.", false);
									window.webContents.send("mail.outboxChanged", await smokeOutbox.get(failing.id));
									const outboxStep = await window.webContents.executeJavaScript(
										`(async () => {
											await new Promise((r) => setTimeout(r, 900));
											const nav = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith("Outbox"));
											if (!nav) return "no Outbox entry";
											const names = [...document.querySelectorAll("button")].map((el) => el.textContent.trim().replace(/\\d+$/, ""));
											if (names.indexOf("Outbox") !== names.indexOf("Sent") + 1) return "Outbox is not after Sent";
											nav.click();
											await new Promise((r) => setTimeout(r, 900));
											if (!document.body.textContent.includes("Even navragen")) return "the failed message is not in Outbox";
											const line = document.querySelector("[data-mail-status]");
											if (!line) return "no status line";
											if (line.getAttribute("data-tone") !== "warn") return "the status line is " + line.getAttribute("data-tone") + ", not yellow: " + line.textContent;
											if (!line.textContent.includes("1 message was not sent")) return "the status line says " + line.textContent;
											return "ok";
										})()`,
									);
									if (outboxStep !== "ok") throw new Error(`Smoke: outbox ${outboxStep}`);
									const shootOutbox = async (name: string) => {
										for (const theme of ["light", "dark"] as const) {
											nativeTheme.themeSource = theme;
											await window.webContents.executeJavaScript(
												`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
											);
											await new Promise((r) => setTimeout(r, 300));
											const shot = await capture(window.webContents);
											writeFileSync(joinPath(shotDir, `${name}-${theme}.png`), shot.toPNG());
										}
									};
									await shootOutbox("outbox-list");
									const statusOpen = await window.webContents.executeJavaScript(
										`(async () => {
											document.querySelector("[data-mail-status]")?.click();
											await new Promise((r) => setTimeout(r, 500));
											const list = document.querySelector("[data-mail-status-list]");
											if (!list) return "the status line did not open";
											if (!list.textContent.includes("1 message was not sent")) return "the list does not name the failed message";
											if (!list.textContent.includes("is up to date")) return "the list does not name the account";
											return "ok";
										})()`,
									);
									if (statusOpen !== "ok") throw new Error(`Smoke: status ${statusOpen}`);
									await shootOutbox("mail-status-open");
									await window.webContents.executeJavaScript(
										`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
									);
									// Put it back as it was, so the steps after this one find the draft.
									await smokeOutbox.returnToDraft(failing.id);
									console.log("SMOKE_DEMO outbox lists the failed message after Sent, status line yellow");
								}
								if (screen === "Mail") {
									// The list and the composer, both themes, before a thread takes
									// the pane over. The reader is the shot the mail step used to
									// end on, and it is not the screen anybody spends the day in.
									const shoot = async (name: string) => {
										for (const theme of ["light", "dark"] as const) {
											nativeTheme.themeSource = theme;
											await window.webContents.executeJavaScript(
												`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
											);
											await new Promise((r) => setTimeout(r, 300));
											const shot = await capture(window.webContents);
											writeFileSync(joinPath(shotDir, `${name}-${theme}.png`), shot.toPNG());
										}
									};
									await shoot("mail-list");

									// Nothing floats over a row under the pointer. A double click
									// opens it onto Archive, Flag and Trash, as a short swipe does,
									// and Escape closes it again.
									const doubled = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const row = document.querySelector("main[data-shown] ul li[data-swipe-row]");
											if (!row) return "no mail row to double click";
											if (row.querySelector("button[aria-label='Archive'], button[aria-label='Mark read'], button[aria-label='Mark unread']")) return "a mail row still carries the icons that floated over it";
											row.querySelector("[data-swipe-content]").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
											await wait(500);
											const strip = row.querySelector("[data-swipe-reveal]");
											// A busy machine takes longer over the row's spring than the half second above.
											for (let i = 0; i < 30 && [...strip.querySelectorAll("[data-swipe-action]")].some((action) => getComputedStyle(action).opacity !== "1"); i++) await wait(100);
											const rest = row.querySelector("[data-swipe-content]").style.transform;
											if (rest !== "translateX(-" + strip.offsetWidth + "px)") return "a double click left the row at " + (rest || "rest");
											const actions = [...strip.querySelectorAll("[data-swipe-action]")];
											if (actions.length !== 3 || actions.some((action) => getComputedStyle(action).opacity !== "1")) {
												let frames = 0;
												const count = () => { frames += 1; requestAnimationFrame(count); };
												requestAnimationFrame(count);
												await wait(500);
												return "a double click did not show the row's three actions: opacity " + actions.map((action) => getComputedStyle(action).opacity || "none").join(" ") + ", row " + (row.isConnected ? "in the list" : "replaced") + ", page " + document.visibilityState + ", " + frames + " frames in half a second";
											}
											return "ok";
										})()`,
									)) as string;
									if (doubled !== "ok") throw new Error(`Smoke: mail double click: ${doubled}`);
									await shoot("mail-row-open");
									const shut = (await window.webContents.executeJavaScript(
										`(async () => {
											window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await new Promise((r) => setTimeout(r, 500));
											for (let i = 0; i < 30 && document.querySelector("main[data-shown] ul li[data-swipe-row]").dataset.swiping === "true"; i++) await new Promise((r) => setTimeout(r, 100));
											return document.querySelector("main[data-shown] ul li[data-swipe-row]").dataset.swiping === "true" ? "Escape did not close the row a double click opened" : "ok";
										})()`,
									)) as string;
									if (shut !== "ok") throw new Error(`Smoke: mail double click: ${shut}`);

									// A click on a row selects it and shows it beside the list,
									// which is the screen's resting layout, so it gets a picture.
									const shown = await window.webContents.executeJavaScript(
										`(async () => {
											const row = document.querySelector("main[data-shown] ul li[data-list-row]");
											if (!row) return "no row";
											row.click();
											await new Promise((r) => setTimeout(r, 900));
											if (row.getAttribute("aria-selected") !== "true") return "a click did not select the row";
											if (!document.querySelector("main[data-shown] ul li[data-list-row]")) return "the list left when a conversation opened";
											return row.getAttribute("aria-current") === "true" ? "ok" : "the selected conversation is not showing beside the list";
										})()`,
									);
									if (shown !== "ok") throw new Error(`Smoke: mail reading pane: ${shown}`);
									await shoot("mail-reading-pane");

									// Two rows held turn the list into something you file in
									// bulk: a bar floats over its foot with a count and the
									// actions, the per-row icons step aside and the pane says how
									// many are held. It is a second layout, so it gets its own
									// picture.
									const ticked = await window.webContents.executeJavaScript(
										`(async () => {
											const boxes = [...document.querySelectorAll("main[data-shown] ul li[data-list-row] input[type=checkbox]")].slice(0, 2);
											if (boxes.length < 2) return "fewer than two rows to hold";
											const first = boxes[0].closest("[data-list-row]");
											if (first.getAttribute("aria-selected") !== "true") boxes[0].click();
											boxes[1].click();
											await new Promise((r) => setTimeout(r, 500));
											const bar = document.querySelector("[role=toolbar][aria-label=Selection]");
											if (!bar) return "no selection toolbar";
											if (!/^2 (of \\d+ )?selected/.test(bar.textContent.trim())) return "the bar reads " + bar.textContent.trim();
											if (!document.querySelector("main[data-shown]").textContent.includes("2 conversations selected")) return "the pane does not say two are selected";
											return "ok";
										})()`,
									);
									if (ticked !== "ok") throw new Error(`Smoke: mail selection ${ticked}`);
									await shoot("mail-selection");
									// Escape lets the selection go, and the bar with it.
									const letGo = await window.webContents.executeJavaScript(
										`(async () => {
											document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await new Promise((r) => setTimeout(r, 500));
											if (document.querySelector("main[data-shown] ul li[data-list-row][aria-selected=true]")) return "Escape left rows selected";
											return document.querySelector("[role=toolbar][aria-label=Selection]:not([inert])") ? "the bar stayed" : "ok";
										})()`,
									);
									if (letGo !== "ok") throw new Error(`Smoke: mail selection: ${letGo}`);

									// Dragging from the empty space beside the rows draws a
									// rectangle, and the rows it crosses are selected while the
									// button is still down.
									const banded = await window.webContents.executeJavaScript(
										`(async () => {
											const holder = document.querySelector("main[data-shown] [data-list]");
											const rows = [...document.querySelectorAll("main[data-shown] ul li[data-list-row]")];
											if (!holder || rows.length < 2) return "fewer than two rows to drag over: " + rows.length + (holder ? "" : ", and no list");
											const first = rows[0].getBoundingClientRect();
											const second = rows[1].getBoundingClientRect();
											const at = (type, x, y) => new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
											holder.dispatchEvent(at("mousedown", first.right + 4, first.top + 6));
											window.dispatchEvent(at("mousemove", first.right - 30, first.top + 20));
											window.dispatchEvent(at("mousemove", second.left + 60, second.bottom - 6));
											await new Promise((r) => setTimeout(r, 400));
											window.__smokeBand = { rows, at, x: second.left + 60, y: second.bottom - 6 };
											return document.querySelector("[data-band]") ? "ok" : "no rectangle was drawn";
										})()`,
									);
									if (banded !== "ok") throw new Error(`Smoke: mail rectangle select: ${banded}`);
									// Held down while both themes are photographed, so the rectangle is in the pictures.
									await shoot("mail-rectangle");
									const bandDone = await window.webContents.executeJavaScript(
										`(async () => {
											const { rows, at, x, y } = window.__smokeBand;
											const held = rows.filter((row) => row.getAttribute("aria-selected") === "true").length;
											const band = document.querySelector("[data-band]");
											const size = band ? band.getBoundingClientRect() : null;
											window.dispatchEvent(at("mouseup", x, y));
											await new Promise((r) => setTimeout(r, 300));
											if (!size || size.width < 20 || size.height < 20) return "no rectangle was drawn";
											if (held !== 2) return "the rectangle selected " + held + " rows, not the two it crossed";
											if (document.querySelector("[data-band]")) return "the rectangle stayed after the button came up";
											if (rows.filter((row) => row.getAttribute("aria-selected") === "true").length !== 2) return "the selection did not stay";
											document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await new Promise((r) => setTimeout(r, 400));
											return "ok";
										})()`,
									);
									if (bandDone !== "ok") throw new Error(`Smoke: mail rectangle select: ${bandDone}`);

									// A conversation dragged onto Clients in the rail opens the
									// list of clients beside it, and letting go on a row files it
									// there. The drag is repeated, as a real one is, so the rail
									// does not take the silence for the end of it.
									const dropOpen = await window.webContents.executeJavaScript(
										`(async () => {
											const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
											const row = document.querySelector("main[data-shown] ul li[data-list-row]");
											if (!row) return "no conversation to drag";
											const dt = new DataTransfer();
											dt.setData("application/x-juno-mail-threads", JSON.stringify([row.getAttribute("data-list-row")]));
											window.__smokeDrag = dt;
											const nav = document.querySelector('[data-nav="clients"]');
											const fire = (el, type) => {
												const r = el.getBoundingClientRect();
												el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 20, clientY: r.top + r.height / 2 }));
											};
											fire(row, "dragover");
											await sleep(100);
											window.__smokeDragTimer = setInterval(() => fire(document.querySelector("[data-drop-target]") ?? nav, "dragover"), 80);
											for (let i = 0; i < 60 && !document.querySelector("[data-drop-target]"); i += 1) await sleep(100);
											if (!document.querySelector('[data-drop-place="client"]')) return "Clients was not offered as a place to drop";
											if (!document.querySelector('[data-drop-place="project"]')) return "Projects was not offered as a place to drop";
											if (!document.querySelector('[data-drop-list="client"] [data-drop-target]')) return "no list of clients opened";
											await sleep(300);
											return document.querySelector("[data-drop-target]").textContent.includes("Drop to file here") ? "ok" : "the row under the pointer did not light";
										})()`,
									);
									if (dropOpen !== "ok") {
										await window.webContents.executeJavaScript("clearInterval(window.__smokeDragTimer)");
										throw new Error(`Smoke: mail drop on a client: ${dropOpen}`);
									}
									await shoot("mail-drop-on-client");
									const filed = await window.webContents.executeJavaScript(
										`(async () => {
											clearInterval(window.__smokeDragTimer);
											const target = document.querySelector("[data-drop-target]");
											const name = target.querySelector(".truncate").textContent.trim();
											target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: window.__smokeDrag }));
											await new Promise((r) => setTimeout(r, 1200));
											if (document.querySelector("[data-drop-list]")) return "the list stayed after the drop";
											if (document.querySelector("[data-drop-place]")) return "the rail stayed outlined after the drop";
											return document.body.textContent.includes("Filed under " + name + ".") ? "ok" : "no note that it was filed under " + name;
										})()`,
									);
									if (filed !== "ok") throw new Error(`Smoke: mail drop on a client: ${filed}`);

									// The same list serves a folder the user made and the trash,
									// so selection has to work in both. The trash is the one that
									// offers "delete forever" where the others offer the bin.
									for (const [folder, removeLabel] of [
										["Offertes", "Trash"],
										["Trash", "Delete"],
									] as const) {
										const held = await window.webContents.executeJavaScript(
											`(async () => {
												const nav = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith(${JSON.stringify(folder)}));
												if (!nav) return "no folder";
												nav.click();
												await new Promise((r) => setTimeout(r, 800));
												const box = document.querySelector("main[data-shown] ul li[data-list-row] input[type=checkbox]");
												if (!box) return "no rows";
												box.click();
												await new Promise((r) => setTimeout(r, 400));
												if (box.closest("[data-list-row]").getAttribute("aria-selected") !== "true") return "the box did not select its row";
												// One row keeps its actions on the row, behind a swipe; the bar is for two and more.
												const last = [...box.closest("[data-list-row]").querySelectorAll("[data-swipe-action]")].pop();
												if (last?.textContent.trim() !== ${JSON.stringify(removeLabel)}) return "the row's last action is " + (last?.textContent.trim() ?? "missing") + ", not " + ${JSON.stringify(removeLabel)};
												box.click();
												await new Promise((r) => setTimeout(r, 300));
												return "ok";
											})()`,
										);
										if (held !== "ok") throw new Error(`Smoke: selection in ${folder}: ${held}`);
									}
									await window.webContents.executeJavaScript(
										`(() => {
											const nav = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith("Inbox"));
											if (nav) nav.click();
										})()`,
									);
									await new Promise((r) => setTimeout(r, 800));

									const composed = await window.webContents.executeJavaScript(
										`(async () => {
											// Writing is an item in Mail's own New menu, which is New at
											// the right of the title bar. It offers what Mail starts and
											// nothing that belongs to another screen.
											const plus = document.querySelector("header button[data-new]");
											if (!plus) return "no new button";
											plus.click();
											await new Promise((r) => setTimeout(r, 300));
											const labels = [...document.querySelectorAll("[role=menuitem]")].map((el) => el.textContent.trim());
											if (!labels.some((label) => label.startsWith("Styled mail"))) return "no Styled mail in Mail's New menu";
											if (labels.some((label) => label.startsWith("New client"))) return "Mail's New menu still offers a new client";
											const open = [...document.querySelectorAll("[role=menuitem]")].find((el) => el.textContent.trim().startsWith("Message"));
											if (!open) return "no Message item";
											open.click();
											await new Promise((r) => setTimeout(r, 700));
											return document.querySelector("input[role=combobox]") ? "ok" : "no composer";
										})()`,
									);
									if (composed !== "ok") throw new Error(`Smoke: compose ${composed}`);
									await shoot("mail-compose");
									// The two buttons that start the toolbar: the intro menu lists what
									// a first install is given, and a right click reaches the manage
									// page, which comes back to the composer.
									const blockMenu = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const intro = document.querySelector("button[aria-label='Intro']");
											if (!intro || !document.querySelector("button[aria-label='Outro']")) return "no intro and outro buttons";
											intro.click();
											await wait(300);
											const menu = document.querySelector("[role=menu][aria-label='Intro']");
											if (!menu) return "no intro menu";
											const rows = [...menu.querySelectorAll("[role=menuitem]")].map((el) => el.textContent.trim());
											if (rows.length < 4 || !rows.some((row) => row.startsWith("Formal")) || !rows.some((row) => row.startsWith("No intro"))) return "unexpected rows " + rows.join(" | ");
											[...menu.querySelectorAll("[role=menuitem]")][1].dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
											await wait(200);
											return "ok";
										})()`,
									);
									if (blockMenu !== "ok") throw new Error(`Smoke: intro menu ${blockMenu}`);
									await shoot("mail-compose-intro");
									// Choosing an intro and an outro puts their text in as it is written.
									// Intros and outros are plain text, so nothing turns into a chip and no
									// brace reaches the message.
									const chipsIn = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const choose = async (label, name) => {
												let menu = document.querySelector("[role=menu][aria-label='" + label + "']");
												if (!menu) {
													document.querySelector("button[aria-label='" + label + "']").click();
													await wait(300);
													menu = document.querySelector("[role=menu][aria-label='" + label + "']");
												}
												const item = menu && [...menu.querySelectorAll("[role=menuitem]")].find((el) => el.textContent.trim().startsWith(name));
												if (!item) return false;
												item.click();
												await wait(500);
												return true;
											};
											if (!(await choose("Intro", "Friendly"))) return "no Friendly intro";
											if (!(await choose("Outro", "Kind regards"))) return "no Kind regards outro";
											const editor = document.querySelector("[role=textbox][aria-label='Message']");
											if (!editor.textContent.includes("Dag,")) return "the intro is not in the message";
											if (!editor.textContent.includes("Met vriendelijke groeten,")) return "the outro is not in the message";
											if (editor.querySelector("[data-juno-variable]")) return "an intro or outro put a chip in";
											if (editor.textContent.includes("{{")) return "braces in the message";
											return "ok";
										})()`,
									);
									if (chipsIn !== "ok") throw new Error(`Smoke: composer chips ${chipsIn}`);
									await shoot("mail-compose-blocks");
									// The right click is the platform's menu (decision 59), which a page
									// cannot click. Menu.popup is stood in for while the button is right
									// clicked: it records what the main process offered and chooses
									// "Manage intros and outros" the way a person would.
									const realPopup = Menu.prototype.popup;
									let offered: string[] = [];
									Menu.prototype.popup = function (this: Menu, options) {
										offered = this.items.map((item) => item.label);
										this.items.find((item) => item.label === "Manage intros and outros")?.click();
										options?.callback?.();
									};
									try {
										await window.webContents.executeJavaScript(
											`(async () => {
												// The pick above closed its menu, so nothing is open to dismiss.
												const intro = document.querySelector("button[aria-label='Intro']");
												intro.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));
												await new Promise((r) => setTimeout(r, 300));
											})()`,
										);
									} finally {
										Menu.prototype.popup = realPopup;
									}
									if (!offered.includes("Manage intros and outros")) throw new Error(`Smoke: the intro menu offered ${offered.join(" | ") || "nothing"}`);
									// Intros and outros are kept in settings, which opens over the
									// message on the page that lists them, and the message waits behind it.
									const { closeSettingsWindow: closeBlocks, getSettingsWindow: blocksWindow } = await import("./main/windows");
									let blocksSettings: Electron.BrowserWindow | null = null;
									for (let tries = 0; tries < 30 && !blocksSettings; tries++) {
										blocksSettings = blocksWindow();
										if (!blocksSettings) await new Promise((resolve) => setTimeout(resolve, 100));
									}
									if (!blocksSettings) throw new Error("Smoke: Manage intros and outros opened no settings window");
									const blocksPage = (await blocksSettings.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											for (let i = 0; i < 40 && ![...document.querySelectorAll("h1")].some((el) => el.textContent.includes("Intros and outros")); i++) await wait(100);
											if (![...document.querySelectorAll("h1")].some((el) => el.textContent.includes("Intros and outros"))) return "no intros page";
											// The list reads after the page paints.
											for (let i = 0; i < 40 && !document.querySelector("button[aria-label='Edit Friendly']"); i++) await wait(100);
											const edit = document.querySelector("button[aria-label='Edit Friendly']");
											if (!edit) return "Friendly is not listed, the page shows: " + document.querySelector("main")?.innerText.slice(0, 300);
											edit.click();
											await wait(400);
											// Plain text, so a textarea under its label rather than an editor with chips.
											const text = [...document.querySelectorAll("label")].find((el) => el.textContent.trim() === "Text");
											if (!text || !(text.control instanceof HTMLTextAreaElement)) return "no text field";
											return "ok";
										})()`,
									)) as string;
									if (blocksPage !== "ok") throw new Error(`Smoke: manage page ${blocksPage}`);
									closeBlocks();
									await new Promise((resolve) => setTimeout(resolve, 500));
									const backToCompose = (await window.webContents.executeJavaScript(
										`document.querySelector("input[role=combobox]") ? "ok" : "the composer did not stay open"`,
									)) as string;
									if (backToCompose !== "ok") throw new Error(`Smoke: back to the composer ${backToCompose}`);

									// Enter with spaced lines, the default (decision 99): a line typed under
									// the intro, a real Enter pressed, and an empty line between it and the
									// next. The lines are taken out again so the walk goes on as it was.
									await window.webContents.executeJavaScript(
										`(() => {
											const editor = document.querySelector("[role=textbox][aria-label='Message']");
											const line = document.createElement("div");
											line.id = "smoke-spaced";
											line.textContent = "Smoke line";
											const intro = editor.querySelector("[data-juno-block='intro']");
											editor.insertBefore(line, intro ? intro.nextSibling : editor.firstChild);
											editor.focus();
											const range = document.createRange();
											range.setStart(line.firstChild, line.firstChild.length);
											range.collapse(true);
											const selection = window.getSelection();
											selection.removeAllRanges();
											selection.addRange(range);
										})()`,
									);
									window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
									window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
									await new Promise((resolve) => setTimeout(resolve, 300));
									const spaced = (await window.webContents.executeJavaScript(
										`(() => {
											const line = document.getElementById("smoke-spaced");
											const gap = line?.nextElementSibling;
											const next = gap?.nextElementSibling;
											const empty = (el) => el && el.tagName === "DIV" && !el.textContent.trim();
											const result = !line ? "the line went" : !empty(gap) ? "no empty line under it: " + (gap?.outerHTML ?? "nothing") : !empty(next) ? "no new line to write on" : "ok";
											next?.remove();
											gap?.remove();
											line?.remove();
											return result;
										})()`,
									)) as string;
									if (spaced !== "ok") throw new Error(`Smoke: spaced Enter ${spaced}`);

									// Spelling (decision 100): a misspelled word typed into the message
									// is right-clicked for real, so Chromium says which word it was, and
									// the first correction replaces it. The intro and outro are Dutch, so
									// the message is checked in Dutch and offers English instead.
									await window.webContents.executeJavaScript(
										`(() => {
											const editor = document.querySelector("[role=textbox][aria-label='Message']");
											const line = document.createElement("div");
											line.id = "smoke-spelling";
											line.textContent = "Smoke vandaagg";
											const intro = editor.querySelector("[data-juno-block='intro']");
											editor.insertBefore(line, intro ? intro.nextSibling : editor.firstChild);
											editor.focus();
											const range = document.createRange();
											range.setStart(line.firstChild, line.firstChild.length);
											range.collapse(true);
											window.getSelection().removeAllRanges();
											window.getSelection().addRange(range);
										})()`,
									);
									// A word is checked once it is finished, so a space is typed after it.
									window.webContents.sendInputEvent({ type: "char", keyCode: " " });
									const spellPoint = (await window.webContents.executeJavaScript(
										`(async () => {
											await new Promise((r) => setTimeout(r, 1500));
											const text = document.getElementById("smoke-spelling").firstChild;
											const at = text.data.indexOf("vandaagg");
											const range = document.createRange();
											range.setStart(text, at + 3);
											range.setEnd(text, at + 4);
											const box = range.getBoundingClientRect();
											return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
										})()`,
									)) as { x: number; y: number };
									window.webContents.sendInputEvent({ type: "mouseDown", button: "right", clickCount: 1, ...spellPoint });
									window.webContents.sendInputEvent({ type: "mouseUp", button: "right", clickCount: 1, ...spellPoint });
									const spellMenu = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											for (let i = 0; i < 20 && !document.querySelector("[role=menu][aria-label='Edit message']"); i++) await wait(100);
											const menu = document.querySelector("[role=menu][aria-label='Edit message']");
											if (!menu) return { error: "no menu opened" };
											return { labels: [...menu.querySelectorAll("[role=menuitem]")].map((el) => el.innerText.split("\\n")[0].trim()) };
										})()`,
									)) as { error?: string; labels?: string[] };
									const spellLabels = spellMenu.labels ?? [];
									if (spellMenu.error) throw new Error(`Smoke: spelling ${spellMenu.error}`);
									if (!spellLabels.includes("Add to dictionary")) throw new Error(`Smoke: the spelling menu offered ${spellLabels.join(" | ")}`);
									if (!spellLabels.includes("Check in English")) {
										throw new Error(`Smoke: the message was not read as Dutch, the menu offered ${spellLabels.join(" | ")}`);
									}
									await shoot("mail-compose-spelling");
									const corrected = (await window.webContents.executeJavaScript(
										`(async () => {
											const first = document.querySelector("[role=menu][aria-label='Edit message'] [role=menuitem]");
											const suggestion = first.innerText.trim();
											first.click();
											await new Promise((r) => setTimeout(r, 300));
											const line = document.getElementById("smoke-spelling");
											const text = line?.textContent ?? "";
											line?.remove();
											return text.includes("vandaagg") ? "the word was not replaced: " + text : text.includes(suggestion) ? "ok" : "it reads " + text;
										})()`,
									)) as string;
									if (corrected !== "ok") throw new Error(`Smoke: spelling correction ${corrected}`);

									// Attaching: every document, searchable, and this computer. The
									// list opens over the message and closes on a second press.
									const attachList = await window.webContents.executeJavaScript(
										`(async () => {
											const button = document.querySelector("button[aria-label='Attach']");
											if (!button) return "no attach button";
											button.click();
											await new Promise((r) => setTimeout(r, 700));
											if (!document.querySelector("input[aria-label='Search documents']")) return "no document search";
											const fromHere = [...document.querySelectorAll("button")].some((el) => el.textContent.trim() === "From this computer");
											return fromHere ? "ok" : "no way to attach from this computer";
										})()`,
									);
									if (attachList !== "ok") throw new Error(`Smoke: compose attach ${attachList}`);
									await shoot("mail-compose-attach");
									// Files dropped on the message: copied onto the draft and listed
									// with their size. A PDF can be kept as a document once sent, and
									// is not by default; anything else is sent only.
									const dropped = await window.webContents.executeJavaScript(
										`(async () => {
											document.querySelector("button[aria-label='Attach']").click();
											await new Promise((r) => setTimeout(r, 300));
											const target = document.querySelector("button[aria-label='Attach']").closest(".relative.flex.h-full");
											if (!target) return "no drop target";
											const data = new DataTransfer();
											data.items.add(new File(["smoke"], "Planning.xlsx"));
											data.items.add(new File(["%PDF-1.4 smoke"], "Offerte.pdf"));
											target.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: data }));
											target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
											await new Promise((r) => setTimeout(r, 1500));
											const list = document.querySelector("ul[aria-label='Attachments']");
											if (!list || !list.textContent.includes("Planning.xlsx") || !list.textContent.includes("Offerte.pdf")) return "the dropped files are not listed";
											if (!list.textContent.includes("Sent only")) return "the spreadsheet is offered to Documents";
											const boxes = list.querySelectorAll("input[type=checkbox]");
											if (boxes.length !== 1) return "expected one choice to keep, for the PDF, found " + boxes.length;
											if (boxes[0].checked) return "the PDF is kept by default";
											return "ok";
										})()`,
									);
									if (dropped !== "ok") throw new Error(`Smoke: compose drop ${dropped}`);
									await shoot("mail-compose-files");
									// The marker of a list is chosen under its button, which grows a
									// chevron while the caret is in a list. Each choice has to be on the
									// list itself, and numbers have to turn it into the other kind.
									const marked = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const editor = document.querySelector("[role=textbox][aria-label='Message']");
											if (document.querySelector("button[aria-label='List marker']")) return "the marker can be chosen outside a list";
											editor.focus();
											const line = document.createElement("div");
											line.textContent = "Teksten voor de homepage";
											editor.prepend(line);
											getSelection().collapse(line.firstChild, line.firstChild.length);
											document.querySelector("button[aria-label='Bullet list']").click();
											await wait(200);
											if (getSelection().anchorOffset !== "Teksten voor de homepage".length) return "making a list moved the caret to " + getSelection().anchorOffset;
											document.execCommand("insertParagraph");
											document.execCommand("insertText", false, "Foto's van de zaak");
											await wait(200);
											const list = () => editor.querySelector("ul, ol");
											if (!list() || list().tagName !== "UL" || list().children.length !== 2) return "no list of two lines: " + editor.innerHTML.slice(0, 300);
											if (getComputedStyle(list()).listStyleType !== "disc") return "a new list shows " + getComputedStyle(list()).listStyleType;
											const pick = async (name) => {
												const chevron = document.querySelector("button[aria-label='List marker']");
												if (!chevron) return "no chevron beside the list button";
												chevron.click();
												await wait(250);
												const item = [...document.querySelectorAll("[role=menu][aria-label='List marker'] [role=menuitemradio]")].find((el) => el.textContent.trim().startsWith(name));
												if (!item) return "no " + name + " in the menu";
												item.click();
												await wait(250);
												return document.querySelector("[role=menu][aria-label='List marker']") ? "the menu stayed open" : "";
											};
											for (const [name, tag, type] of [
												["Letters", "OL", "lower-alpha"],
												["Numbers", "OL", "decimal"],
												["Check", "UL", '"✓ "'],
												["Dot", "UL", "disc"],
												["Dash", "UL", '"- "'],
											]) {
												const wrong = await pick(name);
												if (wrong) return wrong;
												if (editor.querySelectorAll("ul, ol").length !== 1) return name + " split the list: " + editor.innerHTML.slice(0, 300);
												const now = getComputedStyle(list()).listStyleType;
												if (list().tagName !== tag || now !== type) return name + " gave a " + list().tagName + " with " + now;
												if (list().children.length !== 2 || !list().lastChild.contains(getSelection().anchorNode)) return name + " left " + list().children.length + " lines in the list";
											}
											// The list button on its own changes the kind, and the dash does not go along.
											document.querySelector("button[aria-label='Numbered list']").click();
											await wait(200);
											if (list().tagName !== "OL" || getComputedStyle(list()).listStyleType !== "decimal") return "a dashed list made numbered shows " + getComputedStyle(list()).listStyleType;
											const dash = await pick("Dash");
											if (dash) return dash;
											document.querySelector("button[aria-label='List marker']").click();
											await wait(300);
											const checked = document.querySelector("[role=menuitemradio][aria-checked=true]");
											return checked && checked.textContent.includes("Dash") ? "ok" : "the menu does not check the marker in use";
										})()`,
									);
									if (marked !== "ok") throw new Error(`Smoke: list marker ${marked}`);
									await shoot("mail-compose-list-marker");
									const markerClosed = await window.webContents.executeJavaScript(
										`(async () => {
											document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await new Promise((r) => setTimeout(r, 300));
											if (document.querySelector("[role=menu][aria-label='List marker']")) return "Escape left the menu open";
											return document.querySelector("[role=textbox][aria-label='Message']") ? "ok" : "Escape closed the composer with the menu";
										})()`,
									);
									if (markerClosed !== "ok") throw new Error(`Smoke: list marker ${markerClosed}`);
									// A subject, then Escape, which is the composer's only way
									// out since it became a full-screen form. Typing first is what
									// gives autosave something to write, and the draft it leaves
									// behind is what the Drafts step below has to show.
									const closed = await window.webContents.executeJavaScript(
										`(async () => {
											const label = [...document.querySelectorAll("label")].find((el) => el.textContent.trim().startsWith("Subject"));
											const field = label ? document.getElementById(label.htmlFor) : null;
											if (!field) return "no subject field";
											const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
											setValue.call(field, "Smoke draft");
											field.dispatchEvent(new Event("input", { bubbles: true }));
											await new Promise((r) => setTimeout(r, 1500));
											document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await new Promise((r) => setTimeout(r, 900));
											return document.querySelector("main[data-shown] ul li") ? "ok" : "the list did not come back";
										})()`,
									);
									if (closed !== "ok") throw new Error(`Smoke: compose close ${closed}`);
									const markedDraft = (await (await import("./main/services/mail-outbox")).list({})).find((message) => message.subject === "Smoke draft");
									if (!markedDraft?.bodyHtml?.includes("list-style-type: &quot;- &quot;") || !markedDraft.bodyHtml.includes("padding-left: 24px")) {
										throw new Error(`Smoke: the saved draft lost its list marker: ${markedDraft?.bodyHtml?.slice(0, 300)}`);
									}

									// A reply sent from Juno, with the Sent folder not synced yet. The
									// reader has to list it from the outbox in the thread opened below.
									const { getThread: getSmokeThread, listThreads: listSmokeThreads } = await import("./main/services/mail-threads");
									const smokeOutbox = await import("./main/services/mail-outbox");
									const [newestThread] = await listSmokeThreads({ limit: 1 });
									const answered = newestThread ? (await getSmokeThread(newestThread.id))?.messages.at(-1) : undefined;
									if (!newestThread || !answered) throw new Error("Smoke: no thread to answer");
									const smokeReply = await smokeOutbox.createDraft({
										accountId: answered.accountId,
										to: [answered.from ?? { name: null, address: "laura@obet.be" }],
										subject: `Re: ${newestThread.subject}`,
										bodyText: "Smoke reply, sent before the Sent folder is synced.",
										replyToMessageId: answered.id,
									});
									await smokeOutbox.requestSend(smokeReply.id);
									await mailSend.processQueue();
									if ((await smokeOutbox.get(smokeReply.id))?.state !== "sent") throw new Error("Smoke: the reply did not send");

									// Opens the newest thread, so the reader and its frame are in
									// the picture, and checks the frame actually loaded a body.
									const mailResponses: { url: string; statusCode: number }[] = [];
									window.webContents.session.webRequest.onCompleted(
										{ urls: ["app://mail/*"] },
										(details) => {
											mailResponses.push({ url: details.url, statusCode: details.statusCode });
										},
									);
									const opened = await window.webContents.executeJavaScript(
										`(async () => {
											const row = document.querySelector("main[data-shown] ul li[data-list-row]");
											if (!row) return "no rows";
											row.click();
											await new Promise((r) => setTimeout(r, 1200));
											// A sender nobody has trusted and no client link shows a question
											// instead of the body. Trusting this one message is what a person
											// reading it would do, and it leaves the sender untrusted.
											const trust = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Trust this email");
											if (trust) {
												trust.click();
												await new Promise((r) => setTimeout(r, 1200));
											}
											return document.querySelector('iframe[src^="app://mail/message/"]') ? "ok" : "no frame";
										})()`,
									);
									if (opened !== "ok") throw new Error(`Smoke: mail reader ${opened}`);
									// The reader shows one message at a time and lists the whole
									// conversation beside it, so the sent reply is a row of that list first.
									const outgoingShown = await window.webContents.executeJavaScript(
										`(async () => {
											const rows = [...document.querySelectorAll('aside[aria-label="Conversation"] ol button')];
											const sent = rows.filter((el) => el.textContent.trim().startsWith("You"));
											if (sent.length !== 1) return "the sent reply is not listed in its thread";
											sent[0].click();
											await new Promise((r) => setTimeout(r, 400));
											if (document.querySelectorAll("article[data-outgoing]").length !== 1) return "the sent reply did not open";
											return "ok";
										})()`,
									);
									if (outgoingShown !== "ok") throw new Error(`Smoke: mail reader ${outgoingShown}`);
									await shoot("mail-outgoing");
									// Back to the received message, which is what the frame checks below read.
									await window.webContents.executeJavaScript(
										`(async () => {
											const rows = [...document.querySelectorAll('aside[aria-label="Conversation"] ol button')];
											rows.find((el) => !el.textContent.trim().startsWith("You"))?.click();
											await new Promise((r) => setTimeout(r, 1200));
										})()`,
									);
									await window.webContents.executeJavaScript(`document.querySelector("article")?.closest(".overflow-y-auto")?.scrollTo(0, 0)`);
									// A frame the CSP refused would sit on about:blank. One that
									// navigated to the mail origin proves the scheme host answered
									// and the frame-src rule let it through.
									const mailFrame = window.webContents.mainFrame.framesInSubtree.find((f) =>
										f.url.startsWith("app://mail/message/"),
									);
									if (!mailFrame)
										throw new Error("Smoke: the message frame did not load from app://mail");
									// The frame remains opaque to the app. The request log says whether
									// the scheme host answered it with a body.
									const served = mailResponses.find((r) => r.url === mailFrame.url);
									if (!served || served.statusCode !== 200) {
										throw new Error(
											`Smoke: the message frame got ${served?.statusCode ?? "no response"}`,
										);
									}
									console.log(`SMOKE_DEMO mail frame=${mailFrame.url}`);
									await new Promise((r) => setTimeout(r, 400));

									const measured = await window.webContents.executeJavaScript(
										`(async () => {
											const frame = document.querySelector('iframe[title^="Message from"]');
											if (!frame) return "no frame";
											return frame.style.height ? "ok" : "no measured height";
										})()`,
									);
									if (measured !== "ok") throw new Error(`Smoke: mail reader height ${measured}`);
									// The conversation runs newest first. Two fingers moved right over
									// the message push it away and left bring it back, both reported by
									// the message's own frame, and right over the column closes it too.
									const conversationOpen = () =>
										window.webContents.executeJavaScript(
											`(() => {
												const column = document.querySelector("[data-mail-conversation]");
												return column ? column.dataset.open + ":" + Math.round(column.getBoundingClientRect().width) : "none";
											})()`,
										);
									const swipeMail = async (deltaX: number, markup = "") => {
										await mailFrame.executeJavaScript(
											`(() => {
												const extra = ${JSON.stringify(markup)};
												if (extra) document.body.insertAdjacentHTML("beforeend", extra);
												const at = document.getElementById("smoke-wide") ?? document.body;
												for (let i = 0; i < 6; i++) at.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaX: ${deltaX}, deltaY: 0 }));
												document.getElementById("smoke-wide")?.remove();
											})()`,
										);
										await new Promise((r) => setTimeout(r, 900));
										return conversationOpen();
									};
									const newestFirst = await window.webContents.executeJavaScript(
										`document.querySelector('aside[aria-label="Conversation"] ol button')?.textContent.trim().startsWith("You") ?? false`,
									);
									if (!newestFirst) throw new Error("Smoke: the reply just sent is not at the top of the conversation");
									// The usual window leaves the pane too narrow for the column, and then a swipe changes nothing.
									if ((await swipeMail(-20)) !== "true:0") throw new Error(`Smoke: a swipe in a narrow pane left the conversation ${await conversationOpen()}`);
									const mailBounds = window.getBounds();
									window.setBounds({ ...mailBounds, width: 1760 });
									await new Promise((r) => setTimeout(r, 900));
									if ((await conversationOpen()) !== "true:348") throw new Error(`Smoke: the conversation column starts ${await conversationOpen()}`);
									const swipes = [await swipeMail(-20)];
									await shoot("mail-conversation-closed");
									swipes.push(
										await swipeMail(20, '<div id="smoke-wide" style="width:100px;overflow-x:auto"><div style="width:900px">wide</div></div>'),
										await swipeMail(20),
									);
									await window.webContents.executeJavaScript(
										`(() => {
											const row = document.querySelector('aside[aria-label="Conversation"] ol button');
											for (let i = 0; i < 6; i++) row.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: -20, deltaY: 0 }));
										})()`,
									);
									await new Promise((r) => setTimeout(r, 900));
									swipes.push(await conversationOpen(), await swipeMail(20));
									console.log(`SMOKE_DEMO conversation swipes=${swipes.join(" ")}`);
									if (swipes.join(" ") !== "false:0 false:0 true:348 false:0 true:348") throw new Error(`Smoke: the conversation swipes went ${swipes.join(" ")}`);
									await shoot("mail-conversation");
									window.setBounds(mailBounds);
									await new Promise((r) => setTimeout(r, 600));
									// A link in the message is clickable and hovering it shows the real
									// address with a way to open or copy it. The frame reports the hover to
									// the window, which draws the popover; the shell opens https and nothing
									// else, however the address got here.
									const hovered = await mailFrame.executeJavaScript(
										`(() => {
											const a = document.querySelector("a[data-href]");
											if (!a) return "no link in the message";
											a.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
											return "ok";
										})()`,
									);
									if (hovered !== "ok") throw new Error(`Smoke: link hover ${hovered}`);
									await new Promise((r) => setTimeout(r, 500));
									const popover = await window.webContents.executeJavaScript(
										`(() => {
											const box = document.querySelector("[role=group][aria-label='Link address']");
											if (!box) return "no popover";
											if (!box.textContent.includes("https://hyge.example/aanbod")) return "wrong address " + box.textContent;
											return [...box.querySelectorAll("button")].map((b) => b.textContent.trim()).join("|");
										})()`,
									);
									if (popover !== "Open in browser|Copy link") throw new Error(`Smoke: link popover ${popover}`);
									await shoot("mail-link-hover");
									for (const bad of ["http://example.com", "javascript:alert(1)", "mailto:a@b.be", "file:///c:/windows/system32/calc.exe"]) {
										const refused = await window.webContents.executeJavaScript(
											`window.juno.mail.openLink(${JSON.stringify(bad)}).then(() => "opened", () => "refused")`,
										);
										if (refused !== "refused") throw new Error(`Smoke: a link ${bad} reached the shell`);
									}
									await mailFrame.executeJavaScript(`document.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))`);
									await new Promise((r) => setTimeout(r, 500));

									// A conversation filed under a project saves its attachments there in
									// one click (the chip's own button and the right-click menu), and an
									// attachment already kept says so and opens its document instead.
									const smokeProjectsForMail = await import("./main/services/projects");
									const smokeMailDocuments = await import("./main/services/document-mail");
									const { entriesFor: smokeMenuEntries } = await import("./main/services/menu-registry");
									const offerThread = (await listSmokeThreads({ limit: 50 })).find((thread) => thread.subject.includes("Offerte website"));
									const offerProject = (await smokeProjectsForMail.list({})).find((project) => project.name.includes("Juno"));
									if (!offerThread || !offerProject) throw new Error("Smoke: no conversation with an attachment, or no project to file it under");
									await (await import("./main/services/mail-threads")).linkProject(offerThread.id, offerProject.id);
									const offerFiles = await smokeMailDocuments.forThread(offerThread.id);
									const offerFile = offerFiles.attachments[0];
									if (!offerFile || offerFile.document) throw new Error("Smoke: the conversation's attachment is missing, or already a document");
									const offerMenu = await smokeMenuEntries({ kind: "attachment", id: offerFile.attachmentId, context: null, x: 0, y: 0 });
									if (!offerMenu.some((entry) => entry.id === "save-to-place" && entry.label === `Save to ${offerProject.name}`)) {
										throw new Error(`Smoke: the attachment menu offered ${offerMenu.map((entry) => entry.label).join(" | ")}`);
									}
									const offerOpened = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const back = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Back");
											if (back) { back.click(); await wait(700); }
											const row = [...document.querySelectorAll("main[data-shown] ul li[data-list-row]")].find((el) => el.textContent.includes("Offerte website"));
											if (!row) return "no row for the conversation with the attachment";
											row.click();
											await wait(1200);
											const trust = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Trust this email");
											if (trust) { trust.click(); await wait(900); }
											// The message that carries the file, which may not be the one that opened.
											const withFile = [...document.querySelectorAll('aside[aria-label="Conversation"] ol button')].find((el) => el.textContent.includes("Nathan") || el.textContent.startsWith("You"));
											if (!document.querySelector("[data-attachment-chip]") && withFile) { withFile.click(); await wait(900); }
											for (let i = 0; i < 20 && !document.querySelector("[data-attachment-chip] button[aria-label^='Save to ']"); i++) await wait(150);
											const save = document.querySelector("[data-attachment-chip] button[aria-label^='Save to ']");
											if (!save) return "no one-click save on the attachment";
											if (save.getAttribute("aria-label") !== ${JSON.stringify(`Save to ${offerProject.name}`)}) return "the save names " + save.getAttribute("aria-label");
											document.querySelector("[data-attachment-chip]").scrollIntoView({ block: "center" });
											return "ok";
										})()`,
									);
									if (offerOpened !== "ok") throw new Error(`Smoke: attachment save ${offerOpened}`);
									await shoot("mail-attachment-save");
									// The preview's header says where the file will be kept and keeps
									// it there, with a menu to change the place (the column it replaced
									// is gone).
									const previewOf = `async () => {
										const wait = (ms) => new Promise((r) => setTimeout(r, ms));
										const chip = document.querySelector("[data-attachment-chip] button[title^='Preview ']");
										if (!chip) return "no preview button on the attachment";
										chip.focus();
										chip.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
										for (let i = 0; i < 30 && !document.querySelector("[data-full-preview]"); i++) await wait(100);
										return document.querySelector("[data-full-preview]") ? "ok" : "Space opened no preview of the attachment";
									}`;
									const keepHeader = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const opened = await (${previewOf})();
											if (opened !== "ok") return opened;
											const frame = document.querySelector("[data-full-preview]");
											if (frame.querySelector("aside")) return "the preview still has a column";
											const picker = frame.querySelector("button[aria-label='Where to keep this file']");
											if (!picker) return "no place to keep it in the header";
											for (let i = 0; i < 20 && !picker.textContent.includes(${JSON.stringify(offerProject.name)}); i++) await wait(150);
											if (!picker.textContent.includes(${JSON.stringify(offerProject.name)})) return "the place reads " + picker.textContent;
											if (![...frame.querySelectorAll("button")].some((el) => el.textContent.trim() === "Keep")) return "no Keep beside the place";
											picker.click();
											await wait(400);
											const menu = document.querySelector("[role='dialog'][aria-label='Where to keep it']");
											if (!menu) return "the place opened no menu";
											if (!menu.textContent.includes("Keep under no client, in Files")) return "the menu has no way to keep it in Files";
											return "ok";
										})()`,
									);
									if (keepHeader !== "ok") throw new Error(`Smoke: attachment preview ${keepHeader}`);
									await shoot("mail-attachment-keep-menu");
									const keepClosed = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											document.querySelector("[data-popover-root]")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
											for (let i = 0; i < 20 && document.querySelector("[role='dialog'][aria-label='Where to keep it']"); i++) await wait(100);
											if (document.querySelector("[role='dialog'][aria-label='Where to keep it']")) return "the place menu did not close";
											document.querySelector("[data-full-preview] button[aria-label='Back to the message']")?.click();
											for (let i = 0; i < 20 && document.querySelector("[data-full-preview]"); i++) await wait(100);
											return document.querySelector("[data-full-preview]") ? "the preview did not close" : "ok";
										})()`,
									);
									if (keepClosed !== "ok") throw new Error(`Smoke: attachment preview ${keepClosed}`);
									const offerSaved = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											document.querySelector("[data-attachment-chip] button[aria-label^='Save to ']").click();
											// The save reads the file in the worker to compare it with what is kept,
											// which a busy machine takes several seconds over.
											for (let i = 0; i < 80 && !document.querySelector("[data-attachment-chip] button[title$=' in documents']"); i++) await wait(150);
											if (!document.querySelector("[data-attachment-chip] button[title$=' in documents']")) {
												return "no In documents mark after saving, the chip reads " + (document.querySelector("[data-attachment-chip]")?.textContent.trim().slice(0, 80) ?? "nothing") + (document.querySelector("[role=dialog]") ? ", and a dialog is open" : "");
											}
											const toast = [...document.querySelectorAll("[data-toast]")].find((el) => el.textContent.includes("Saved"));
											if (!toast || !toast.textContent.includes("Saved")) return "no toast saying it was saved, only: " + [...document.querySelectorAll("[data-toast]")].map((el) => el.textContent.trim().slice(0, 80)).join(" / ");
											if (![...toast.querySelectorAll("button")].some((el) => el.textContent.trim() === "Show")) return "the toast has no Show";
											return "ok";
										})()`,
									);
									if (offerSaved !== "ok") throw new Error(`Smoke: attachment save ${offerSaved}`);
									const offerKept = (await smokeMailDocuments.forThread(offerThread.id)).attachments[0]?.document;
									if (offerKept?.projectId !== offerProject.id) throw new Error("Smoke: the attachment was not kept under the conversation's project");
									await shoot("mail-attachment-in-documents");
									const keptHeader = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const opened = await (${previewOf})();
											if (opened !== "ok") return opened;
											const frame = document.querySelector("[data-full-preview]");
											for (let i = 0; i < 20 && !frame.textContent.includes("Kept in"); i++) await wait(150);
											if (!frame.textContent.includes("Kept in")) return "the header does not say where it was kept";
											if (![...frame.querySelectorAll("button")].some((el) => el.textContent.trim() === "Open document")) return "no Open document in the header";
											return "ok";
										})()`,
									);
									if (keptHeader !== "ok") throw new Error(`Smoke: kept attachment preview ${keptHeader}`);
									await shoot("mail-attachment-kept");
									await window.webContents.executeJavaScript(
										`document.querySelector("[data-full-preview] button[aria-label='Back to the message']")?.click()`,
									);
									console.log("SMOKE_DEMO attachment saved to the conversation's project in one click");
									// A forward takes the original's files along, and one box leaves
									// them out and puts them back. Closed unchanged it leaves no draft.
									const draftsBefore = (await smokeOutbox.list({})).length;
									const forwarded = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											await wait(500);
											const button = document.querySelector("button[aria-label='Forward']") ?? [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Forward");
											if (!button) return "no Forward";
											button.click();
											for (let i = 0; i < 40 && !document.querySelector("button[aria-label='Remove offerte-v2.pdf']"); i++) await wait(150);
											const list = document.querySelector("ul[aria-label='Attachments']");
											if (!list || !list.textContent.includes("offerte-v2.pdf") || !list.textContent.includes("From the original")) return "the original's file is not on the forward: " + (document.querySelector("[role=alert]")?.textContent ?? "no reason given");
											const box = [...document.querySelectorAll("label")].find((el) => el.textContent.includes("Include the attachments of the original message"))?.querySelector("input");
											if (!box) return "no box for the attachments";
											if (!box.checked || box.disabled) return "the box does not say the files go along";
											const outro = document.querySelector("[role=textbox][aria-label='Message'] [data-juno-block=outro]");
											if (outro && outro.nextElementSibling?.textContent.trim()) return "the sign-off sits against the quote";
											return "ok";
										})()`,
									);
									if (forwarded !== "ok") throw new Error(`Smoke: forward ${forwarded}`);
									await shoot("mail-forward-files");
									const leftOut = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const box = () => [...document.querySelectorAll("label")].find((el) => el.textContent.includes("Include the attachments of the original message"))?.querySelector("input");
											const file = () => document.querySelector("button[aria-label='Remove offerte-v2.pdf']");
											box().click();
											for (let i = 0; i < 40 && (file() || box().disabled); i++) await wait(100);
											if (file()) return "the file stayed after the box was cleared";
											if (box().checked) return "the box is still checked";
											return "ok";
										})()`,
									);
									if (leftOut !== "ok") throw new Error(`Smoke: forward ${leftOut}`);
									await shoot("mail-forward-without-files");
									const putBack = await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const box = () => [...document.querySelectorAll("label")].find((el) => el.textContent.includes("Include the attachments of the original message"))?.querySelector("input");
											box().click();
											for (let i = 0; i < 40 && (!document.querySelector("button[aria-label='Remove offerte-v2.pdf']") || box().disabled); i++) await wait(100);
											if (document.querySelectorAll("ul[aria-label='Attachments'] li").length !== 1) return "putting it back did not give one file";
											await wait(1200);
											document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(900);
											return document.querySelector("[role=textbox][aria-label='Message']") ? "Escape did not close the forward" : "ok";
										})()`,
									);
									if (putBack !== "ok") throw new Error(`Smoke: forward ${putBack}`);
									if ((await smokeOutbox.list({})).length !== draftsBefore) throw new Error("Smoke: a forward closed unchanged left a draft behind");
									console.log("SMOKE_DEMO forward took the original's file along, left it out and put it back");
									await (await import("./main/smoke-keep-mail")).checkKeepMail({
										contents: window.webContents,
										filed: { projectId: offerProject.id, projectName: offerProject.name },
										looseSubject: "Nieuw dit najaar",
										shoot,
									});
								}
								for (const theme of ["light", "dark"] as const) {
									nativeTheme.themeSource = theme;
									await window.webContents.executeJavaScript(
										`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
									);
									await new Promise((r) => setTimeout(r, 400));
									const image = await capture(window.webContents);
									writeFileSync(
										joinPath(shotDir, `${screen.toLowerCase()}-${theme}.png`),
										image.toPNG(),
									);
								}
							}

							// The four new-record windows (decision 60): each one is opened the
							// way the application opens it, photographed in both themes, filled
							// in through its own page and saved, and what it saved is read back
							// through the main window, which also has to have been told.
							if (process.env.JUNO_SMOKE_DEMO) {
								const { getNewRecordWindow } = await import("./main/windows");
								const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
								const inMain = (code: string) => window.webContents.executeJavaScript(code);
								await inMain(
									`window.__recordsChanged = 0; window.addEventListener("juno:records-changed", () => { window.__recordsChanged += 1; })`,
								);
								const fillHelpers = `
									const wait = (ms) => new Promise((r) => setTimeout(r, ms));
									const control = (label) => {
										const el = [...document.querySelectorAll("label")].find((l) => l.textContent.replace(/ \\*$/, "").trim() === label);
										return el ? document.getElementById(el.htmlFor) : null;
									};
									const put = (label, value) => {
										const el = control(label);
										if (!el) throw new Error("no field " + label);
										const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
											: el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
										Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
										el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
									};
									const press = (text) => {
										const b = [...document.querySelectorAll("footer button")].find((x) => x.textContent.trim() === text);
										if (!b) throw new Error("no button " + text);
										b.click();
									};
								`;
								type Walk = { kind: string; prefill: string; fill: string; save: string; check: string };
								const clientId = (await inMain(`window.juno.clients.list().then((rows) => rows[0].id)`)) as string;
								const walks: Walk[] = [
									{
										kind: "event",
										prefill: `{ clientId: ${JSON.stringify(clientId)} }`,
										// The event and reminder window names its fields for a screen
										// reader rather than with label elements, so these two walks find
										// them by that name. The notes are a text editor, typed into.
										fill: `
											const named = (name) => document.querySelector("[aria-label=" + JSON.stringify(name) + "]");
											const set = (el, value) => {
												if (!el) throw new Error("no field");
												const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
												Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
												el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
											};
											set(named("Title"), "Smoke workshop");
											set(named("Location"), "Kerkstraat 1, 9000 Gent");
											set(named("Repeat"), "WEEKLY");
											control("Notes").focus();
											document.execCommand("insertText", false, "Bring the quote.");
										`,
										save: "Save event",
										check: `(async () => {
											const today = new Date();
											const day = (n) => new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);
											const items = await window.juno.calendar.list({ from: day(-2), to: day(10), includeReminders: false, includeDeadlines: false });
											const hit = items.find((item) => item.title === "Smoke workshop");
											if (!hit) return "the event was not saved";
											const event = await window.juno.calendar.get(hit.eventId);
											if (!event || !event.rrule || !event.rrule.includes("WEEKLY")) return "the repeat was not kept";
											if (event.clientId !== ${JSON.stringify(clientId)}) return "the client prefill was not kept";
											if (event.location !== "Kerkstraat 1, 9000 Gent") return "the location was not kept";
											if (event.timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone) return "the event is not in the computer's zone";
											return "ok";
										})()`,
									},
									{
										kind: "client",
										prefill: `{}`,
										fill: `put("Name", "Smoke client"); put("Email", "smoke@client.test"); put("Phone", "+32 470 98 76 54"); put("Address", "Kerkstraat 1, 9000 Gent"); put("VAT number", "BE0123456789"); put("Notes", "Prefers email.");`,
										save: "Save client",
										check: `(async () => {
											const rows = await window.juno.clients.list({ search: "Smoke client" });
											const hit = rows.find((row) => row.name === "Smoke client");
											if (!hit) return "the client was not saved";
											if (hit.email !== "smoke@client.test") return "the email was not kept as the primary one";
											const phones = await window.juno.clientPhones.listForClient(hit.id);
											if (phones.length !== 1) return "the phone was not kept";
											const addresses = await window.juno.clientAddresses.listForClient(hit.id);
											if (addresses.length !== 1) return "the address was not kept";
											return "ok";
										})()`,
									},
									{
										kind: "project",
										prefill: `{ clientId: ${JSON.stringify(clientId)} }`,
										fill: `put("Name", "Smoke table"); put("Due date", "2026-11-14"); put("Description", "A solid oak table.");`,
										save: "Save project",
										check: `(async () => {
											const rows = await window.juno.projects.list();
											const hit = rows.find((row) => row.name === "Smoke table");
											if (!hit) return "the project was not saved";
											if (hit.clientId !== ${JSON.stringify(clientId)}) return "the client prefill was not kept";
											if (hit.dueOn !== "2026-11-14") return "the due date was not kept";
											return "ok";
										})()`,
									},
									{
										kind: "reminder",
										prefill: `{ date: "2026-10-19" }`,
										fill: `
											const named = (name) => document.querySelector("[aria-label=" + JSON.stringify(name) + "]");
											const set = (el, value) => {
												if (!el) throw new Error("no field");
												const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
												Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
												el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
											};
											if (named("Location")) throw new Error("a reminder offers a location");
											set(named("Title"), "Smoke order planks");
											set(named("Due at"), "10:30");
											set(named("Repeat"), "months");
											control("Notes").focus();
											document.execCommand("insertText", false, "Kiln dried.");
										`,
										save: "Save reminder",
										check: `(async () => {
											const rows = await window.juno.reminders.list({});
											const hit = rows.find((row) => row.title === "Smoke order planks");
											if (!hit) return "the reminder was not saved";
											if (hit.dueOn !== "2026-10-19") return "the date was not kept as a plain date";
											if (hit.pattern !== "months") return "the repeat was not kept";
											if (hit.dueTime !== "10:30") return "the due time was not kept";
											return "ok";
										})()`,
									},
								];

								for (const walk of walks) {
									const before = (await inMain(`window.__recordsChanged`)) as number;
									await inMain(`window.juno.window.openNewRecord(${JSON.stringify(walk.kind)}, ${walk.prefill})`);
									const child = await openedRecordWindow(`new ${walk.kind}`);
									const contents = child.webContents;

									for (const theme of ["light", "dark"] as const) {
										nativeTheme.themeSource = theme;
										await contents.executeJavaScript(
											`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
										);
										await pause(350);
										const image = await capture(contents);
										writeFileSync(joinPath(shotDir, `new-${walk.kind}-${theme}.png`), image.toPNG());
									}

									// An empty form refuses to save and says why, in the window.
									await contents.executeJavaScript(`(() => { ${fillHelpers} press(${JSON.stringify(walk.save)}); })()`);
									await pause(500);
									if (!getNewRecordWindow()) throw new Error(`Smoke: an empty new ${walk.kind} window saved and closed`);

									await contents.executeJavaScript(`(async () => { ${fillHelpers} ${walk.fill} await wait(200); press(${JSON.stringify(walk.save)}); })()`);
									for (let waited = 0; waited < 6000 && getNewRecordWindow(); waited += 250) await pause(250);
									if (getNewRecordWindow()) throw new Error(`Smoke: the new ${walk.kind} window did not close after saving`);
									await pause(300);

									const checked = (await inMain(walk.check)) as string;
									if (checked !== "ok") throw new Error(`Smoke: new ${walk.kind} window ${checked}`);
									const after = (await inMain(`window.__recordsChanged`)) as number;
									if (after <= before) throw new Error(`Smoke: saving a new ${walk.kind} did not tell the screen behind it`);
									console.log(`SMOKE_DEMO new-${walk.kind}=ok`);
								}

								// The same window editing (decision 109): opened on what the walks
								// above made, photographed, changed and saved, and read back.
								const idOf = async (code: string) => (await inMain(code)) as string;
								const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
								const series = `window.juno.calendar.list({ from: ${JSON.stringify(day(-2))}, to: ${JSON.stringify(day(20))}, includeReminders: false, includeDeadlines: false }).then((items) => items.filter((item) => item.title.startsWith("Smoke workshop")))`;
								const eventId = await idOf(`${series}.then((items) => items[0].eventId)`);
								const second = await idOf(`${series}.then((items) => items[1].occurrenceStartLocal)`);
								const clientToEdit = await idOf(`window.juno.clients.list({ search: "Smoke client" }).then((rows) => rows[0].id)`);
								const projectToEdit = await idOf(`window.juno.projects.list().then((rows) => rows.find((row) => row.name === "Smoke table").id)`);
								const named = `
									const named = (name) => document.querySelector("[aria-label=" + JSON.stringify(name) + "]");
									const set = (el, value) => {
										if (!el) throw new Error("no field");
										Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
										el.dispatchEvent(new Event("input", { bubbles: true }));
									};
									const heading = () => document.querySelector("header h1").textContent;
								`;
								type Edit = { name: string; kind: string; prefill: Record<string, string>; fill: string; check: string };
								const edits: Edit[] = [
									{
										name: "event",
										kind: "event",
										prefill: { editId: eventId, scope: "all" },
										fill: `
											if (heading() !== "Edit all occurrences") return "the heading is " + heading();
											if (named("Kind")) return "editing offers the switch to a reminder";
											if (named("Title").value !== "Smoke workshop") return "the title was not filled in";
											if (named("Location").value !== "Kerkstraat 1, 9000 Gent") return "the location was not filled in";
											if (!named("Weekdays")) return "no weekday picker";
											set(named("Title"), "Smoke workshop, edited");
										`,
										check: `window.juno.calendar.get(${JSON.stringify(eventId)}).then((event) => event.title === "Smoke workshop, edited" && event.rrule.includes("WEEKLY") && event.location === "Kerkstraat 1, 9000 Gent" ? "ok" : "the series was not saved as edited")`,
									},
									{
										name: "occurrence",
										kind: "event",
										prefill: { editId: eventId, scope: "this", occurrence: second },
										fill: `
											if (heading() !== "Edit this occurrence") return "the heading is " + heading();
											if (!named("Repeat").disabled) return "one occurrence can change the repeat";
											set(named("Title"), "Smoke workshop, one day");
										`,
										check: `${series}.then((items) => items.filter((item) => item.title === "Smoke workshop, one day").length === 1 && items[0].title === "Smoke workshop, edited" ? "ok" : "one occurrence was not edited alone")`,
									},
									{
										name: "client",
										kind: "client",
										prefill: { editId: clientToEdit },
										fill: `
											if (heading() !== "Edit client") return "the heading is " + heading();
											if (control("Name").value !== "Smoke client") return "the name was not filled in";
											put("Website", "https://client.test");
										`,
										check: `window.juno.clients.get(${JSON.stringify(clientToEdit)}).then((client) => client.website === "https://client.test" && client.vatNumber === "BE0123456789" && client.notes === "Prefers email." ? "ok" : "the client was not saved as edited")`,
									},
									{
										name: "project",
										kind: "project",
										prefill: { editId: projectToEdit },
										fill: `
											if (heading() !== "Edit project") return "the heading is " + heading();
											if (control("Due date").value !== "2026-11-14") return "the due date was not filled in";
											put("Agreed value", "1250,50");
											put("Estimated hours", "14");
										`,
										check: `window.juno.projects.get(${JSON.stringify(projectToEdit)}).then((project) => project.agreedValueCents === 125050 && project.estimatedMinutes === 840 && project.dueOn === "2026-11-14" ? "ok" : "the project was not saved as edited")`,
									},
								];

								for (const edit of edits) {
									const before = (await inMain(`window.__recordsChanged`)) as number;
									await inMain(`window.juno.window.openNewRecord(${JSON.stringify(edit.kind)}, ${JSON.stringify(edit.prefill)})`);
									const child = await openedRecordWindow(`edit ${edit.name}`);
									const contents = child.webContents;
									const filled = (await contents.executeJavaScript(
										`(async () => { ${fillHelpers} ${named} ${edit.fill} return "ok"; })()`,
									)) as string;
									if (filled !== "ok") throw new Error(`Smoke: edit ${edit.name} window: ${filled}`);
									await pause(200);
									for (const theme of ["light", "dark"] as const) {
										nativeTheme.themeSource = theme;
										await contents.executeJavaScript(
											`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
										);
										await pause(350);
										writeFileSync(joinPath(shotDir, `edit-${edit.name}-${theme}.png`), (await capture(contents)).toPNG());
									}
									await contents.executeJavaScript(`(() => { ${fillHelpers} press("Save"); })()`);
									for (let waited = 0; waited < 6000 && getNewRecordWindow(); waited += 250) await pause(250);
									if (getNewRecordWindow()) throw new Error(`Smoke: the edit ${edit.name} window did not close after saving`);
									await pause(300);
									const checked = (await inMain(edit.check)) as string;
									if (checked !== "ok") throw new Error(`Smoke: edit ${edit.name} window: ${checked}`);
									if (((await inMain(`window.__recordsChanged`)) as number) <= before) {
										throw new Error(`Smoke: saving an edited ${edit.name} did not tell the screen behind it`);
									}
									console.log(`SMOKE_DEMO edit-${edit.name}=ok`);
								}
								nativeTheme.themeSource = "system";
							}

							// Settings is a window of its own, so it is photographed as one.
							// Opened through the same function the sidebar button calls, which
							// is also what proves the modal child actually opens.
							if (process.env.JUNO_SMOKE_DEMO) {
								const { closeSettingsWindow, getSettingsWindow, openSettingsWindow } =
									await import("./main/windows");

								// An account that was set up, synced and then removed, so Mail accounts
								// has a removed account with mail on disk to photograph and purge.
								const oldAccountId = (await window.webContents.executeJavaScript(`(async () => {
									const b = window.juno;
									const old = await b.mail.accounts.create({ email: "oud@juno.test", label: "Oud", imapHost: "imap.juno.test", password: "smoke" });
									const runs = await b.mail.sync.run(old.id);
									if (runs.some((r) => r.phase !== "done")) throw new Error("Smoke: the second account did not sync: " + JSON.stringify(runs));
									await b.mail.accounts.remove(old.id);
									return old.id;
								})()`)) as string;

								// Mailbox rules (decision 64). A message arrives after the account was
								// connected, two rules are written the way the owner would write them, and
								// a sync runs them against an in-memory writer. What they did is the
								// history the account page lists. The real writer comes back afterwards.
								{
									const smokeBox = await import("./main/smoke-mailbox");
									configureMailboxWriter(smokeBox.openSmokeWriter);
									smokeBox.arriveSmokeMessage();
									const done = (await window.webContents.executeJavaScript(`(async () => {
										const b = window.juno;
										const [account] = await b.mail.accounts.list();
										const folders = await b.mail.folders.list(account.id);
										const offers = folders.find((f) => f.path === "Offertes");
										if (!offers) throw new Error("Smoke: no Offertes folder to move to");
										await b.mail.rules.create({
											accountId: account.id, name: "Newsletters",
											conditions: [{ kind: "text", field: "sender", test: "ends_with", value: "@hyge.be" }],
											actions: [{ kind: "mark_read" }, { kind: "move", folderId: offers.id }],
										});
										await b.mail.rules.create({
											accountId: account.id, name: "Clients with files", match: "all",
											conditions: [{ kind: "sender_is_client", value: true }, { kind: "has_attachments", value: true }],
											actions: [{ kind: "flag" }, { kind: "link_client" }],
										});
										const runs = await b.mail.sync.run(account.id);
										if (runs.some((r) => r.phase !== "done")) throw new Error("Smoke: the sync that runs the rules did not finish: " + JSON.stringify(runs));
										const history = await b.mail.rules.runs({ accountId: account.id });
										return history.map((h) => h.ruleName + ":" + h.action + ":" + h.result + ":" + (h.detail ?? "")).sort();
									})()`)) as string[];
									configureMailboxWriter(openImapWriter);
									const wanted = ["Newsletters:mark_read:done:", "Newsletters:move:done:Offertes"];
									if (JSON.stringify(done) !== JSON.stringify(wanted)) {
										throw new Error("Smoke: the rules did " + JSON.stringify(done) + " and not " + JSON.stringify(wanted));
									}
									console.log("SMOKE_DEMO mailbox rules ran " + done.length + " actions");
								}

								openSettingsWindow();
								const settingsWindow = getSettingsWindow();
								if (!settingsWindow) throw new Error("Smoke: the settings window did not open");
								// Its own renderer, so its errors are not the main window's and have
								// to be listened for separately or a crash there is only a blank page.
								settingsWindow.webContents.on("console-message", (event) => {
									if (event.level === "warning" || event.level === "error") {
										console.error(`renderer: ${event.message}`);
									}
								});

								await new Promise<void>((resolve) => {
									if (!settingsWindow.webContents.isLoading()) {
										setTimeout(resolve, 900);
										return;
									}
									settingsWindow.webContents.once("did-finish-load", () => setTimeout(resolve, 900));
								});

								const inSettings = (code: string) => settingsWindow.webContents.executeJavaScript(code);
								const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
								/** Both themes, the way every other screen is photographed. */
								const photograph = async (name: string, wait = 350) => {
									for (const theme of ["light", "dark"] as const) {
										nativeTheme.themeSource = theme;
										await inSettings(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`);
										await pause(wait);
										const image = await capture(settingsWindow.webContents);
										writeFileSync(joinPath(shotDir, `settings-${name}-${theme}.png`), image.toPNG());
									}
								};
								/**
								 * A page is opened the way a person opens it: its group first, which unfolds
								 * the pages of that group, then the page.
								 */
								const openPage = async (id: string, group?: string) => {
									if (group) await inSettings(`document.querySelector("[data-group='${group}']").click()`);
									await pause(150);
									const found = await inSettings(`(() => { const b = document.querySelector("[data-page='${id}']"); if (!b) return false; b.click(); return true; })()`);
									if (!found) throw new Error(`Smoke: the settings window has no page "${id}"`);
									await pause(300);
								};

								const groups = (await inSettings(
									`[...document.querySelectorAll("nav[aria-label='Settings sections'] [data-group]")].map((b) => b.dataset.group)`,
								)) as string[];
								if (groups.length !== 6) {
									throw new Error(`Smoke: the settings window showed ${groups.length} groups`);
								}

								// Every page of every group, in both themes. A group is clicked and then the
								// pages it unfolded are read from the navigation, so the list is whatever the
								// window actually offers rather than a copy of it here.
								const pages: string[] = [];
								for (const group of groups) {
									await inSettings(`document.querySelector("[data-group='${group}']").click()`);
									await pause(200);
									const ids = (await inSettings(
										`(() => { const own = document.querySelector("[data-group='${group}']").dataset.page; return own ? [own] : [...document.querySelectorAll("nav[aria-label='Settings sections'] ul [data-page]")].map((b) => b.dataset.page); })()`,
									)) as string[];
									for (const id of ids) {
										await openPage(id);
										pages.push(id);
										await photograph(id);
										// Writing holds two subjects, and the languages are under the fold.
										if (id === "writing") {
											await inSettings(`document.querySelector("[data-setting='mail-spelling']")?.scrollIntoView({ block: "start" })`);
											await photograph("writing-spelling");
										}
									}
								}
								if (pages.length < 14) throw new Error(`Smoke: the settings window offered ${pages.length} pages`);


								// The two contact lists are where the primary and the mail-account mark are.
								{
									await openPage("contact", "business");
									const listed = (await inSettings(
										`(() => { const text = document.querySelector("main").textContent; return text.includes("Email addresses") && text.includes("Phone numbers") && text.includes("Mail account"); })()`,
									)) as boolean;
									if (!listed) throw new Error("Smoke: the contact page did not list the owner's addresses");
								}

								// The update settings are on their own page now, not under the fold.
								{
									await openPage("updates", "general");
									const shown = (await inSettings(
										`document.querySelector("main").textContent.includes("Install updates automatically")`,
									)) as boolean;
									if (!shown) throw new Error("Smoke: the updates page did not show the update settings");
								}

								// The release notes page lists the running version first.
								{
									await openPage("release-notes", "general");
									await pause(300);
									const listed = (await inSettings(
										`(() => { const first = document.querySelector("main article"); return first !== null && first.textContent.includes("Installed"); })()`,
									)) as boolean;
									if (!listed) throw new Error("Smoke: the release notes page did not list the installed version first");
								}

								// Statuses and labels shows one list at a time, and switching is a tab.
								{
									await openPage("statuses", "documents");
									const picked = (await inSettings(
										`(async () => {
											const tabs = [...document.querySelectorAll("[role=group][aria-label='Which list'] button")];
											if (tabs.length < 4) return "only " + tabs.length + " lists";
											const before = document.querySelector("main").textContent;
											tabs[1].click();
											await new Promise((r) => setTimeout(r, 250));
											if (document.querySelector("main").textContent === before) return "the list did not change";
											if (tabs[1].getAttribute("aria-pressed") !== "true") return "the tab did not select";
											return "ok";
										})()`,
									)) as string;
									if (picked !== "ok") throw new Error(`Smoke: statuses and labels ${picked}`);
									await photograph("statuses-project");
								}

								// The connect page is where a person gets the URL to give a client, so it
								// has to carry the address and a way to copy it, not only the server page.
								{
									await openPage("mcp-connect", "mcp");
									const shown = (await inSettings(
										`(() => {
											const text = document.body.textContent;
											if (!text.includes("http://127.0.0.1:")) return "no server address";
											if (![...document.querySelectorAll("button")].some((el) => el.textContent.trim() === "Copy URL")) return "no Copy URL button";
											return "ok";
										})()`,
									)) as string;
									if (shown !== "ok") throw new Error(`Smoke: the MCP connect page has ${shown}`);
									await photograph("mcp-connect-url", 300);
								}

								// The search lives above the groups and answers on a page of its own. It is
								// typed into the way a person types: focused, then characters, then keys.
								{
									const type = async (word: string) => {
										await inSettings(
											`(() => { const f = document.querySelector("input[aria-label='Search settings']"); f.focus(); f.select(); })()`,
										);
										settingsWindow.webContents.focus();
										await settingsWindow.webContents.insertText(word);
										await pause(350);
									};
									const read = (expr: string) => inSettings(expr);

									await type("lock");
									const first = (await read(
										`(() => ({ rows: document.querySelectorAll("[role=listbox] [role=option]").length, text: document.querySelector("main").textContent, selected: document.querySelector("[role=option][aria-selected=true]")?.textContent ?? "" }))()`,
									)) as { rows: number; text: string; selected: string };
									if (first.rows < 1 || !first.text.includes("match") || !first.selected.includes("Lock")) {
										throw new Error(`Smoke: searching for lock showed ${JSON.stringify(first)}`);
									}
									await photograph("search", 300);

									// Enter opens the chosen result: the page, with the lock section on it.
									settingsWindow.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
									settingsWindow.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
									await pause(500);
									const opened = (await read(
										`(() => ({ page: document.querySelector("[data-page][aria-current=page]")?.dataset.page ?? "", field: document.querySelector("input[aria-label='Search settings']").value, lock: document.querySelector("[data-setting='lock']") !== null }))()`,
									)) as { page: string; field: string; lock: boolean };
									if (opened.page !== "lock" || opened.field !== "" || !opened.lock) {
										throw new Error(`Smoke: Enter on a result opened ${JSON.stringify(opened)}`);
									}

									// A slip of the finger still lands, and nothing at all says so out loud.
									await type("lokc");
									const typo = (await read(
										`document.querySelector("[role=option][aria-selected=true]")?.textContent ?? ""`,
									)) as string;
									if (!typo.includes("Lock")) throw new Error(`Smoke: a typo did not find the lock: ${typo}`);

									await type("qqqqqq");
									const none = (await read(`document.querySelector("main").textContent`)) as string;
									if (!none.includes("Nothing matches")) throw new Error("Smoke: a search with no answer said nothing");
									await photograph("search-empty", 300);

									// Escape clears the search first, and only then would close the window.
									settingsWindow.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
									settingsWindow.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
									await pause(300);
									const cleared = (await read(
										`document.querySelector("input[aria-label='Search settings']").value === ""`,
									)) as boolean;
									if (!cleared) throw new Error("Smoke: Escape did not clear the search");
									if (settingsWindow.isDestroyed()) throw new Error("Smoke: Escape in the search closed the window");
								}

								// The account page (decision 64): its details, the rules the step above
								// wrote and what they did, its folders, and a rule written through the form
								// the way a person writes one. The page has to fit the fixed window.
								{
									const fits = `(() => {
										const main = document.querySelector("main");
										const edge = main.getBoundingClientRect().right;
										const wide = [];
										for (const el of main.querySelectorAll("*")) {
											const box = el.getBoundingClientRect();
											if (box.width > 0 && box.right > edge + 1) wide.push(el.tagName + "." + String(el.className).slice(0, 40));
										}
										return { overflowX: main.scrollWidth - main.clientWidth, wide: wide.slice(0, 5) };
									})()`;
									const mustFit = async (where: string) => {
										const fit = (await inSettings(fits)) as { overflowX: number; wide: string[] };
										if (fit.overflowX > 1 || fit.wide.length > 0) {
											throw new Error("Smoke: " + where + " does not fit the settings window: " + JSON.stringify(fit));
										}
									};

									await openPage("accounts", "mail");
									await pause(400);
									const hasFoldersButton = (await inSettings(
										`[...document.querySelectorAll("main button")].some((b) => b.textContent.trim() === "Folders")`,
									)) as boolean;
									if (hasFoldersButton) throw new Error("Smoke: the account list still has a Folders button");
									const opened = (await inSettings(
										`(() => { const b = document.querySelector("main [data-account]"); if (!b) return false; b.click(); return true; })()`,
									)) as boolean;
									if (!opened) throw new Error("Smoke: no account to open on the mail page");
									await pause(600);
									const page = (await inSettings(`document.querySelector("main").textContent`)) as string;
									for (const wanted of ["Details", "Rules", "History", "Folders", "Newsletters", "Marked read", "Moved to Offertes", "INBOX"]) {
										if (!page.includes(wanted)) throw new Error("Smoke: the account page has no " + JSON.stringify(wanted));
									}
									await mustFit("the account page");
									await photograph("mail-account");

									const clicked = (name: string) =>
										inSettings(
											`(() => { const b = [...document.querySelectorAll("main button")].find((el) => el.getAttribute("aria-label") === ` + JSON.stringify(name) + ` || el.textContent.trim() === ` + JSON.stringify(name) + `); if (!b) return false; b.click(); return true; })()`,
										) as Promise<boolean>;
									if (!(await clicked("New rule"))) throw new Error("Smoke: the account page has no New rule button");
									await pause(500);
									const filled = (await inSettings(`(async () => {
										const wait = (ms) => new Promise((r) => setTimeout(r, ms));
										const set = (el, value) => {
											const select = el instanceof HTMLSelectElement;
											Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value").set.call(el, value);
											el.dispatchEvent(new Event(select ? "change" : "input", { bubbles: true }));
										};
										const form = document.querySelector("main form");
										set(form.querySelector("input"), "Offers from Hyge");
										set(form.querySelector("[aria-label='Condition 1: what to look at']"), "subject");
										await wait(80);
										set(form.querySelector("[aria-label='Condition 1: the text']"), "offerte");
										[...document.querySelectorAll("main button")].find((b) => b.textContent.trim() === "Add condition").click();
										await wait(80);
										set(form.querySelector("[aria-label='Condition 2: what to look at']"), "attachments");
										await wait(80);
										[...form.querySelectorAll("label")].find((l) => l.textContent.includes("Mark it read")).querySelector("input").click();
										[...document.querySelectorAll("main button")].find((b) => b.textContent.trim() === "Move to a folder").click();
										await wait(120);
										const folder = form.querySelector("[aria-label='Folder to move to']");
										const option = [...folder.options].find((o) => o.textContent.includes("Offertes"));
										if (!option) return "no Offertes option";
										set(folder, option.value);
										await wait(150);
										return [...form.querySelectorAll("[data-selectable]")].map((el) => el.textContent).join(" | ");
									})()`)) as string;
									if (!filled.includes('Rule "Offers from Hyge" for hallo@juno.test') || !filled.includes("move it to Offertes") || !filled.includes("it has attachments")) {
										throw new Error("Smoke: the rule form read the rule back as " + JSON.stringify(filled));
									}
									await mustFit("the rule form");
									await photograph("mail-rule-form");
									if (!(await clicked("Save rule"))) throw new Error("Smoke: the rule form has no Save rule button");
									await pause(700);
									const saved = (await inSettings(`document.body.textContent`)) as string;
									if (!saved.includes("Offers from Hyge saved.") || !saved.includes("Offers from Hyge")) {
										throw new Error("Smoke: saving the rule did not return to the account page with it listed");
									}
									const stored = (await window.webContents.executeJavaScript(
										`(async () => { const [account] = await window.juno.mail.accounts.list(); return (await window.juno.mail.rules.list(account.id)).map((r) => r.name + ":" + r.enabled + ":" + r.sortOrder); })()`,
									)) as string[];
									if (JSON.stringify(stored) !== JSON.stringify(["Newsletters:true:0", "Clients with files:true:1", "Offers from Hyge:true:2"])) {
										throw new Error("Smoke: the rules are " + JSON.stringify(stored));
									}

									// A rule's switch applies at once.
									const flipped = (await inSettings(
										`(() => { const b = [...document.querySelectorAll("main [role=switch]")].find((el) => el.textContent.includes("Offers from Hyge")); if (!b) return false; b.click(); return true; })()`,
									)) as boolean;
									if (!flipped) throw new Error("Smoke: the new rule has no switch");
									await pause(500);
									const off = (await window.webContents.executeJavaScript(
										`(async () => { const [account] = await window.juno.mail.accounts.list(); return (await window.juno.mail.rules.list(account.id)).find((r) => r.name === "Offers from Hyge").enabled; })()`,
									)) as boolean;
									if (off) throw new Error("Smoke: switching the rule off did not reach the database");
									await mustFit("the account page with three rules");
									await photograph("mail-account-rules");

									if (!(await clicked("Accounts"))) throw new Error("Smoke: the account page has no way back");
									await pause(500);
									const back = (await inSettings(`document.querySelector("main [data-account]") !== null`)) as boolean;
									if (!back) throw new Error("Smoke: going back did not show the list of accounts");
									console.log("SMOKE_DEMO mail account page and rule form");
								}

								// The removed account's mail is deleted the way a person does it: the
								// button, the dialog, the confirm. The tab loop above photographed the
								// section with the account still in it.
								{
									const { existsSync: exists } = await import("node:fs");
									await openPage("accounts", "mail");
									await new Promise((r) => setTimeout(r, 400));
									const listed = (await settingsWindow.webContents.executeJavaScript(
										`(() => { const text = document.querySelector("main").textContent; return text.includes("Removed accounts") && text.includes("oud@juno.test") && text.includes("Delete stored mail"); })()`,
									)) as boolean;
									if (!listed) throw new Error("Smoke: the mail section did not list the removed account");
									if (!exists(join(mailDir(), oldAccountId))) throw new Error("Smoke: the removed account has no mail on disk to purge");
									const opened = (await settingsWindow.webContents.executeJavaScript(
										`(() => { const button = [...document.querySelectorAll("main button")].find((b) => b.textContent.trim() === "Delete stored mail"); if (!button) return false; button.click(); return true; })()`,
									)) as boolean;
									if (!opened) throw new Error("Smoke: there was no button to delete the stored mail");
									await new Promise((r) => setTimeout(r, 400));
									for (const theme of ["light", "dark"] as const) {
										nativeTheme.themeSource = theme;
										await settingsWindow.webContents.executeJavaScript(
											`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
										);
										await new Promise((r) => setTimeout(r, 350));
										const image = await capture(settingsWindow.webContents);
										writeFileSync(joinPath(shotDir, `settings-purge-dialog-${theme}.png`), image.toPNG());
									}
									const confirmed = (await settingsWindow.webContents.executeJavaScript(
										`(() => { const button = [...document.querySelectorAll("[role='dialog'] button")].find((b) => b.textContent.trim() === "Delete"); if (!button) return false; button.click(); return true; })()`,
									)) as boolean;
									if (!confirmed) throw new Error("Smoke: the purge dialog had no Delete button");
									await new Promise((r) => setTimeout(r, 800));
									const after = (await settingsWindow.webContents.executeJavaScript(
										`({ section: document.querySelector("main").textContent.includes("Removed accounts"), notice: document.body.textContent.includes("Stored mail deleted.") })`,
									)) as { section: boolean; notice: boolean };
									if (after.section || !after.notice) {
										throw new Error(`Smoke: after the purge the section showed=${after.section} and the notice showed=${after.notice}`);
									}
									const remaining = (await window.webContents.executeJavaScript(
										`window.juno.mail.accounts.removed().then((rows) => rows.length)`,
									)) as number;
									if (remaining !== 0 || exists(join(mailDir(), oldAccountId))) {
										throw new Error("Smoke: the purge left the removed account's mail behind");
									}
									console.log("SMOKE_DEMO removed account purged");
								}
								console.log(`SMOKE_DEMO settings pages=${pages.length}`);
								closeSettingsWindow();

								// There is no sidebar. The five modes are in the title bar and open
								// under the pointer, and the status bar holds Settings, the accounts,
								// the running timer, the agent and the update.
								await new Promise((r) => setTimeout(r, 400));
								// The switcher is opened by focus below, and an element only takes
								// focus in a window the system has focused. The pointer cannot be
								// relied on: the real cursor may rest over the window, and Chromium
								// sends its own pointer-out when the layout under it changes.
								window.focus();
								window.webContents.focus();
								// What the rails and Mail do under a swipe. The events are made
								// here, so this proves the listeners and what they change, not
								// how a touchpad feels.
								const gestures = (await window.webContents.executeJavaScript(
									`(async () => {
										const wait = (ms) => new Promise((r) => setTimeout(r, ms));
										const modes = document.querySelector("[data-modes]");
										if (!modes) return "no mode switcher in the title bar";
										const lit = (id) => modes.querySelector("button[data-nav=" + id + "][aria-current=page]") !== null;
										modes.querySelector("button[data-nav=mail]").click();
										await wait(900);
										// A wheel over the modes steps to the one beside the mode on show, and back.
										const turn = (deltaY) => modes.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }));
										turn(100);
										await wait(900);
										if (!lit("calendar")) return "a wheel over the modes did not step to Calendar";
										// A step in the calendar slides the old page out and the next one in.
										// The copy of the old page is there for the length of the move, which
										// a duration read wrongly from the built stylesheet cut to nothing.
										if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
											const copy = () => document.querySelector("main[data-shown] [inert][aria-hidden=true]");
											for (const label of ["Next", "Previous"]) {
												const button = document.querySelector("button[aria-label='" + label + "']");
												if (!button) return "the calendar has no " + label + " button";
												button.click();
												// The copy is there a moment before its move starts on a busy machine.
												for (let tries = 0; tries < 80 && !copy()?.getAnimations().length; tries += 1) await wait(25);
												const moving = copy();
												if (!moving) return "the calendar did not slide on " + label;
												const length = Number(moving.getAnimations()[0]?.effect?.getTiming().duration);
												if (!(length >= 200)) return "the calendar's slide on " + label + " lasts " + length + "ms";
												for (let tries = 0; tries < 40 && copy(); tries += 1) await wait(50);
												if (copy()) return "the calendar's old page stayed after the slide on " + label;
											}
										}
										turn(-100);
										await wait(900);
										if (!lit("mail")) return "a wheel back over the modes did not return to Mail";
										// A press dragged along the modes opens the mode it is let go on.
										const at = (type, id) => {
											const box = modes.querySelector("button[data-nav=" + id + "]").getBoundingClientRect();
											return new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, button: 0, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 });
										};
										modes.dispatchEvent(at("pointerdown", "mail"));
										window.dispatchEvent(at("pointermove", "clients"));
										await wait(200);
										window.dispatchEvent(at("pointerup", "clients"));
										await wait(900);
										if (!lit("clients")) return "dragging the pill to Clients did not open Clients";
										// A filter is a rail too: a swipe over it moves to the option beside the one picked.
										const filter = document.querySelector("main[data-shown] [role=group][data-held]");
										if (filter) {
											const before = filter.querySelector("[aria-pressed=true]")?.textContent;
											// Fingers moving right send a negative deltaX.
											filter.dispatchEvent(new WheelEvent("wheel", { deltaX: -60, bubbles: true, cancelable: true }));
											await wait(500);
											const after = filter.querySelector("[aria-pressed=true]")?.textContent;
											if (after === before) return "a swipe over the filter did not move it from " + before;
											filter.dispatchEvent(new WheelEvent("wheel", { deltaX: 60, bubbles: true, cancelable: true }));
											await wait(500);
											if (filter.querySelector("[aria-pressed=true]")?.textContent !== before) return "a swipe back over the filter did not return to " + before;
										}
										modes.querySelector("button[data-nav=mail]").click();
										await wait(900);
										// The button for Mail's folders is before the modes, and a swipe to the left closes them.
										const toggle = document.querySelector("header [data-folders-toggle]");
										if (!toggle) return "no folders button in the title bar";
										if (!(toggle.compareDocumentPosition(modes) & Node.DOCUMENT_POSITION_FOLLOWING)) return "the folders button is not before the modes";
										const folders = document.querySelector("[data-mail-folders]");
										if (!folders) return "no folders column in Mail";
										const wasOpen = folders.dataset.open === "true";
										if (!wasOpen) {
											toggle.click();
											await wait(500);
											if (folders.dataset.open !== "true") return "the folders button did not show the folders";
										}
										if (Math.round(folders.getBoundingClientRect().width) !== 256) return "the open folders are " + Math.round(folders.getBoundingClientRect().width) + "px wide";
										folders.firstElementChild.dispatchEvent(new WheelEvent("wheel", { deltaX: 60, bubbles: true, cancelable: true }));
										await wait(600);
										if (folders.dataset.open === "true") return "a swipe to the left did not close the folders";
										if (Math.round(folders.getBoundingClientRect().width) !== 0) return "the closed folders are " + Math.round(folders.getBoundingClientRect().width) + "px wide";
										if (wasOpen) {
											toggle.click();
											await wait(500);
											if (folders.dataset.open !== "true") return "the folders button did not bring the folders back";
										}
										localStorage.removeItem("juno.mail.folders");
										// A conversation swiped a little to the left rests open on its three actions.
										const row = document.querySelector("[data-swipe-row]");
										if (!row) return "ok";
										for (let i = 0; i < 3; i += 1) {
											// Fingers moving left send a positive deltaX.
											row.firstElementChild.dispatchEvent(new WheelEvent("wheel", { deltaX: 20, bubbles: true, cancelable: true }));
											await wait(16);
										}
										if (row.dataset.swiping !== "true") return "a swipe over a conversation did not move it";
										await wait(600);
										const strip = row.querySelector("[data-swipe-reveal]");
										const rest = row.querySelector("[data-swipe-content]").style.transform;
										if (rest !== "translateX(-" + strip.offsetWidth + "px)") return "a conversation swiped part of the way rests at " + rest;
										const actions = [...strip.querySelectorAll("[data-swipe-action]")];
										if (actions.length !== 3) return "a swiped conversation offers " + actions.length + " actions";
										// A window that is minimised or covered draws no frames, so nothing
										// in it finishes moving. Said here, because it reads as a fault in the row.
										const shownAt = actions.map((action) => getComputedStyle(action).opacity);
										if (shownAt.some((opacity) => opacity !== "1")) return "an action of a conversation resting open is not fully shown (opacity " + shownAt.join(", ") + ", set to " + actions.map((action) => action.style.opacity).join(", ") + ", window " + document.visibilityState + ")";
										return "swiped";
									})()`,
								)) as string;
								if (gestures !== "ok" && gestures !== "swiped") throw new Error(`Smoke: gestures ${gestures}`);
								if (gestures === "swiped") {
									writeFileSync(joinPath(shotDir, `mail-swipe.png`), (await capture(window.webContents)).toPNG());
									// Pushed the whole way, the trash stands in for the three. A swipe
									// ends when its events stop, so it is kept alive for the picture
									// and then taken back, which leaves the conversation where it is.
									const armed = (await window.webContents.executeJavaScript(
										`(async () => {
											const row = document.querySelector("[data-swipe-row]");
											const push = (deltaX) => row.firstElementChild.dispatchEvent(new WheelEvent("wheel", { deltaX, bubbles: true, cancelable: true }));
											push(row.offsetWidth);
											window.__smokeSwipe = setInterval(() => push(1), 40);
											await new Promise((r) => setTimeout(r, 300));
											if (row.dataset.swipeArmed !== "true") return "a conversation pushed the whole way is not ready to go";
											if (getComputedStyle(row.querySelector("[data-swipe-full]")).opacity !== "1") return "the long trash does not show on a conversation pushed the whole way";
											return "ok";
										})()`,
									)) as string;
									if (armed !== "ok") throw new Error(`Smoke: gestures ${armed}`);
									writeFileSync(joinPath(shotDir, `mail-swipe-full.png`), (await capture(window.webContents)).toPNG());
									const closed = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const row = document.querySelector("[data-swipe-row]");
											const strip = row.querySelector("[data-swipe-reveal]");
											clearInterval(window.__smokeSwipe);
											delete window.__smokeSwipe;
											row.firstElementChild.dispatchEvent(new WheelEvent("wheel", { deltaX: strip.offsetWidth - row.offsetWidth, bubbles: true, cancelable: true }));
											await wait(600);
											if (!row.isConnected) return "taking a swipe back still moved the conversation to the trash";
											if (row.dataset.swipeArmed === "true") return "a conversation swiped back is still ready to go";
											if (row.querySelector("[data-swipe-content]").style.transform !== "translateX(-" + strip.offsetWidth + "px)") return "a conversation swiped back did not rest open";
											window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
											await wait(500);
											return row.dataset.swiping === "true" ? "Escape did not close the swiped conversation" : "ok";
										})()`,
									)) as string;
									if (closed !== "ok") throw new Error(`Smoke: gestures ${closed}`);
								}
								console.log(`SMOKE_DEMO gestures=${gestures}`);
								const rail = (await window.webContents.executeJavaScript(
									`(async () => {
										const wait = (ms) => new Promise((r) => setTimeout(r, ms));
										if (document.querySelector("nav[data-sidebar]")) return "the sidebar is back";
										const modes = document.querySelector("[data-modes]");
										if (!modes) return "no mode switcher in the title bar";
										if (!document.querySelector("header [data-modes]")) return "the modes are not in the title bar";
										const ids = [...modes.querySelectorAll("nav[aria-label=Modes] button[data-nav]")].map((el) => el.getAttribute("data-nav"));
										if (ids.join(",") !== "mail,calendar,clients,projects,files") return "the modes are " + ids.join(",");
										const bar = document.querySelector("footer[aria-label=Status]");
										if (!bar) return "no status bar";
										if (Math.round(bar.getBoundingClientRect().height) !== 30) return "the status bar is " + Math.round(bar.getBoundingClientRect().height) + "px tall";
										for (const id of ["settings", "agent"]) {
											if (!bar.querySelector("button[data-nav=" + id + "]")) return "no " + id + " in the status bar";
										}
										if (document.querySelector("header button[data-nav=agent]")) return "the agent is still in the title bar";
										if (document.querySelector("button[data-nav=overview], button[data-nav=notes]")) return "the overview or notes entry is back";
										// Back on Mail, the place Juno opens on.
										modes.querySelector("button[data-nav=mail]").click();
										await wait(900);
										document.activeElement?.blur?.();
										await wait(500);
										modes.querySelector("button[data-nav=mail]").focus();
										await wait(700);
										if (!modes.contains(document.activeElement)) return "the mode button did not take focus (window focused: " + document.hasFocus() + ")";
										// All five are on show with no pointer over them (decision 107), and
										// the row lies inside the box that is not a drag region, or the
										// pointer never reaches the modes past the first.
										const row = modes.querySelector("nav[aria-label=Modes]").getBoundingClientRect();
										const box = modes.getBoundingClientRect();
										if (Math.round(box.width) < Math.round(row.width)) return "the open modes are " + Math.round(row.width) + "px wide in a box of " + Math.round(box.width);
										const hidden = [...modes.querySelectorAll("button[data-nav]")].filter((el) => { const b = el.getBoundingClientRect(); return b.width === 0 || b.left < box.left - 1 || b.right > box.right + 1; });
										if (hidden.length > 0) return hidden.length + " of the modes are not on show";
										return "ok";
									})()`,
								)) as string;
								if (rail !== "ok") throw new Error(`Smoke: shell ${rail}`);
								const tooltipImage = await capture(window.webContents);
								writeFileSync(joinPath(shotDir, `modes-open.png`), tooltipImage.toPNG());
								await window.webContents.executeJavaScript(
									`(() => { const m = document.querySelector("[data-modes]"); m.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" })); document.activeElement?.blur?.(); })()`,
								);
								await new Promise((r) => setTimeout(r, 400));
								// Every status item in both themes, since the bar is on every screen.
								for (const theme of ["light", "dark"] as const) {
									nativeTheme.themeSource = theme;
									await window.webContents.executeJavaScript(
										`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
									);
									await new Promise((r) => setTimeout(r, 300));
									writeFileSync(joinPath(shotDir, `status-bar-${theme}.png`), (await capture(window.webContents)).toPNG());
								}
								nativeTheme.themeSource = "light";
								await window.webContents.executeJavaScript(`document.documentElement.setAttribute("data-theme", "light")`);
								console.log("SMOKE_DEMO shell modes and status bar=ok");

								// JUNO_SMOKE_MANY=1: 500 clients through the same service the form
								// uses, then how long the list takes to show them and how a scroll
								// holds up. They are removed again so the screens that follow are
								// photographed against the seeded four.
								if (process.env.JUNO_SMOKE_MANY) {
									const many = (await window.webContents.executeJavaScript(
										`(async () => {
											const wait = (ms) => new Promise((r) => setTimeout(r, ms));
											const ids = [];
											for (let i = 0; i < 500; i++) {
												const made = await window.juno.clients.create({ name: "Bulk client " + String(i).padStart(3, "0") });
												ids.push(made.id);
											}
											document.querySelector("nav button[data-nav=mail]").click();
											await wait(600);
											const fetched = performance.now();
											const fetchedRows = (await window.juno.clients.list({ limit: 1000 })).length;
											const fetchMs = Math.round(performance.now() - fetched);
											const start = performance.now();
											document.querySelector("nav button[data-nav=clients]").click();
											let rows = 0;
											let firstMs = -1;
											while (performance.now() - start < 10000) {
												rows = document.querySelectorAll("main[data-shown] tbody tr").length;
												if (rows > 0 && firstMs < 0) firstMs = Math.round(performance.now() - start);
												if (rows >= 500) break;
												await new Promise((r) => requestAnimationFrame(r));
											}
											await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
											const toRows = Math.round(performance.now() - start);
											const scroller = [...document.querySelectorAll("main[data-shown] *")].find((el) => el.scrollHeight > el.clientHeight + 200 && getComputedStyle(el).overflowY !== "visible");
											const frames = [];
											if (scroller) {
												let last = performance.now();
												for (let step = 0; step < 60; step++) {
													scroller.scrollTop += 400;
													await new Promise((r) => requestAnimationFrame(r));
													const now = performance.now();
													frames.push(now - last);
													last = now;
												}
											}
											const worst = frames.length ? Math.round(Math.max(...frames)) : -1;
											const mean = frames.length ? Math.round(frames.reduce((a, b) => a + b, 0) / frames.length) : -1;
											const rowHeight = document.querySelector("main[data-shown] tbody tr td")?.getBoundingClientRect().height ?? 0;
											for (const id of ids) await window.juno.clients.remove(id);
											document.querySelector("nav button[data-nav=mail]").click();
											await wait(600);
											return { rows, firstMs, toRows, worst, mean, rowHeight, fetchMs, fetchedRows };
										})()`,
									)) as { rows: number; firstMs: number; toRows: number; worst: number; mean: number; rowHeight: number; fetchMs: number; fetchedRows: number };
									console.log(`SMOKE_DEMO many rows=${many.rows} ms_to_first_row=${many.firstMs} ms_to_rows=${many.toRows} frame_mean=${many.mean} frame_worst=${many.worst} row_px=${many.rowHeight} list_call_ms=${many.fetchMs} list_call_rows=${many.fetchedRows}`);
								}

								// The keyboard. The title bar carries no name and a search, the palette
								// opens on the shortcut and finds a client by name, a digit goes to a
								// screen, "new" opens that screen's form, and the slash shows the
								// sheet. Every press is dispatched on the window, which is where they are
								// heard, with the modifier this machine uses.
								const helpers = `
									const mac = navigator.userAgent.includes("Macintosh");
									const wait = (ms) => new Promise((r) => setTimeout(r, ms));
									const press = (init, target) => (target ?? window).dispatchEvent(new KeyboardEvent("keydown", {
										bubbles: true, cancelable: true, key: init.key, code: init.code ?? "",
										ctrlKey: !mac && Boolean(init.mod), metaKey: mac && Boolean(init.mod), shiftKey: Boolean(init.shift),
									}));
								`;
								const opened = (await window.webContents.executeJavaScript(
									`(async () => {
										${helpers}
										const header = document.querySelector("header");
										if (!header) return "no title bar";
										if (header.textContent.includes("Juno")) return "the title bar still carries the name";
										if (!header.querySelector("button[aria-label='Search']")) return "no search in the title bar";
										if (!header.querySelector("button[aria-label='Reminders']")) return "no Reminders in the title bar";
										if (!header.querySelector("button[data-new]")) return "no New in the title bar";
										if (header.querySelector("input")) return "a search field is in the title bar";
										if (header.querySelector("button[aria-label='Lock Juno']")) return "the lock is back in the title bar";
										press({ mod: true, key: "k", code: "KeyK" });
										await wait(500);
										if (!document.querySelector("[data-palette]")) return "the shortcut did not open the palette";
										return "ok";
									})()`,
								)) as string;
								if (opened !== "ok") throw new Error(`Smoke: palette ${opened}`);
								// The empty state, as frame 32:3943 draws it, in both themes.
								for (const theme of ["light", "dark"] as const) {
									nativeTheme.themeSource = theme;
									await window.webContents.executeJavaScript(
										`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
									);
									await new Promise((r) => setTimeout(r, 300));
									writeFileSync(joinPath(shotDir, `palette-empty-${theme}.png`), (await capture(window.webContents)).toPNG());
								}
								const typed = (await window.webContents.executeJavaScript(
									`(async () => {
										${helpers}
										const input = document.querySelector("[data-palette] input");
										const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
										set.call(input, "bodhi");
										input.dispatchEvent(new Event("input", { bubbles: true }));
										await wait(900);
										const text = document.querySelector("[data-palette]").textContent;
										if (!text.includes("bodhi")) return "the palette did not find the client by name";
										return "ok";
									})()`,
								)) as string;
								if (typed !== "ok") throw new Error(`Smoke: palette ${typed}`);
								for (const theme of ["light", "dark"] as const) {
									nativeTheme.themeSource = theme;
									await window.webContents.executeJavaScript(
										`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
									);
									await new Promise((r) => setTimeout(r, 300));
									writeFileSync(joinPath(shotDir, `palette-${theme}.png`), (await capture(window.webContents)).toPNG());
								}
								nativeTheme.themeSource = "light";
								await window.webContents.executeJavaScript(`document.documentElement.setAttribute("data-theme", "light")`);

								const keyed = (await window.webContents.executeJavaScript(
									`(async () => {
										${helpers}
										const input = document.querySelector("[data-palette] input");
										input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
										await wait(400);
										if (document.querySelector("[data-palette]")) return "escape did not close the palette";

										press({ mod: true, key: "e", code: "KeyE" });
										await wait(500);
										if (!document.querySelector("[role=menu][aria-label=Recent]")) return "the shortcut did not open Recent";
										document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
										await wait(400);
										if (document.querySelector("[role=menu][aria-label=Recent]")) return "escape did not close Recent";

										press({ mod: true, key: "3", code: "Digit3" });
										await wait(700);
										const lit = document.querySelector("button[data-nav=clients]");
										if (lit?.getAttribute("aria-current") !== "page") return "the digit did not go to Clients";
										// Clients comes back as it was left, on the client opened earlier
										// in the walk. Choosing the mode on show goes back to its list.
										lit.click();
										await wait(900);
										if (!document.querySelector("main[data-shown] button[aria-label='Search clients']")) return "choosing Clients again did not go back to its list";

										press({ mod: true, key: "n", code: "KeyN" });
										await wait(900);

										press({ mod: true, key: "/", code: "Slash" });
										await wait(500);
										const sheet = document.querySelector("[role=dialog]");
										if (!sheet || !sheet.textContent.includes("Keyboard shortcuts")) return "the shortcut did not show the sheet";
										sheet.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
										document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
										await wait(400);
										if (document.querySelector("[role=dialog]")) return "escape did not close the sheet";
										return "ok";
									})()`,
								)) as string;
								if (keyed !== "ok") throw new Error(`Smoke: shortcuts ${keyed}`);
								await expectNewRecordWindow("client", "Ctrl N on Clients");

								// A list's search is over the list and Ctrl F reaches it; Ctrl
								// Shift F is the palette. The bell and the agent open dropdowns,
								// drawn in both themes because they are surfaces of their own.
								const titleBar = (await window.webContents.executeJavaScript(
									`(async () => {
										${helpers}
										// The list has a bar of its own, with the search folded to a glyph
										// until Ctrl F or a click unfolds it into a field.
										if (!document.querySelector("main[data-shown] button[aria-label='Search clients']")) return "no search glyph over the clients list";
										press({ mod: true, key: "f", code: "KeyF" });
										await wait(400);
										const search = document.querySelector("main[data-shown] input[aria-label='Search clients']");
										if (!search) return "Ctrl F did not unfold the search over the list";
										if (document.activeElement !== search) return "Ctrl F did not put the cursor in the search";
										search.blur();
										await wait(300);
										press({ mod: true, shift: true, key: "F", code: "KeyF" });
										await wait(500);
										if (!document.querySelector("[data-palette] input")) return "Ctrl Shift F did not open the palette";
										document.querySelector("[data-palette] input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
										await wait(400);
										return "ok";
									})()`,
								)) as string;
								if (titleBar !== "ok") throw new Error(`Smoke: title bar ${titleBar}`);
								for (const [label, file] of [["Reminders", "reminders-menu"], ["Agent", "agent-menu"]] as const) {
									const menuOpen = (await window.webContents.executeJavaScript(
										`(async () => {
											const button = document.querySelector(${JSON.stringify(label === "Agent" ? `footer button[aria-label^="${label}"]` : `header button[aria-label^="${label}"]`)});
											if (!button) return "no ${label} button";
											button.click();
											await new Promise((r) => setTimeout(r, 700));
											return document.querySelector(${JSON.stringify(`[role=dialog][aria-label="${label}"]`)}) ? "ok" : "the ${label} menu did not open";
										})()`,
									)) as string;
									if (menuOpen !== "ok") throw new Error(`Smoke: title bar ${menuOpen}`);
									for (const theme of ["light", "dark"] as const) {
										nativeTheme.themeSource = theme;
										await window.webContents.executeJavaScript(
											`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
										);
										await new Promise((r) => setTimeout(r, 300));
										writeFileSync(joinPath(shotDir, `${file}-${theme}.png`), (await capture(window.webContents)).toPNG());
									}
									await window.webContents.executeJavaScript(
										`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
									);
									await new Promise((r) => setTimeout(r, 400));
								}
								nativeTheme.themeSource = "light";
								await window.webContents.executeJavaScript(`document.documentElement.setAttribute("data-theme", "light")`);
								console.log("SMOKE_DEMO title bar search, palette keys, bell and agent menus");
								console.log("SMOKE_DEMO shortcuts=ok");
							}
							// The lock screen, photographed in both themes the way a person meets it:
							// a PIN is set, Juno locks, and the right PIN opens it again. The values
							// are throwaway ones in this run's own data folder, never a real secret.
							{
								const mainWindow = getMainWindow();
								if (!mainWindow) throw new Error("Smoke: no main window to lock");
								lock.configure({ method: "pin", secret: "4831" });
								lock.lock();
								await new Promise((r) => setTimeout(r, 700));
								for (const theme of ["light", "dark"] as const) {
									nativeTheme.themeSource = theme;
									await mainWindow.webContents.executeJavaScript(
										`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`,
									);
									await new Promise((r) => setTimeout(r, 400));
									const locked = await mainWindow.webContents.executeJavaScript(
										`document.body.textContent.includes("Juno is locked")`,
									);
									if (!locked) throw new Error("Smoke: the lock screen did not cover the window");
									writeFileSync(joinPath(shotDir, `lock-screen-${theme}.png`), (await capture(mainWindow.webContents)).toPNG());
								}
								const opened = lock.unlock("4831");
								if (!opened.ok) throw new Error("Smoke: the lock screen would not open with its own PIN");
								lock.disable("4831");
								console.log("SMOKE_DEMO lock screen ok");
							}

							// The splash is a window of its own that a smoke run never shows, so it is
							// opened here once per theme and photographed where it stands.
							for (const theme of ["light", "dark"] as const) {
								nativeTheme.themeSource = theme;
								const splash = showSplash();
								await new Promise((r) => setTimeout(r, 1400));
								writeFileSync(joinPath(shotDir, `splash-${theme}.png`), (await capture(splash.webContents)).toPNG());
								closeSplash();
							}
							nativeTheme.themeSource = "light";
						}
						if (isWindows) {
							// What can be seen without a person at a real toast: the tray icon, the
							// badge following the requests, the shortcut and what a refusal says.
							// The buttons on a real toast are not reachable from here.
							await desktop.update({ tray: true });
							if (!trayExists()) throw new Error("Smoke: the tray icon did not appear");
							await desktop.update({ tray: false });
							if (trayExists()) throw new Error("Smoke: the tray icon stayed after it was turned off");

							const agentActions = await import("./main/services/agent-actions");
							// The demo business already has requests waiting, so count from there.
							await syncBadge();
							const before = badgeCount();
							const waiting = await agentActions.request({
								toolName: "mail.send",
								args: { id: "smoke" },
								summary: "Smoke request",
								source: "mcp",
							});
							await new Promise((resolve) => setTimeout(resolve, 300));
							if (badgeCount() !== before + 1) throw new Error(`Smoke: the badge said ${badgeCount()} with one more request waiting than ${before}`);
							await agentActions.reject(waiting.id);
							await new Promise((resolve) => setTimeout(resolve, 300));
							if (badgeCount() !== before) throw new Error(`Smoke: the badge said ${badgeCount()} after the request was answered, not ${before}`);

							const turnedOn = await desktop.update({ newNoteShortcut: { enabled: true } });
							if (!turnedOn.shortcut.registered || !globalShortcut.isRegistered("Ctrl+Alt+N")) {
								throw new Error(`Smoke: the shortcut was not taken: ${turnedOn.shortcut.problem}`);
							}
							const occupied = "Ctrl+Shift+F9";
							globalShortcut.register(occupied, () => undefined);
							const refused = await desktop.update({ newNoteShortcut: { accelerator: occupied } });
							globalShortcut.unregister(occupied);
							if (refused.shortcut.registered || !refused.shortcut.problem) {
								throw new Error("Smoke: a combination already taken did not say so");
							}
							await desktop.update({ newNoteShortcut: { enabled: false, accelerator: "Ctrl+Alt+N" } });
							if (globalShortcut.isRegistered("Ctrl+Alt+N") || globalShortcut.isRegistered(occupied)) {
								throw new Error("Smoke: the shortcut was still held after it was turned off");
							}
							console.log("SMOKE_DEMO desktop tray=ok badge=ok shortcut=ok");
						}
						// Files are parsed in a worker thread, which only a run of the built
						// (or packaged) app can show starts at all.
						await (await import("./main/smoke-files")).checkFileWorker();
						// A client calls the agent server and reads the reply as it is sent:
						// once, as text, and a file as pictures drawn in a hidden window.
						await (await import("./main/smoke-agent")).checkAgentReads();
						console.log(`SMOKE_READY migrations=${migrations.applied.length} db=${databasePath()}`);
						app.quit();
					})();
				}, 1200);
			});
		}

		app.on("activate", () => {
			if (getMainWindow()) focusMainWindow();
			else openMainWindow(isDev);
		});
	});

	app.on("window-all-closed", () => {
		// Running in the background keeps the agent server up. The window is gone,
		// so the lock goes on: opening Juno again asks for the PIN, the same as a
		// walk-up to a laptop that was left (decision 15).
		if (runsInBackground()) {
			lock.lock();
			return;
		}
		if (process.platform !== "darwin") app.quit();
	});

	app.on("before-quit", (event) => {
		// The tray icon and the shortcut go first, so a quit that is held up for an
		// update does not leave an icon in the notification area that does nothing.
		releaseDesktop();
		// The script that drives Word ends with Juno and the Word it started does
		// not, so a conversion is stopped first and the quit comes back here.
		if (officeIsConverting()) {
			event.preventDefault();
			void stopConverting().finally(() => app.quit());
			return;
		}
		// A downloaded update is installed here, with a window saying so. That
		// pass quits again and lands below on its second visit.
		if (installOnQuit(event)) return;
		notifications.stop();
		// A dev server left behind by a closed app is a port nobody can explain.
		projectRunner.stopAll();
		mailSync.stopScheduler();
		calendarSubscriptions.stopScheduler();
		mailSend.stopScheduler();
		stopAgentSurface();
		closeDb();
	});
}
