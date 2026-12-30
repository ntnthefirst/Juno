import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { AppInfo, SettingsSection, SettingsTarget } from "@shared/types";
import { Toast } from "../components/Toast";
import appIcon from "../assets/icon.png";
import { AccountantSection } from "../features/settings/AccountantSection";
import { AccountingSection } from "../features/settings/AccountingSection";
import { VatReturnsSection } from "../features/settings/VatReturnsSection";
import { AppearanceSection } from "../features/settings/AppearanceSection";
import { BackupSection } from "../features/settings/BackupSection";
import { RecentSection } from "../features/settings/RecentSection";
import { AgentLogSection } from "../features/settings/AgentLogSection";
import { DocumentsFolderSection } from "../features/settings/DocumentsFolderSection";
import { CertificateSection } from "../features/settings/CertificateSection";
import { LockSection } from "../features/settings/LockSection";
import { MailSection } from "../features/settings/MailSection";
import { IntrosPage } from "../features/settings/blocks/IntrosPage";
import { WritingSection } from "../features/settings/WritingSection";
import { SenderLogosSection } from "../features/settings/SenderLogosSection";
import { SpellingSection } from "../features/settings/SpellingSection";
import { OnboardingSection } from "../features/settings/OnboardingSection";
import { OwnerSection } from "../features/settings/OwnerSection";
import { PageHeader } from "../features/settings/PageHeader";
import { firstPageOf, pageById, pageForTarget, pageOfAnchor, type SettingsPageId } from "../features/settings/pages";
import { ReferenceSection } from "../features/settings/ReferenceSection";
import { SearchResults } from "../features/settings/SearchResults";
import { searchSettings, resultId, type SettingEntry } from "../features/settings/search";
import { Section } from "../features/settings/Section";
import { PAGE_PADDING, SoloSectionContext } from "../features/settings/section-layout";
import { SettingsNav } from "../features/settings/SettingsNav";
import { SignatureSection } from "../features/settings/SignatureSection";
import { DesktopSection } from "../features/settings/DesktopSection";
import { ReleaseNotesSection } from "../features/settings/ReleaseNotesSection";
import { UpdatesSection } from "../features/settings/UpdatesSection";
import { ConnectionPanel } from "../features/agent/ConnectionPanel";
import { InstructionsPanel } from "../features/agent/InstructionsPanel";
import { PermissionsPanel } from "../features/agent/PermissionsPanel";
import { PairingDialog } from "../features/agent/PairingDialog";
import { messageOf } from "../lib/errors";
import { overlayGutter } from "../lib/platform";
import { useTheme } from "../lib/theme";
import { CardSkeleton } from "../components/CardSkeleton";

type SettingsWindowProps = {
	/**
	 * The group to open on, from the window's own URL. Null is the ordinary case:
	 * somebody opened settings rather than being sent to one part of it.
	 */
	initialSection: SettingsSection | null;
	/** One step further on that tab, when a screen asked for it (the Add calendar page, a new rule). */
	initialTarget: SettingsTarget | null;
};

/**
 * The settings window.
 *
 * It is a fixed size (main/windows/settings-window.ts), so what it holds is cut
 * to fit: six groups on the left, each made of short pages that show one
 * subject, and the search above them. Nothing here is a long scroll, and the
 * search does not hide in the title bar.
 */
