import { useEffect, useState, type DragEvent } from "react";
import { Icon, type IconName } from "../components/Icon";
import { Toast } from "../components/Toast";
import { Tooltip } from "../components/Tooltip";
import { isOwnDrag } from "../lib/document-drag";
import { messageOf } from "../lib/errors";
import { announceRecordsChanged } from "../lib/new-record";
import { announceDocumentsChanged } from "../lib/pdf-drop";
import { COMBOS, SCREEN_COMBOS, formatCombo } from "../lib/shortcuts";
import { DropFlyout, type DropTarget } from "./DropFlyout";
import { carriedBy, dropMessage, type Carried, type DropPayload, type DropPlace } from "./rail-drop";
import { SIDEBAR_TOP, type ScreenId } from "./screens";

type SidebarProps = {
	/** The entry to light. A screen without an entry of its own lights the one it belongs to. */
	current: ScreenId;
	onNavigate: (id: ScreenId) => void;
	onOpenSettings: () => void;
};

/** The rail entries a conversation or a document can be dropped on, and what each files under. */
const DROP_PLACES: Partial<Record<ScreenId, DropPlace>> = { clients: "client", projects: "project" };

/** A drag repeats `dragover` while it is over the window, so silence this long means it ended or left. */
const DRAG_GONE_MS = 300;
/** How long the pointer may be off the rail and the list before the list closes. */
const LEAVE_MS = 400;

/**
 * A rail of icons, always, sized as the screen frames draw it: a 56px strip
 * on the paper colour with no rule, 40 by 36px entries and 18px icons. It
 * never opens: the names are in the tooltips. An entry is soft at rest, firmer
 * under the pointer, and the page you are on is a grey tile with an iris
 * icon. The ring a keyboard user needs is the global `:focus-visible` rule.
 *
 * While a conversation or a document is dragged, Clients and Projects are
 * where it can go (decision 90): resting on one opens the list beside the
 * rail, and letting go on a row files it there without leaving the screen.
 *
 * The agent is not here. It is about Juno rather than a place the work
 * happens, so it sits in the title bar beside the window's own buttons.
 */
