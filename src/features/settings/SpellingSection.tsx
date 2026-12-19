import { useCallback, useState } from "react";
import { spellLanguageName } from "@shared/spell-language";
import type { MailWritingSettings, SpellLanguage } from "@shared/types";
import { CardSkeleton } from "../../components/CardSkeleton";
import { Checkbox } from "../../components/Checkbox";
import { IconButton } from "../../components/IconButton";
import { Toggle } from "../../components/Toggle";
import { messageOf } from "../../lib/errors";
import { useLoaded } from "../../lib/use-loaded";
import { Section, SectionError } from "./Section";

const LANGUAGES: SpellLanguage[] = ["nl", "en"];

const LANGUAGE_HINT: Record<SpellLanguage, string> = {
	nl: "Belgian and Netherlands Dutch",
	en: "American English",
};

type SpellingSectionProps = {
	onSaved: (message: string) => void;
};

/**
 * How words are checked while a mail is written (decision 100), and the words
 * the owner taught the checker. Each change applies at once, to a message
 * that is open as well.
 */
export function SpellingSection({ onSaved }: SpellingSectionProps) {
	const loadWriting = useCallback(() => window.juno.mail.writing.get(), []);
	const loadWords = useCallback(() => window.juno.mail.writing.words(), []);
	const loadedWriting = useLoaded(loadWriting);
	const loadedWords = useLoaded(loadWords);
	const [writing, setWriting] = useState<MailWritingSettings | null>(null);
	const [words, setWords] = useState<string[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [wordsError, setWordsError] = useState<string | null>(null);

	const current = writing ?? (loadedWriting.status === "ready" ? loadedWriting.value : null);
	const list = words ?? (loadedWords.status === "ready" ? loadedWords.value : null);

	async function change(patch: Partial<MailWritingSettings>, message: string) {
		setError(null);
		try {
			setWriting(await window.juno.mail.writing.update(patch));
			onSaved(message);
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
	}

	function toggleLanguage(language: SpellLanguage, on: boolean) {
		if (!current) return;
		const next = on ? [...current.spellLanguages, language] : current.spellLanguages.filter((other) => other !== language);
		void change(
			{ spellLanguages: next },
			on ? `${spellLanguageName(language)} is checked.` : `${spellLanguageName(language)} is no longer checked.`,
		);
	}

	async function remove(word: string) {
		setWordsError(null);
		try {
			setWords(await window.juno.mail.writing.removeWord(word));
			onSaved(`Removed "${word}".`);
		} catch (cause: unknown) {
			setWordsError(messageOf(cause));
		}
	}

	const off = !current?.spellCheck;

	return (
		<>
			<Section
				title="Spelling"
				anchor="mail-spelling"
				description="As you write a mail, words the dictionaries do not know are underlined. Right-click one for corrections."
			>
				{loadedWriting.status === "error" ? (
					<SectionError message={loadedWriting.message} />
				) : current === null ? (
					<CardSkeleton lines={4} framed={false} />
				) : (
					<div className="flex flex-col gap-4">
						<Toggle
							checked={current.spellCheck}
							onChange={(on) => void change({ spellCheck: on }, on ? "Spelling is checked." : "Spelling is not checked.")}
							label="Check spelling"
							description="Underline misspelled words in the message and its subject."
						/>

						<fieldset disabled={off} className="flex flex-col gap-1 disabled:opacity-50">
							<legend className="mb-1 text-sm text-[var(--ink-muted)]">Languages</legend>
							{LANGUAGES.map((language) => {
								const checked = current.spellLanguages.includes(language);
								const last = checked && current.spellLanguages.length === 1;
								return (
									<label key={language} className="flex min-h-[40px] cursor-pointer items-center gap-3">
										<Checkbox
											checked={checked}
											disabled={off || last}
											onChange={(event) => toggleLanguage(language, event.target.checked)}
										/>
										<span className="flex min-w-0 flex-col">
											<span className="text-base text-[var(--ink)]">{spellLanguageName(language)}</span>
											<span className="text-sm text-[var(--ink-muted)]">
												{last ? "At least one language is checked" : LANGUAGE_HINT[language]}
											</span>
										</span>
									</label>
								);
							})}
						</fieldset>

						<Toggle
							checked={current.detectLanguage}
							disabled={off || current.spellLanguages.length < 2}
							onChange={(on) =>
								void change(
									{ detectLanguage: on },
									on ? "Each message is checked in its own language." : "Messages are checked in every language.",
								)
							}
							label="Detect the language of each message"
							description={
								current.detectLanguage
									? "A message is checked in the language it is written in. Right-click to switch it."
									: "A word is right if any of the languages knows it."
							}
						/>
					</div>
				)}
				<SectionError message={error} />
			</Section>

			<Section
				title="Words you added"
				anchor="mail-dictionary"
				description="Names and terms you added from the right-click menu. They are never underlined."
			>
				{loadedWords.status === "error" ? (
					<SectionError message={loadedWords.message} />
				) : list === null ? (
					<CardSkeleton lines={2} framed={false} />
				) : list.length === 0 ? (
					<p className="text-sm text-[var(--ink-muted)]">
						No words yet. Right-click an underlined word and choose Add to dictionary.
					</p>
				) : (
					<ul className="flex flex-col">
						{list.map((word) => (
							<li
								key={word}
								className="flex min-h-[var(--row-height)] items-center gap-2 border-b border-[var(--line)]/60 py-1 pl-2 last:border-b-0"
							>
								<span data-selectable className="min-w-0 flex-1 truncate text-dense text-[var(--ink)]">
									{word}
								</span>
								<IconButton icon="remove" label={`Remove ${word}`} danger onClick={() => void remove(word)} />
							</li>
						))}
					</ul>
				)}
				<SectionError message={wordsError} />
			</Section>
		</>
	);
}
