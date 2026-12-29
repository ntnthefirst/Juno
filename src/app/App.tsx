import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LockState } from "@shared/types";
import { installMenuIcons } from "../lib/menu-icons";
import { LockScreen } from "../components/LockScreen";
import { LoadingScreen } from "../components/LoadingScreen";
import { AgentNotices } from "../features/agent/AgentNotices";
import { DocumentCover } from "../features/documents/DocumentCover";
import { Walkthrough } from "../features/onboarding/Walkthrough";
import { onOpenClientRequest } from "../lib/open-client";
import { offerDraft } from "../lib/open-draft";
import { currentRequest, onOpenRequest, requestOpen, screenFor } from "../lib/open-entity";
import { announceRecordsChanged } from "../lib/new-record";
import { ContentHostContext } from "../lib/content-host";
import { coverOrigin, focusToReturn, markScroll, restoreScroll, type CameFrom, type ScrollMark } from "../lib/return-to";
import { dropWarm, openWarm } from "../lib/warm";
import { settleArrivals } from "../lib/motion";
import { warmUp } from "./warm-up";
import { currentScreenAction, onScreenActionRequest, requestScreenAction, type ScreenAction } from "../lib/screen-actions";
import { useThemeSync } from "../lib/theme";
import { CommandPalette } from "./CommandPalette";
import { DocumentDropLayer } from "./DocumentDropLayer";
import { BreadcrumbProvider } from "./breadcrumb";
import { useBreadcrumbTrail } from "./breadcrumb-context";
import { MODES, NEW_ON, SCREEN_LABELS, isMode, lastMode, rememberMode, type ModeId, type ScreenId } from "./screens";
import { ON_SHOW, SHEET, ScreenSheet } from "./ScreenSheet";
import { ReminderEditorHost } from "../features/reminders/ReminderEditorHost";
import { closeReminderEditor } from "../features/reminders/reminder-editor";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { StatusBar } from "./StatusBar";
import { TitleBar } from "./TitleBar";
import { TitleBarSlotContext } from "./titlebar-slot-context";
import { useShortcuts } from "./use-shortcuts";

export function App() {
	return (
		<BreadcrumbProvider>
			<Shell />
		</BreadcrumbProvider>
	);
}

/**
 * Gates what the window shows: nothing until the lock answer is in, then the
 * lock screen if locked, then the shell itself.
 *
 * Setup is not one of those branches any more. It is its own small modal
 * window in front of this one (decision 34), asked for here and drawn by the
 * main process, so this window paints the application it is about to
 * configure rather than replacing it.
 */
function Shell() {
	useThemeSync();
	const [lock, setLock] = useState<LockState | null>(null);
	const [walkthroughOpen, setWalkthroughOpen] = useState(false);

	// Setup is offered once per unanswered state. Without this, closing the
	// setup window without answering it would reopen it on the focus that
	// closing it causes, which is a window with no way out.
	const setupOfferedRef = useRef(false);

	// Locking drops what the screens kept to start from, along with the screens
	// themselves, and nothing is kept again until Juno is unlocked.
	const takeLock = useCallback((next: LockState) => {
		if (next.locked) {
			dropWarm();
			// Kept outside the screens, so it has to be dropped by name.
			closeReminderEditor();
		} else openWarm();
		setLock(next);
	}, []);

	// The right-click menus are the platform's own and take bitmaps for their icons.
	useEffect(() => installMenuIcons(), []);

	useEffect(() => {
		void window.juno.lock.state().then(takeLock);
		// The main process locks on idle, sleep and minimise without being asked,
		// so the interface has to be told rather than poll.
		return window.juno.lock.onChange(takeLock);
	}, [takeLock]);

	// Both the setup window and the settings window are separate and modal
	// (decisions 26 and 34), so there is no channel back from either. The main
	// process says when one of them closed, which is when setup finishing, and
	// a replay asked for in Settings > General, become true here.
	useEffect(() => {
		let cancelled = false;

		async function check() {
			const needed = await window.juno.settings.needsOnboarding();
			if (cancelled) return;
			if (needed) {
				if (!setupOfferedRef.current) {
					setupOfferedRef.current = true;
					void window.juno.window.openSetup();
				}
				return;
			}
			// Answered, so a later reset is a new state worth offering again.
			setupOfferedRef.current = false;
			const state = await window.juno.settings.getOnboarding();
			if (!cancelled && state.walkthroughSeenAt === null) setWalkthroughOpen(true);
		}

		void check();
		const stop = window.juno.window.onChildClosed((info) => {
			void check();
			// A small window that made or changed a record: the screen behind it re-reads.
			if (info.created || info.changed) announceRecordsChanged();
		});
		return () => {
			cancelled = true;
			stop();
		};
	}, []);

	// Until the lock answer arrives, render the calm branded loading screen.
	if (lock === null) return <LoadingScreen />;

	if (lock.locked) {
		return (
			<LockScreen
				state={lock}
				onUnlocked={() => void window.juno.lock.state().then(takeLock)}
			/>
		);
	}

	return (
		<MainShell
			lock={lock}
			walkthroughOpen={walkthroughOpen}
			onWalkthroughClosed={() => setWalkthroughOpen(false)}
		/>
	);
}