export function Sidebar({ current, onNavigate, onOpenSettings }: SidebarProps) {
	const [carried, setCarried] = useState<Carried | null>(null);
	const [open, setOpen] = useState<{ place: DropPlace; top: number } | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	useEffect(() => {
		let gone: number | undefined;
		let leaving: number | undefined;
		const end = () => {
			window.clearTimeout(gone);
			window.clearTimeout(leaving);
			leaving = undefined;
			setCarried(null);
			setOpen(null);
		};
		const over = (event: globalThis.DragEvent) => {
			const kind = carriedBy(Array.from(event.dataTransfer?.types ?? []), isOwnDrag());
			if (!kind) return;
			setCarried(kind);
			window.clearTimeout(gone);
			gone = window.setTimeout(end, DRAG_GONE_MS);
			const target = event.target instanceof Element ? event.target : null;
			if (target?.closest("[data-sidebar], [data-drop-list]")) {
				window.clearTimeout(leaving);
				leaving = undefined;
			} else if (leaving === undefined) {
				leaving = window.setTimeout(() => {
					leaving = undefined;
					setOpen(null);
				}, LEAVE_MS);
			}
		};
		window.addEventListener("dragover", over);
		window.addEventListener("drop", end);
		window.addEventListener("dragend", end);
		return () => {
			window.removeEventListener("dragover", over);
			window.removeEventListener("drop", end);
			window.removeEventListener("dragend", end);
			window.clearTimeout(gone);
			window.clearTimeout(leaving);
		};
	}, []);

	function arm(place: DropPlace, event: DragEvent<HTMLButtonElement>) {
		const top = event.currentTarget.getBoundingClientRect().top;
		setOpen((now) => (now?.place === place ? now : { place, top }));
	}

	async function fileUnder(place: DropPlace, target: DropTarget, payload: DropPayload) {
		setCarried(null);
		setOpen(null);
		try {
			if (payload.kind === "threads") {
				for (const id of payload.ids) {
					if (place === "client") await window.juno.mail.threads.linkClient(id, target.id);
					else await window.juno.mail.threads.linkProject(id, target.id);
				}
				announceRecordsChanged();
			} else {
				const input = place === "client" ? { clientId: target.id, projectId: null } : { clientId: target.clientId, projectId: target.id };
				if (payload.ids.length === 1) await window.juno.documents.move(payload.ids[0]!, input);
				else await window.juno.documents.moveMany(payload.ids, input);
				announceDocumentsChanged();
			}
			setNotice(dropMessage(payload.kind, payload.ids.length, target.name));
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	return (
		<>
			<nav
				aria-label="Sections"
				data-sidebar
				style={{ width: "var(--sidebar-rail-width)" }}
				className="flex flex-none flex-col items-center gap-1 bg-[var(--paper)] px-2 pt-2 pb-3"
			>
				<div className="flex min-h-0 w-full flex-1 flex-col items-center gap-0.5">
					{SIDEBAR_TOP.map((item) => {
						const place = carried ? DROP_PLACES[item.id] : undefined;
						return (
							<NavButton
								key={item.id}
								navId={item.id}
								icon={item.icon}
								label={item.label}
								active={item.id === current}
								combo={SCREEN_COMBOS[item.id]}
								onClick={() => onNavigate(item.id)}
								drop={place ? { place, lit: open?.place === place, onDragOver: (event) => arm(place, event) } : undefined}
							/>
						);
					})}
				</div>

				<div className="flex w-full flex-none flex-col items-center">
					<NavButton
						navId="settings"
						icon="settings"
						label="Settings"
						active={false}
						combo={COMBOS.settings}
						onClick={onOpenSettings}
					/>
				</div>
			</nav>
			{open && carried ? (
				<DropFlyout
					key={open.place}
					place={open.place}
					carried={carried}
					anchorTop={open.top}
					onDrop={(target, payload) => void fileUnder(open.place, target, payload)}
				/>
			) : null}
			{notice ? <Toast message={notice} onDismiss={() => setNotice(null)} /> : null}
		</>
	);
}

type NavButtonProps = {
	/**
	 * A stable hook for the smoke run and the walkthrough. The rail renders no
	 * text, so neither can match on a label.
	 */
	navId: string;
	icon: IconName;
	label: string;
	active: boolean;
	/** The shortcut, drawn in the tooltip. */
	combo?: string | undefined;
	onClick: () => void;
	/** Set while something that can be filed here is being dragged. `lit` is the entry whose list is open. */
	drop?: { place: DropPlace; lit: boolean; onDragOver: (event: DragEvent<HTMLButtonElement>) => void } | undefined;
};

function NavButton({ navId, icon, label, active, combo, onClick, drop }: NavButtonProps) {
	const ring = drop
		? drop.lit
			? "ring-1 ring-inset ring-[var(--accent)] text-[var(--accent)]"
			: "ring-1 ring-inset ring-[var(--line-strong)]"
		: "";
	return (
		<Tooltip label={label} keys={combo ? formatCombo(combo) : undefined} className="flex">
			<button
				type="button"
				data-nav={navId}
				data-drop-place={drop?.place}
				aria-current={active ? "page" : undefined}
				aria-label={label}
				onClick={onClick}
				onDragEnter={drop?.onDragOver}
				onDragOver={drop?.onDragOver}
				className={[
					"relative flex h-9 w-10 items-center justify-center rounded-[var(--radius-md)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)]",
					active ? "bg-[var(--hover)] text-[var(--accent)]" : drop?.lit ? "" : "text-[var(--ink-faint)] hover:text-[var(--ink)]",
					ring,
				].join(" ")}
			>
				<Icon name={icon} size={18} strokeWidth={1.75} />
			</button>
		</Tooltip>
	);
}
