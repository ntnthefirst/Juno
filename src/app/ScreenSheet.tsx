import { Activity, useCallback, useMemo, useState } from "react";
import { AgentScreen } from "../features/agent/AgentScreen";
import { CalendarScreen } from "../features/calendar/CalendarScreen";
import { ClientsScreen } from "../features/clients/ClientsScreen";
import { FilesScreen } from "../features/files/FilesScreen";
import { MailScreen } from "../features/mail/MailScreen";
import { ProjectsScreen } from "../features/projects/ProjectsScreen";
import { RemindersScreen } from "../features/reminders/RemindersScreen";
import { ContentHostContext } from "../lib/content-host";
import { KEPT_SHEET } from "./kept-sheet";
import type { ScreenId } from "./screens";
import { TitleBarSlotContext, type TitleBarSlots } from "./titlebar-slot-context";

type ScreenSheetProps = {
	id: ScreenId;
	/** Whether this is the screen on show. One that is not is kept, hidden, as it was left. */
	shown: boolean;
	/**
	 * Built a moment ago, behind the screen on show, and not laid out yet. It is
	 * out of sight but not yet skipped, so the browser lays it out once now and
	 * its first visit has nothing left to work out.
	 */
	laying?: boolean;
	/** The title bar's slots. Only the screen on show may draw into them. */
	slots: TitleBarSlots;
	/** Hands the sheet's element to the shell, and null when it goes. */
	onHost: (id: ScreenId, element: HTMLElement | null) => void;
};

/**
 * One screen on its sheet, between the title bar and the status bar. The
 * shell keeps a sheet for every screen that has been opened and hides the
 * ones not on show, so going back to a mode finds it as it was left instead
 * of building it again from nothing.
 *
 * The sheet's own element is outside the `Activity` and the screen is inside
 * it. What React draws inside a hidden `Activity` it draws late, when nothing
 * else is waiting, so a sheet that hid itself from in there stayed on show
 * for a tenth of a second over the one that replaced it.
 */
export function ScreenSheet({ id, shown, laying = false, slots, onHost }: ScreenSheetProps) {
	const [host, setHost] = useState<HTMLElement | null>(null);
	const hold = useCallback(
		(element: HTMLElement | null) => {
			setHost(element);
			onHost(id, element);
		},
		[id, onHost],
	);

	// The same element every time, so showing or hiding the sheet does not draw
	// the screen again: a list of five hundred rows would hold the switch up.
	const screen = useMemo(() => screenOf(id), [id]);

	return (
		// `data-shown` is how anything outside tells the sheet on show from the ones kept under it.
		<main
			ref={hold}
			data-screen={id}
			data-shown={shown ? "" : undefined}
			data-laying={laying && !shown ? "" : undefined}
			className={`${id === "mail" ? BARE_SHEET : SHEET} ${shown ? ON_SHOW : laying ? UNSEEN : KEPT}`}
		>
			<Activity mode={shown ? "visible" : "hidden"}>
				<TitleBarSlotContext.Provider value={shown ? slots : NO_SLOTS}>
					<ContentHostContext.Provider value={host}>
						{/* The element React would hide. It has no box of its own, and it stays laid out (kept-sheet.ts). */}
						<div style={KEPT_SHEET} className="contents">
							{screen}
						</div>
					</ContentHostContext.Provider>
				</TitleBarSlotContext.Provider>
			</Activity>
		</main>
	);
}

function screenOf(id: ScreenId) {
	if (id === "clients") return <ClientsScreen />;
	if (id === "projects") return <ProjectsScreen />;
	if (id === "reminders") return <RemindersScreen />;
	if (id === "mail") return <MailScreen />;
	if (id === "calendar") return <CalendarScreen />;
	if (id === "files") return <FilesScreen />;
	return <AgentScreen />;
}

/**
 * The sheet a screen is drawn on. Every sheet fills the same box, one over the
 * other, so one that is kept has the size it will be shown at.
 */
export const SHEET = "absolute inset-0 mx-2 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)]";
/**
 * Mail draws its own sheet: its folders sit on the page colour beside it, as
 * a sidebar of its own, and only the list and the conversation are on the sheet.
 */
const BARE_SHEET = "absolute inset-0 mr-2 overflow-hidden";
/** The sheet on show is over the ones kept under it, and fades in each time it shows. */
export const ON_SHOW = "z-[1] animate-screen";
/** Out of sight, and nothing else: the browser still lays it out. */
const UNSEEN = "opacity-0";
/**
 * Kept: out of sight, and skipped by the browser until it shows again, with
 * its layout as it was (see `kept-sheet.ts`). Opacity hides the sheet's own
 * box, which `content-visibility` does not.
 */
const KEPT = "opacity-0 [content-visibility:hidden]";

/** What a screen that is not on show may draw into the title bar: nothing. */
const NO_SLOTS: TitleBarSlots = { lead: null, left: null, right: null, overflow: null, hideNew: () => () => undefined };