export function SettingsWindow({ initialSection, initialTarget }: SettingsWindowProps) {
	const [theme, setTheme] = useTheme();
	const [page, setPage] = useState<SettingsPageId>(() => pageForTarget(initialSection ?? "general", initialTarget));
	const [toast, setToast] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(0);
	// The section a search result asked for, kept until the page has painted it.
	const [jumpTo, setJumpTo] = useState<{ anchor: string; nonce: number } | null>(null);
	// Where a screen sent this window inside its tab. The nonce lets the same target
	// be asked for twice in a row and still be acted on.
	const [target, setTarget] = useState<{ value: SettingsTarget; nonce: number } | null>(() =>
		initialTarget ? { value: initialTarget, nonce: 1 } : null,
	);
	const main = useRef<HTMLElement>(null);
	const searchField = useRef<HTMLInputElement>(null);
	const resultsId = useId();

	const searching = query.trim() !== "";
	const results = useMemo(() => searchSettings(query), [query]);

	// Escape closes a modal dialog, and this window is one.
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			// The search field takes its own Escape, to clear itself first, and a
			// page opened inside a section (an account, a rule, a calendar) takes
			// it to step back to the section rather than closing the window.
			if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("[data-form-page]")) {
				void window.juno.window.closeSettings();
			}
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
				event.preventDefault();
				searchField.current?.focus();
				searchField.current?.select();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	function changeQuery(next: string) {
		setQuery(next);
		setActive(0);
		main.current?.scrollTo({ top: 0 });
	}

	// A page opens at its top. Done here, where the person moved, rather than in
	// an effect that would also fire when a search result scrolls to its section.
	function goToPage(id: SettingsPageId) {
		setQuery("");
		setPage(id);
		// What a screen asked for was done when it was shown. Coming back to the
		// page later starts from its list.
		setTarget(null);
		main.current?.scrollTo({ top: 0 });
	}

	function pick(entry: SettingEntry) {
		setQuery("");
		setPage(pageOfAnchor(entry.anchor)?.id ?? firstPageOf(entry.tab));
		main.current?.scrollTo({ top: 0 });
		setJumpTo({ anchor: entry.anchor, nonce: Date.now() });
	}

	function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (event.key === "ArrowDown" && results.length > 0) {
			event.preventDefault();
			setActive((current) => (current + 1) % results.length);
		} else if (event.key === "ArrowUp" && results.length > 0) {
			event.preventDefault();
			setActive((current) => (current - 1 + results.length) % results.length);
		} else if (event.key === "Enter") {
			const entry = results[active];
			if (entry) {
				event.preventDefault();
				pick(entry);
			}
		} else if (event.key === "Escape" && query !== "") {
			// While there is something to clear, this press is for the search.
			event.preventDefault();
			changeQuery("");
		}
	}

	// The page renders after the state change, and a section that loads its own
	// data may take a frame or two more, so look for it a few times.
	useEffect(() => {
		if (!jumpTo) return;
		let frame = 0;
		let tries = 0;
		const look = () => {
			const target = main.current?.querySelector<HTMLElement>(`[data-setting="${jumpTo.anchor}"]`);
			if (!target) {
				if (++tries < 20) frame = requestAnimationFrame(look);
				else setJumpTo(null);
				return;
			}
			const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
			target.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
			if (!still) {
				target.animate(
					[{ backgroundColor: "var(--accent-soft)" }, { backgroundColor: "transparent" }],
					{ duration: 1600, easing: "ease-out" },
				);
			}
			setJumpTo(null);
		};
		frame = requestAnimationFrame(look);
		return () => cancelAnimationFrame(frame);
	}, [jumpTo]);

	// Asked for a group while this window was already open, so it could not ride
	// in the URL. Reloading instead would throw away a half-typed field.
	useEffect(
		() =>
			window.juno.window.onShowSection((group, next) => {
				setQuery("");
				setPage(pageForTarget(group, next));
				setTarget(next ? { value: next, nonce: Date.now() } : null);
			}),
		[],
	);

	const current = pageById(page);

	return (
		<div className="flex h-full flex-col bg-[var(--paper)]">
			<header
				className="drag-region flex flex-none items-center border-b border-[var(--line)]"
				style={{
					height: "var(--titlebar-height)",
					paddingLeft: overlayGutter.left,
					paddingRight: overlayGutter.right,
				}}
			>
				<span className="text-sm font-[var(--weight-semibold)]">Settings</span>
			</header>

			<div className="flex min-h-0 flex-1">
				<SettingsNav
					page={page}
					onPage={goToPage}
					query={query}
					onQuery={changeQuery}
					onSearchKeyDown={onSearchKeyDown}
					searchRef={searchField}
					activeResultId={searching && results.length > 0 ? resultId(resultsId, active) : undefined}
					resultsId={resultsId}
				/>

				{/*
					Unpadded on purpose. A page that turns into a form page draws its
					own header and footer against the window edges, so the padding
					belongs to the pages rather than to the frame. The gutter is
					reserved so a page that scrolls does not shift the one that does not.
				*/}
				<main ref={main} className="min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
					{searching ? (
						<SearchResults
							id={resultsId}
							query={query}
							results={results}
							active={active}
							onActive={setActive}
							onPick={pick}
							onSuggest={changeQuery}
						/>
					) : (
						<SoloSectionContext.Provider value={current.solo}>
							{page === "accounts" ? (
								<MailSection onSaved={setToast} page={current} target={target} />
							) : page === "intros" ? (
								<IntrosPage onSaved={setToast} page={current} target={target} />
							) : (
								<div className={PAGE_PADDING}>
									<PageHeader page={current} />
									{/* Wrapped, so the first section is the first child and drops its rule. */}
									<div>
										<PageBody
											page={page}
											theme={theme}
											onTheme={setTheme}
											onNotice={setToast}
										/>
									</div>
								</div>
							)}
						</SoloSectionContext.Provider>
					)}
				</main>
			</div>

			<PairingDialog onConnected={(name) => setToast(`${name} connected.`)} />

			{toast ? <Toast message={toast} onDismiss={() => setToast(null)} /> : null}
		</div>
	);
}

