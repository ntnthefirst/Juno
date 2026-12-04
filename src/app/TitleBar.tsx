import { useLayoutEffect, useRef, useState, type Ref } from "react";
import { ContextMenu, type MenuItem } from "../components/Menu";
import { Icon, type IconName } from "../components/Icon";
import { Tooltip } from "../components/Tooltip";
import { overlayGutter } from "../lib/platform";
import { COMBOS, formatCombo } from "../lib/shortcuts";
import { useWindowWidth } from "../lib/use-window-width";
import type { ScreenAction } from "../lib/screen-actions";
import { ModeSwitcher } from "./ModeSwitcher";
import { RecentMenu } from "./RecentMenu";
import { RemindersMenu } from "./RemindersMenu";
import { NEW_AT_RIGHT, NEW_MENU, NEW_MENUS, NEW_ON, NEW_OWN_ICON, isMode, type ModeId, type NewMenuEntry, type ScreenId } from "./screens";

type TitleBarProps = {
	/** The mode lit in the switcher: the screen on show, or the last mode for a screen that is not one. */
	mode: ModeId;
	onMode: (mode: ModeId) => void;
	/**
	 * Where back goes, when a record is open over its list: the name of that list
	 * and the way there. Null at the top of a screen, where there is nowhere to go.
	 */
	back: { label: string; onSelect: () => void } | null;
	/** The record's name while one is open, or the name of a screen that is not a mode. */
	title: string;
	/** The screen on show, which decides what New offers. */
	screen: ScreenId;
	onOpenPalette: () => void;
	recentOpen: boolean;
	onRecentOpenChange: (open: boolean) => void;
	/** The bell. It lists what is due soon, and the foot of that list opens the Reminders screen. */
	remindersActive: boolean;
	onOpenReminders: () => void;
	/** Asks the screen that owns a record to open its new-record form. */
	onNew: (screen: ScreenId, action?: ScreenAction) => void;
	/** Where a screen draws the button for its own side column, before the modes (TitleBarSlot side="lead"). */
	leadSlotRef: (element: HTMLDivElement | null) => void;
	/** Where a screen draws its own controls beside the way back (TitleBarSlot). */
	slotRef: (element: HTMLDivElement | null) => void;
	/** Where a screen draws its own actions before search (TitleBarSlot side="right"). */
	rightSlotRef: (element: HTMLDivElement | null) => void;
	/** Where a record draws its "..." menu, after New (TitleBarSlot side="overflow"). */
	overflowSlotRef: (element: HTMLDivElement | null) => void;
	/**
	 * A screen has put its own ways to start something where it shows them and
	 * asked for New to go (TitleBarSlot `replacesNew`), so the bar leaves it out.
	 */
	newHidden?: boolean;
};

type TitleButtonProps = {
	icon: IconName;
	label: string;
	keys?: string[];
	active?: boolean;
	expanded?: boolean;
	onClick: () => void;
	buttonRef?: Ref<HTMLButtonElement>;
};

function TitleButton({ icon, label, keys, active = false, expanded, onClick, buttonRef }: TitleButtonProps) {
	return (
		<Tooltip label={label} keys={keys} side="bottom" className="no-drag flex">
			<button
				ref={buttonRef}
				type="button"
				onClick={onClick}
				aria-label={label}
				aria-haspopup={expanded === undefined ? undefined : "menu"}
				aria-expanded={expanded}
				aria-current={active ? "page" : undefined}
				className={[
					"flex h-8 w-8 flex-none items-center justify-center rounded-[var(--radius-md)] transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] active:scale-90",
					active || expanded
						? "text-[var(--accent)]"
						: "text-[var(--ink-muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)]",
				].join(" ")}
			>
				<Icon name={icon} size={18} />
			</button>
		</Tooltip>
	);
}

/**
 * The window's own title bar, in the page colour with no rule under it. It is
 * the drag region, and the operating system draws the close, minimise and
 * maximise buttons on top of it (main/windows/chrome.ts), so the gutters in
 * `overlayGutter` stay empty for them.
 *
 * Left to right (decision 92): the button for the screen's side column where
 * it has one, the modes, then while a record is open the way
 * back, a slash and its name, and whatever the screen puts beside them. At the
 * right are the screen's own actions, Search, the bell, New for the mode and
 * the record's "...". Recent has no button of its own: Ctrl E opens it under
 * Search. Settings, sync, the timer and the agent are in the status bar.
 *
 * Everything here is inside the drag region except the controls, which opt out
 * with `no-drag`. A button inside a drag region does not receive clicks.
 */