type MainShellProps = {
	lock: LockState;
	walkthroughOpen: boolean;
	onWalkthroughClosed: () => void;
};

/** The application proper: title bar, the current screen and the status bar. */
function MainShell({ lock, walkthroughOpen, onWalkthroughClosed }: MainShellProps) {
	// Juno opens in the mode used last (decision 92).
	const [screen, setScreenState] = useState<ScreenId>(lastMode);
	// The mode lit in the switcher. A screen that is not a mode (the agent,
	// reminders) keeps the one it was opened from.
	const [mode, setMode] = useState<ModeId>(lastMode);
	// Every screen that has been asked for keeps its sheet, hidden while another
	// is on show, so going back to it finds its list, its open record and its
	// rows as they were, with nothing to build and nothing to wait for. The
	// other modes are added behind the first one once it has settled (below).
	const [kept, setKept] = useState<ScreenId[]>(() => [lastMode()]);
	const keptRef = useRef(kept);
	const keep = useCallback((id: ScreenId) => {
		if (keptRef.current.includes(id)) return false;
		keptRef.current = [...keptRef.current, id];
		setKept(keptRef.current);
		return true;
	}, []);
	// The mode built last behind the one on show, until the browser has laid it out.
	const [laying, setLaying] = useState<ScreenId | null>(null);
	// Bumped for a screen that is asked for afresh: the one on show chosen
	// again, or one a link or New lands on. It remounts and so returns to its
	// overview.
	const [visits, setVisits] = useState<Partial<Record<ScreenId, number>>>({});
	// Each sheet's element, in state for what draws into the one on show and in
	// a ref for what only has to look.
	const [hosts, setHosts] = useState<Partial<Record<ScreenId, HTMLElement>>>({});
	const hostsRef = useRef<Partial<Record<ScreenId, HTMLElement>>>({});
	const holdHost = useCallback((id: ScreenId, element: HTMLElement | null) => {
		if (element) hostsRef.current[id] = element;
		else delete hostsRef.current[id];
		setHosts((current) => {
			if (current[id] === (element ?? undefined)) return current;
			const next = { ...current };
			if (element) next[id] = element;
			else delete next[id];
			return next;
		});
	}, []);
	const trail = useBreadcrumbTrail();
	const [paletteOpen, setPaletteOpen] = useState(false);
	const [helpOpen, setHelpOpen] = useState(false);
	// The element in the title bar a screen may draw into, held in state so a
	// screen that mounts before the bar has painted still finds it.
	const [leadSlot, setLeadSlot] = useState<HTMLDivElement | null>(null);
	const [slot, setSlot] = useState<HTMLDivElement | null>(null);
	const [rightSlot, setRightSlot] = useState<HTMLDivElement | null>(null);
	const [overflowSlot, setOverflowSlot] = useState<HTMLDivElement | null>(null);
	// How many mounted slots stand in for New (TitleBarSlot `replacesNew`).
	const [newHidden, setNewHidden] = useState(0);
	const hideNew = useCallback(() => {
		setNewHidden((count) => count + 1);
		let released = false;
		return () => {
			if (released) return;
			released = true;
			setNewHidden((count) => count - 1);
		};
	}, []);
	// The sheet the screen on show is drawn on, for what covers the content area and nothing else.
	const contentHost = hosts[screen] ?? null;
	// Everything between the title bar and the status bar: the sheets and a preview over them.
	const [area, setArea] = useState<HTMLDivElement | null>(null);
	const [recentOpen, setRecentOpen] = useState(false);
	const [agentPending, setAgentPending] = useState(0);
	// A document asked for from another screen is drawn over it, with that
	// screen kept underneath, so closing the preview goes back to the same tab,
	// scroll and row. `visit` mounts the cover fresh for each request. The
	// modes and New still belong to the screen underneath.
	const [cover, setCover] = useState<(CameFrom<HTMLElement> & { visit: number; documentId: string; intent?: "sign" }) | null>(null);
	const [coverHost, setCoverHost] = useState<HTMLElement | null>(null);
	const shown: ScreenId = cover ? cover.screen : screen;
	const coverRef = useRef(cover);
	useEffect(() => {
		coverRef.current = cover;
	});
	// The last element focused on a screen, for a request made from the palette or a menu.
	const lastFocus = useRef<HTMLElement | null>(null);
	// Everything that has been scrolled, so leaving a screen reads back a
	// handful of elements and not every one of the thousands it holds.
	const scrolled = useRef(new Set<HTMLElement>());
	useEffect(() => {
		if (!area) return;
		const note = (event: FocusEvent) => {
			if (event.target instanceof HTMLElement) lastFocus.current = event.target;
		};
		// Scroll does not bubble, so it is caught on the way down.
		const noteScroll = (event: Event) => {
			if (event.target instanceof HTMLElement) scrolled.current.add(event.target);
		};
		area.addEventListener("focusin", note);
		area.addEventListener("scroll", noteScroll, { capture: true, passive: true });
		return () => {
			area.removeEventListener("focusin", note);
			area.removeEventListener("scroll", noteScroll, { capture: true });
		};
	}, [area]);

	// What hiding a screen loses, the scroll and the focus, held from the
	// moment it is left until it shows again.
	const left = useRef(new Map<ScreenId, Left>());
	const screenStateRef = useRef(screen);
	const setScreen = useCallback((id: ScreenId) => {
		const from = screenStateRef.current;
		if (from !== id) {
			const under = coverRef.current;
			const host = hostsRef.current[from];
			if (under) {
				left.current.set(from, { scroll: under.scroll, focus: under.focus });
			} else if (host) {
				const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
				for (const element of scrolled.current) if (!element.isConnected) scrolled.current.delete(element);
				left.current.set(from, {
					scroll: markScroll([...scrolled.current].filter((element) => host.contains(element))),
					focus: focusToReturn(active, lastFocus.current, (element) => host.contains(element)),
				});
			}
		}
		screenStateRef.current = id;
		setScreenState(id);
		keep(id);
		if (isMode(id)) {
			setMode(id);
			rememberMode(id);
		}
	}, [keep]);
	const bump = useCallback((id: ScreenId) => {
		// A screen built again has nothing to be put back.
		left.current.delete(id);
		setVisits((current) => ({ ...current, [id]: (current[id] ?? 0) + 1 }));
	}, []);

	// Once the mode on show has had the machine to itself, the others are read
	// and then built behind it, one at a time and only while nothing else is
	// going on. Opening one for the first time then finds it already there.
	useEffect(() => {
		let cancelled = false;
		let handle = 0;
		let frame = 0;
		const rest = MODES.map((entry) => entry.id);
		const build = () => {
			if (cancelled) return;
			const id = rest.shift();
			if (!id) {
				setLaying(null);
				return;
			}
			if (!keep(id)) {
				build();
				return;
			}
			// Out of sight but not skipped, until it is in the page and a frame
			// has laid it out. The next one takes its place, and it is kept.
			setLaying(id);
			const laid = () => {
				if (cancelled) return;
				if (!document.querySelector(`main[data-screen="${id}"]`)) {
					handle = window.requestIdleCallback(laid, { timeout: 500 });
					return;
				}
				frame = window.requestAnimationFrame(() => {
					frame = window.requestAnimationFrame(() => {
						if (!cancelled) handle = window.requestIdleCallback(build, { timeout: 1500 });
					});
				});
			};
			handle = window.requestIdleCallback(laid, { timeout: 500 });
		};
		handle = window.requestIdleCallback(
			() => {
				void warmUp(screenStateRef.current).then(() => {
					if (!cancelled) handle = window.requestIdleCallback(build, { timeout: 1500 });
				});
			},
			{ timeout: 3000 },
		);
		return () => {
			cancelled = true;
			window.cancelIdleCallback(handle);
			window.cancelAnimationFrame(frame);
		};
	}, [keep]);

	// The moment the application itself is on screen, for the smoke run's
	// start-up timings. A mark costs nothing and is never read otherwise.
	useEffect(() => {
		performance.mark("juno:shell");
	}, []);

	useEffect(() => {
		const refresh = () => {
			void window.juno.agent.actions
				.pendingCount()
				.then(setAgentPending)
				.catch(() => setAgentPending(0));
		};
		refresh();
		return window.juno.agent.actions.onChange(refresh);
	}, []);

	const navigate = (id: ScreenId) => {
		// The mode on show chosen again goes back to its overview. Another one
		// is shown as it was left.
		if (id === screen) bump(id);
		setCover(null);
		setScreen(id);
	};

	const returnFromCover = useCallback(() => {
		const under = coverRef.current;
		if (under) left.current.set(under.screen, { scroll: under.scroll, focus: under.focus });
		setCover(null);
	}, []);
	// A screen showing again, from under a preview or from behind another mode.
	// What was already on it does not arrive a second time, and its scroll and
	// focus go back where they were.
	useLayoutEffect(() => {
		const from = left.current.get(screen);
		if (cover || !from) return;
		left.current.delete(screen);
		const host = hostsRef.current[screen];
		if (host) settleArrivals(host);
		restoreScroll(from.scroll);
		// Again after the screen's own effects, which come back with it and may
		// scroll or move the focus.
		window.requestAnimationFrame(() => {
			restoreScroll(from.scroll);
			if (from.focus?.isConnected) from.focus.focus({ preventScroll: true });
		});
	}, [screen, cover]);

	// A record is open over its list when the trail has more than one step. Back
	// is the step before the last, which is the one that knows how to return.
	const parent = trail.length > 1 ? trail[trail.length - 2] : undefined;
	const back = parent?.onSelect ? { label: parent.label, onSelect: parent.onSelect } : null;

	// "New" starts the record that belongs to the screen on show, by asking the
	// screen that owns it to open its form. The screen is brought up fresh first,
	// and opens the form once it has mounted.
	const startNew = (target: ScreenId, action: ScreenAction = "new") => requestScreenAction(target, action);
	const newHere = () => {
		const target = NEW_ON[shown];
		if (target) startNew(target.screen);
	};

	useShortcuts({
		palette: () => setPaletteOpen((open) => !open),
		recent: () => setRecentOpen((open) => !open),
		reminders: () => navigate("reminders"),
		goTo: navigate,
		newItem: newHere,
		settings: () => void window.juno.window.openSettings(),
		back: () => back?.onSelect(),
		lock: lock.configured ? () => void window.juno.lock.lock() : null,
		help: () => setHelpOpen(true),
	});

	// Something asked a screen to start a new record. The screen is read by its own
	// mount, so this only has to bring it up.
	useEffect(
		() =>
			onScreenActionRequest(() => {
				const request = currentScreenAction();
				if (!request) return;
				bump(request.screen);
				setCover(null);
				setScreen(request.screen);
			}),
		[setScreen, bump],
	);

	// Another screen asked for a client to be shown. The request is read by the
	// clients screen when it mounts, so this only has to bring that screen up.
	useEffect(
		() =>
			onOpenClientRequest(() => {
				// Remounts the clients screen, so it reads the request.
				bump("clients");
				setCover(null);
				setScreen("clients");
			}),
		[setScreen, bump],
	);

	// The screen on show, for a request that has to know where it lands.
	const screenRef = useRef(shown);
	const trailRef = useRef(trail);
	useEffect(() => {
		screenRef.current = shown;
		trailRef.current = trail;
	});

	// A link to a record. The screen it names is brought up fresh, and reads the
	// request when it mounts. A new message asked for from Mail itself is the
	// exception: Mail opens the composer where it is, so the conversation being
	// read is still there to come back to.
	useEffect(
		() =>
			onOpenRequest(() => {
				const target = currentRequest();
				if (!target) return;
				if (target.kind === "compose" && screenRef.current === "mail") return;
				// Another document from inside a preview keeps the screen the first came from.
				if (target.kind === "document" && coverRef.current) {
					setCover((current) =>
						current ? { ...current, visit: current.visit + 1, documentId: target.id, intent: target.intent } : current,
					);
					return;
				}
				const origin = coverOrigin(target, screenRef.current);
				const host = hostsRef.current[screenRef.current] ?? null;
				if (origin && host && target.kind === "document") {
					const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
					setCover({
						visit: 0,
						documentId: target.id,
						intent: target.intent,
						screen: origin,
						label: trailRef.current[trailRef.current.length - 1]?.label || SCREEN_LABELS[origin],
						focus: focusToReturn(active, lastFocus.current, (element) => host.contains(element)),
						scroll: markScroll([host, ...host.querySelectorAll<HTMLElement>("*")]),
					});
					return;
				}
				setCover(null);
				bump(screenFor(target));
				setScreen(screenFor(target));
			}),
		[setScreen, bump],
	);

	// A toast or the tray asked for something. The main process only holds a
	// request while Juno is unlocked, so what arrives here was asked for by a
	// person at an unlocked machine. Reading it also covers a window that was
	// opened for the purpose and had not mounted when the request was made.
	useEffect(() => {
		let cancelled = false;
		const take = () => {
			void window.juno.window
				.takeShellRequest()
				.then((request) => {
					if (cancelled || !request) return;
					if (request.kind === "agent") requestOpen({ kind: "screen", screen: "agent" });
					else requestScreenAction("files", "new");
				})
				.catch(() => undefined);
		};
		take();
		const stop = window.juno.window.onShellRequest(take);
		return () => {
			cancelled = true;
			stop();
		};
	}, []);

	// An agent wrote a draft. It opens in the editor on the mail screen, the way
	// one a person started would, and it is the person who sends it.
	useEffect(
		() =>
			window.juno.mail.outbox.onAgentDraft((draft) => {
				offerDraft(draft);
				setCover(null);
				setScreen("mail");
			}),
		[setScreen],
	);

	const slots = useMemo(
		() => ({ lead: leadSlot, left: slot, right: rightSlot, overflow: overflowSlot, hideNew }),
		[leadSlot, slot, rightSlot, overflowSlot, hideNew],
	);

	return (
		<TitleBarSlotContext.Provider value={slots}>
			<ContentHostContext.Provider value={cover ? coverHost : contentHost}>
			<div className="flex h-full flex-col bg-[var(--paper)]">
				<ReminderEditorHost />
				<TitleBar
					mode={mode}
					onMode={navigate}
					back={back}
					title={trail[trail.length - 1]?.label ?? SCREEN_LABELS[shown]}
					screen={shown}
					onOpenPalette={() => setPaletteOpen(true)}
					recentOpen={recentOpen}
					onRecentOpenChange={setRecentOpen}
					remindersActive={shown === "reminders"}
					onOpenReminders={() => navigate("reminders")}
					onNew={startNew}
					leadSlotRef={setLeadSlot}
					slotRef={setSlot}
					rightSlotRef={setRightSlot}
					overflowSlotRef={setOverflowSlot}
					newHidden={newHidden > 0}
				/>
				<div ref={setArea} className="relative flex min-h-0 flex-1">
					{/*
						One sheet per screen that has been asked for. A hidden one keeps its
						state and its rows, its effects stop, and its title bar controls go:
						behind another mode, and under a preview that covers it.
					*/}
					{kept.map((id) => {
						const onShow = id === screen && !cover;
						// A new visit is a new sheet, so the screen in it is built again.
						return (
							<ScreenSheet
								key={`${id}:${visits[id] ?? 0}`}
								id={id}
								shown={onShow}
								laying={laying === id}
								slots={slots}
								onHost={holdHost}
							/>
						);
					})}

					{cover ? (
						<main ref={setCoverHost} key={`cover:${cover.visit}`} data-shown="" className={`${SHEET} ${ON_SHOW}`}>
							<DocumentCover documentId={cover.documentId} intent={cover.intent} label={cover.label} onReturn={returnFromCover} />
						</main>
					) : null}
				</div>
				<StatusBar agentPending={agentPending} onOpenAgent={() => navigate("agent")} />

				<DocumentDropLayer />
				<AgentNotices />

				{paletteOpen ? (
					<CommandPalette
						onClose={() => setPaletteOpen(false)}
						onNavigate={navigate}
						onNew={startNew}
						onSettings={() => void window.juno.window.openSettings()}
						onLock={lock.configured ? () => void window.juno.lock.lock() : null}
						onHelp={() => setHelpOpen(true)}
					/>
				) : null}
				{helpOpen ? <ShortcutsDialog onClose={() => setHelpOpen(false)} /> : null}

				{walkthroughOpen ? <Walkthrough onNavigate={navigate} onClose={onWalkthroughClosed} /> : null}
			</div>
			</ContentHostContext.Provider>
		</TitleBarSlotContext.Provider>
	);
}

/** What hiding a screen loses, kept to be put back when it shows again. */
type Left = { scroll: ScrollMark<HTMLElement>[]; focus: HTMLElement | null };