type PageBodyProps = {
	page: SettingsPageId;
	theme: ReturnType<typeof useTheme>[0];
	onTheme: ReturnType<typeof useTheme>[1];
	onNotice: (message: string) => void;
};

/** What each page holds. Accounts and Intros and outros are drawn by the window, since they take their own edges. */
function PageBody({ page, theme, onTheme, onNotice }: PageBodyProps): ReactNode {
	switch (page) {
		case "appearance":
			return (
				<AppearanceSection theme={theme} onChange={onTheme} />
			);
		case "updates":
			return <UpdatesSection />;
		case "release-notes":
			return <ReleaseNotesSection />;
		case "desktop":
			return <DesktopSection />;
		case "about":
			return (
				<>
					<OnboardingSection />
					<AboutSection />
				</>
			);
		case "details":
			return <OwnerSection part="details" onSaved={onNotice} />;
		case "contact":
			return <OwnerSection part="contact" onSaved={onNotice} />;
		case "accounting":
			return (
				<>
					<AccountantSection onSaved={onNotice} />
					<AccountingSection onSaved={onNotice} />
					<VatReturnsSection onSaved={onNotice} />
				</>
			);
		case "statuses":
			return <ReferenceSection />;
		case "signature":
			return (
				<>
					<DocumentsFolderSection onDone={onNotice} />
					<SignatureSection />
				</>
			);
		case "certificate":
			return <CertificateSection />;
		case "lock":
			return <LockSection />;
		case "backup":
			return (
				<>
					<BackupSection onDone={onNotice} />
					<AgentLogSection onDone={onNotice} />
					<RecentSection onDone={onNotice} />
				</>
			);
		case "mcp-server":
			return <ConnectionPanel part="server" onNotice={onNotice} />;
		case "mcp-connect":
			return <ConnectionPanel part="connect" onNotice={onNotice} />;
		case "mcp-tools":
			return <ConnectionPanel part="tools" onNotice={onNotice} />;
		case "mcp-permissions":
			return <PermissionsPanel onNotice={onNotice} />;
		case "mcp-instructions":
			return <InstructionsPanel onNotice={onNotice} />;
		case "writing":
			return (
				<>
					<WritingSection onSaved={onNotice} />
					<SpellingSection onSaved={onNotice} />
					<SenderLogosSection onSaved={onNotice} />
				</>
			);
		case "accounts":
		case "intros":
			return null;
	}
}

function AboutSection() {
	const [info, setInfo] = useState<AppInfo | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		window.juno.app
			.info()
			.then((value) => {
				if (!cancelled) setInfo(value);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, []);

	return (
		<Section title="About" anchor="about" large description="Where this installation keeps its data.">
			{error ? (
				<p className="text-[var(--risk)]">{error}</p>
			) : info === null ? (
				<CardSkeleton lines={4} framed={false} />
			) : (
				<div className="flex flex-col gap-5">
					<div className="flex items-center gap-4 rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] p-4">
						<img
							src={appIcon}
							alt="Juno"
							className="h-14 w-14 flex-none object-contain"
						/>
						<div className="min-w-0 flex-1">
							<div className="flex items-baseline gap-2">
								<h3 className="text-lg font-[var(--weight-semibold)] text-[var(--ink)]">
									Juno
								</h3>
								<span className="font-mono text-micro text-[var(--ink-muted)]">
									v{info.version}
								</span>
							</div>
							<p className="mt-0.5 text-sm text-[var(--ink-muted)]">
								A local-first back office for small business owners and freelancers.
							</p>
						</div>
					</div>

					<dl className="flex flex-col gap-2.5 text-dense">
						<Row label="Platform">
							{info.platform}
							{info.isDev ? " (development build)" : ""}
						</Row>
						<Row label="Database">
							<span data-selectable className="break-all font-mono text-sm">
								{info.databasePath}
							</span>
						</Row>
					</dl>
				</div>
			)}
		</Section>
	);
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
	return (
		<div className="flex gap-4">
			<dt className="w-[92px] shrink-0 text-[var(--ink-muted)]">{label}</dt>
			<dd className="min-w-0">{children}</dd>
		</div>
	);
}
