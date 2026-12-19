/**
 * The spell checker, which is Chromium's Hunspell with dictionaries Juno
 * ships (decision 100).
 *
 * Electron fetches a dictionary from Google the first time a language is
 * used. Juno does not: the two it knows are in `build/dictionaries/` and are
 * copied into the session's own folder before a language is set, so Chromium
 * finds them there and asks nobody. The download address points at this
 * machine, so a dictionary that is somehow missing fails here rather than
 * reaching out.
 *
 * It checks only while a composer is open, because the same session draws
 * every field in Juno and a search box underlining client names is noise.
 *
 * What the right-click menu needs comes from the main process: Chromium hands
 * the word under the pointer and its suggestions to `context-menu` on the
 * page's web contents, and there is no way to ask for them from the page.
 */
import { app, session, type WebContents } from "electron";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MailWritingSettings, SpellLanguage, SpellingAtPointer } from "../shared/types";

const DICTIONARIES: Record<SpellLanguage, { code: string; file: string }> = {
	nl: { code: "nl", file: "nl-NL-3-0.bdic" },
	en: { code: "en-US", file: "en-US-10-1.bdic" },
};

/** Loopback, on the discard port, so a missing file is a failed request on this machine and never a fetch. */
const NOWHERE = "http://127.0.0.1:9/";

/** How long a right click waits for Chromium to say which word it was on. */
const POINTER_WAIT_MS = 400;

/** How recent a right click has to be to belong to the request that asks about it. */
const POINTER_FRESH_MS = 500;

let settings: MailWritingSettings | null = null;
/** Open composers per page, so a page that reloads or closes takes its count with it. */
const composers = new Map<number, number>();
let active: SpellLanguage | null = null;

const anyComposer = (): boolean => [...composers.values()].some((count) => count > 0);

/** False when the dictionaries could not be put in place, which leaves the checker off rather than fetching. */
let installed = false;

/**
 * Copies the shipped dictionaries into the session's folder, once, before any
 * language is set. A failure (a full disk, a folder that cannot be written)
 * leaves spell check off and Juno starting as usual: it is a help while
 * typing, never a reason not to open.
 */
export function installDictionaries(): void {
	try {
		copyDictionaries();
		installed = true;
	} catch {
		installed = false;
	}
}

function copyDictionaries(): void {
	const ses = session.defaultSession;
	ses.setSpellCheckerDictionaryDownloadURL(NOWHERE);
	const folder = join(ses.storagePath ?? app.getPath("userData"), "Dictionaries");
	mkdirSync(folder, { recursive: true });
	for (const { file } of Object.values(DICTIONARIES)) {
		const from = join(app.getAppPath(), "build", "dictionaries", file);
		const to = join(folder, file);
		// An update that ships a newer file replaces the old one, which is why the size is compared.
		if (existsSync(to) && statSync(to).size === statSync(from).size) continue;
		// Read and written rather than copied, because in a packaged build the file is inside the archive.
		writeFileSync(to, readFileSync(from));
	}
}

function apply(): void {
	if (!settings) return;
	const ses = session.defaultSession;
	const on = installed && settings.spellCheck && anyComposer();
	ses.setSpellCheckerEnabled(on);
	if (!on) return;
	const languages = active && settings.spellLanguages.includes(active) ? [active] : settings.spellLanguages;
	ses.setSpellCheckerLanguages(languages.map((language) => DICTIONARIES[language].code));
}

/** The stored settings, at startup and after every change. */
export function useSettings(next: MailWritingSettings): void {
	settings = next;
	apply();
}

/** A composer on this page opened or closed. Spelling is checked while at least one is open. */
export function composerOpened(contents: WebContents, open: boolean): void {
	const id = contents.id;
	if (!composers.has(id)) contents.once("destroyed", () => forget(id));
	composers.set(id, Math.max(0, (composers.get(id) ?? 0) + (open === true ? 1 : -1)));
	if (!anyComposer()) active = null;
	apply();
}

function forget(id: number): void {
	composers.delete(id);
	if (!anyComposer()) active = null;
	apply();
}

/** The language the open message is written in, or null to check in every chosen language. */
export function useLanguage(language: unknown): void {
	active = language === "nl" || language === "en" ? language : null;
	apply();
}

export function words(): Promise<string[]> {
	return session.defaultSession.listWordsInSpellCheckerDictionary();
}

export function addWord(word: string): void {
	session.defaultSession.addWordToSpellCheckerDictionary(word);
}

export function removeWord(word: string): void {
	session.defaultSession.removeWordFromSpellCheckerDictionary(word);
}

type Pointer = { at: number; value: SpellingAtPointer };
const lastPointer = new WeakMap<WebContents, Pointer>();
const waiting = new WeakMap<WebContents, (value: SpellingAtPointer) => void>();

/** Keeps what Chromium says about each right click, on every page Juno opens. */
export function watchRightClicks(): void {
	app.on("web-contents-created", (_event, contents) => {
		contents.on("context-menu", (_menuEvent, params) => {
			const value: SpellingAtPointer = {
				word: params.misspelledWord,
				suggestions: params.misspelledWord ? params.dictionarySuggestions.slice(0, 5) : [],
			};
			const resolve = waiting.get(contents);
			if (resolve) {
				waiting.delete(contents);
				resolve(value);
				return;
			}
			lastPointer.set(contents, { at: Date.now(), value });
		});
	});
}

/**
 * The word the page was right-clicked on. The page asks while it handles the
 * click, which is usually before Chromium has said, so this waits a moment for
 * it and answers with no word if it never comes.
 */
export function atPointer(contents: WebContents): Promise<SpellingAtPointer> {
	const last = lastPointer.get(contents);
	lastPointer.delete(contents);
	if (last && Date.now() - last.at < POINTER_FRESH_MS) return Promise.resolve(last.value);
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			waiting.delete(contents);
			resolve({ word: "", suggestions: [] });
		}, POINTER_WAIT_MS);
		waiting.set(contents, (value) => {
			clearTimeout(timer);
			resolve(value);
		});
	});
}