export function TitleBar({
	mode,
	onMode,
	back,
	title,
	screen,
	onOpenPalette,
	recentOpen,
	onRecentOpenChange,
	remindersActive,
	onOpenReminders,
	onNew,
	leadSlotRef,
	slotRef,
	rightSlotRef,
	overflowSlotRef,
	newHidden = false,
}: TitleBarProps) {
	const width = useWindowWidth();
	const searchButton = useRef<HTMLButtonElement>(null);
	const remindersButton = useRef<HTMLButtonElement>(null);
	const newButton = useRef<HTMLButtonElement>(null);
	const [recentAt, setRecentAt] = useState<{ x: number; y: number } | null>(null);
	const [newAt, setNewAt] = useState<{ x: number; y: number } | null>(null);
	const [remindersAt, setRemindersAt] = useState<{ x: number; y: number } | null>(null);

	function toggleReminders() {
		if (remindersAt) return setRemindersAt(null);
		const box = remindersButton.current?.getBoundingClientRect();
		if (box) setRemindersAt({ x: box.right - 340, y: box.bottom + 4 });
	}

	// Measured when the menu opens. Recent hangs under Search, which is where it is looked for.
	useLayoutEffect(() => {
		if (!recentOpen) return;
		const box = searchButton.current?.getBoundingClientRect();
		if (box) setRecentAt({ x: box.right - 360, y: box.bottom + 4 });
	}, [recentOpen]);

	const here = NEW_ON[screen];
	// New makes the screen's one kind of record at once; a screen that starts
	// several things has a menu of its own, and anywhere else New opens the whole menu.
	const ownMenu = NEW_MENUS[screen];
	const newDirect = !ownMenu && here !== undefined && NEW_AT_RIGHT.includes(screen) ? here : null;
	const newLabel = here?.label ?? "New";

	// What Ctrl N makes carries that shortcut. When the whole list has no entry
	// for it (a reminder, a page) the screen's own goes at the top.
	const own: NewMenuEntry[] =
		here && !NEW_MENU.some((entry) => entry.label === here.label)
			? [{ screen: here.screen, label: here.label, icon: NEW_OWN_ICON[here.label] ?? "add" }]
			: [];
	const entries = ownMenu ?? [...own, ...NEW_MENU];
	const newItems: MenuItem[] = entries.map((entry, index) => ({
		id: entry.label,
		label: entry.label,
		icon: entry.icon,
		description: entry.description,
		separatorBefore: entry.separatorBefore,
		// The first entry is the one Ctrl N makes.
		hint: index === 0 && entry.screen === here?.screen ? formatCombo(COMBOS.newItem).join(" ") : undefined,
		onSelect: () => onNew(entry.screen, entry.action),
	}));

	function openNewMenu() {
		const box = newButton.current?.getBoundingClientRect();
		if (box) setNewAt({ x: box.right, y: box.bottom + 4 });
	}

	const showTitle = Boolean(title) && (back !== null || !isMode(screen));
	const compactNew = width === "tiny";

	return (
		<header
			className="drag-region flex flex-none items-center gap-2 bg-[var(--paper)]"
			style={{
				height: "var(--titlebar-height)",
				paddingLeft: overlayGutter.left,
				paddingRight: overlayGutter.right,
			}}
		>
			<div className="flex min-w-0 flex-1 items-center gap-1">
				<div ref={leadSlotRef} className="flex flex-none items-center empty:hidden" />
				<ModeSwitcher current={mode} onPage={isMode(screen)} onSelect={onMode} />

				{back ? (
					<Tooltip label="Back" keys={formatCombo(COMBOS.back)} side="bottom" className="no-drag ml-1 flex min-w-0 flex-none">
						<button
							type="button"
							onClick={back.onSelect}
							className="animate-fade inline-flex h-7 min-w-0 max-w-[200px] items-center gap-1 rounded-[var(--radius-md)] pr-2 pl-1 text-base text-[var(--ink-muted)] transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] hover:text-[var(--ink)] active:scale-[0.97]"
						>
							<Icon name="chevron-left" size={16} className="flex-none" />
							<span className="truncate">{back.label}</span>
						</button>
					</Tooltip>
				) : null}
				{back && showTitle ? (
					<span aria-hidden className="flex-none text-base text-[var(--ink-faint)]">
						/
					</span>
				) : null}
				{showTitle ? (
					<h1 className="animate-fade min-w-0 truncate px-1.5 text-base font-[var(--weight-semibold)] text-[var(--ink)]">{title}</h1>
				) : null}
				<div ref={slotRef} className="flex min-w-0 items-center" />
			</div>

			<nav aria-label="Window" className="flex flex-none items-center justify-end gap-1">
				<div ref={rightSlotRef} className="flex min-w-0 items-center" />
				<TitleButton
					icon="search"
					label="Search"
					keys={formatCombo(COMBOS.palette)}
					buttonRef={searchButton}
					onClick={onOpenPalette}
				/>
				<TitleButton
					icon="reminders"
					label="Reminders"
					keys={formatCombo(COMBOS.reminders)}
					active={remindersActive}
					expanded={remindersAt !== null}
					buttonRef={remindersButton}
					onClick={toggleReminders}
				/>
				{newHidden ? null : (
					<Tooltip label={newDirect ? newDirect.label : newLabel} keys={formatCombo(COMBOS.newItem)} side="bottom" className="no-drag ml-1 flex">
						<button
							ref={newButton}
							type="button"
							data-new
							onClick={newDirect ? () => onNew(newDirect.screen) : openNewMenu}
							aria-label={newLabel}
							aria-haspopup={newDirect ? undefined : "menu"}
							aria-expanded={newDirect ? undefined : newAt !== null}
							className={[
								"inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] text-dense font-[var(--weight-medium)] whitespace-nowrap text-[var(--accent-ink)]",
								"transition-[background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--accent-hover)] active:scale-[0.97]",
								compactNew ? "w-8 justify-center" : "px-3",
							].join(" ")}
						>
							<Icon name="add" size={14} />
							{compactNew ? null : newLabel}
						</button>
					</Tooltip>
				)}
				<div ref={overflowSlotRef} className="flex min-w-0 items-center" />
			</nav>

			{recentOpen && recentAt ? <RecentMenu at={recentAt} onClose={() => onRecentOpenChange(false)} /> : null}
			{remindersAt ? (
				<RemindersMenu at={remindersAt} onClose={() => setRemindersAt(null)} onOpenScreen={onOpenReminders} />
			) : null}
			{newAt ? (
				<ContextMenu at={newAt} items={newItems} onClose={() => setNewAt(null)} ariaLabel={newLabel} anchor="top-right" minWidth={ownMenu === NEW_MENUS.mail ? 280 : undefined} />
			) : null}
		</header>
	);
}
