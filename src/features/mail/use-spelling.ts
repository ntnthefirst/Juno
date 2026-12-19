import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { detectSpellLanguage } from "@shared/spell-language";
import type { MailWritingSettings, SpellLanguage } from "@shared/types";

/** How long typing has to pause before the language is worked out again. */
const SETTLE_MS = 600;

const NONE: SpellLanguage[] = [];

export type ComposerSpelling = {
	/** Whether words are checked at all. */
	on: boolean;
	/** The language the message is checked in, or null while it is checked in every chosen one. */
	language: SpellLanguage | null;
	/** The chosen languages the message could be switched to, besides the one it is in. */
	others: SpellLanguage[];
	/** Checks this message in one language from now on, whatever it reads as. */
	choose: (language: SpellLanguage) => void;
	/** Has Chromium look at every word again, after a word was added or the language changed. */
	recheck: () => void;
};

/**
 * The spell checker for one open message (decision 100): tells the main
 * process a composer is open, works out the language the message is written
 * in as it grows, and checks it in that one. A language picked from the
 * right-click menu holds for this message.
 *
 * Only the owner's own words count: a quoted message below a reply is in
 * whatever language its sender wrote.
 */
export function useComposerSpelling(
	hostRef: RefObject<HTMLElement | null>,
	writing: MailWritingSettings | null,
	text: string,
): ComposerSpelling {
	const on = writing?.spellCheck ?? false;
	// One list per read of the settings, so the effects below run when they change and not on every render.
	const languages = useMemo(() => writing?.spellLanguages ?? NONE, [writing]);
	const detect = writing?.detectLanguage ?? false;
	const [detected, setDetected] = useState<SpellLanguage | null>(null);
	const [chosen, setChosen] = useState<SpellLanguage | null>(null);

	useEffect(() => {
		if (!on) return;
		void window.juno.spelling.composer(true);
		return () => {
			void window.juno.spelling.composer(false);
		};
	}, [on]);

	useEffect(() => {
		if (!on || !detect || languages.length < 2) return;
		const timer = window.setTimeout(() => {
			const host = hostRef.current;
			if (!host) return;
			const own = host.cloneNode(true) as HTMLElement;
			own.querySelectorAll("blockquote").forEach((quote) => quote.remove());
			// Lines are elements, so their words would run together without a space between.
			own.querySelectorAll("div, p, li").forEach((line) => line.append(" "));
			own.querySelectorAll("br").forEach((brk) => brk.after(" "));
			const found = detectSpellLanguage(own.textContent ?? "", languages);
			// A message that stops saying enough (a line deleted) keeps the language it had.
			if (found) setDetected(found);
		}, SETTLE_MS);
		return () => window.clearTimeout(timer);
	}, [on, detect, languages, text, hostRef]);

	const language = chosen && languages.includes(chosen) ? chosen : detect && languages.length > 1 ? detected : null;

	const recheck = useCallback(() => {
		const host = hostRef.current;
		if (!host) return;
		// Turning the check off and on again makes Chromium read the whole element, not only what is typed next.
		host.spellcheck = false;
		requestAnimationFrame(() => {
			host.spellcheck = true;
		});
	}, [hostRef]);

	useEffect(() => {
		if (!on) return;
		void window.juno.spelling.useLanguage(language).then(recheck);
	}, [on, language, recheck]);

	return {
		on,
		language,
		others: language ? languages.filter((other) => other !== language) : [],
		choose: setChosen,
		recheck,
	};
}
