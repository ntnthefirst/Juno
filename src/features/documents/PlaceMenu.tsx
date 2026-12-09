import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Avatar } from "../../components/Avatar";
import { Icon } from "../../components/Icon";
import type { DocumentOwnerChoice } from "./DocumentOwnerFields";
import { placeNames, type Places } from "./use-places";

type PlaceMenuProps = {
	at: { x: number; y: number };
	value: DocumentOwnerChoice;
	places: Places;
	onChange: (next: DocumentOwnerChoice) => void;
	onClose: () => void;
	extra?: (close: () => void) => ReactNode;
};

const WIDTH = 320;

const ROW =
	"flex h-[36px] w-full items-center gap-2.5 rounded-[var(--radius-md)] px-2.5 text-left text-base transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--focus)] disabled:opacity-50";

/** Where an avatar would be, for "No client": a dashed square of the same size. */
const EMPTY_MARK = (
	<span aria-hidden className="inline-flex h-5 w-5 flex-none rounded-[var(--radius-md)] border border-dashed border-[var(--line-strong)]" />
);

/**
 * The menu under a PlacePicker: the client and the project, each opening a
 * list to choose from, and the caller's own rows under them. Escape in a list
 * goes back to the place, and a second one closes.
 */
export function PlaceMenu({ at, value, places, onChange, onClose, extra }: PlaceMenuProps) {
	const surface = useRef<HTMLDivElement>(null);
	const [page, setPage] = useState<"place" | "client" | "project">("place");
	const [filter, setFilter] = useState("");
	const left = Math.max(8, Math.min(at.x - WIDTH, window.innerWidth - 8 - WIDTH));
	const names = placeNames(places, { clientId: value.clientId || null, projectId: value.projectId || null });

	useEffect(() => {
		const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		surface.current?.focus({ preventScroll: true });
		return () => {
			if (opener?.isConnected) opener.focus({ preventScroll: true });
		};
	}, []);

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent) {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				// A list goes back to the place first, so a second Escape is what closes.
				if (page !== "place") {
					setPage("place");
					setFilter("");
					surface.current?.focus({ preventScroll: true });
				} else onClose();
			} else if (event.key === "Tab" && !surface.current?.contains(document.activeElement)) {
				onClose();
			}
		}
		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [onClose, page]);

	function choose(next: DocumentOwnerChoice) {
		onChange(next);
		setPage("place");
		setFilter("");
	}

	function chooseClient(clientId: string) {
		// A project of another client cannot stay chosen under this one.
		const project = places.projects.find((row) => row.id === value.projectId);
		const keep = project && (!clientId || project.clientId === clientId);
		choose({ clientId, projectId: keep ? value.projectId : "" });
	}

	function chooseProject(projectId: string) {
		const project = places.projects.find((row) => row.id === projectId);
		choose({ clientId: project?.clientId ?? value.clientId, projectId });
	}

	const needle = filter.trim().toLowerCase();
	const list =
		page === "client"
			? places.clients.map((row) => ({ id: row.id, name: row.name }))
			: (value.clientId ? places.projects.filter((row) => row.clientId === value.clientId) : places.projects).map((row) => ({
					id: row.id,
					name: row.name,
				}));
	const shown = needle ? list.filter((row) => row.name.toLowerCase().includes(needle)) : list;
	const chosen = page === "client" ? value.clientId : value.projectId;

	return createPortal(
		<>
			<div
				data-popover-root
				className="fixed inset-0 z-[60]"
				onMouseDown={(event) => {
					event.preventDefault();
					event.stopPropagation();
					onClose();
				}}
			/>
			<div
				ref={surface}
				role="dialog"
				aria-label="Where to keep it"
				tabIndex={-1}
				className="animate-scale fixed z-[61] flex max-h-[min(480px,calc(100vh-80px))] flex-col rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] p-1.5 focus:outline-none"
				// It grows from the corner under the button it hangs from.
				style={{ left, top: at.y, width: WIDTH, boxShadow: "var(--shadow-popover)", transformOrigin: "top right" }}
			>
				{page === "place" ? (
					<div key="place" className="animate-fade min-h-0 overflow-y-auto">
						<p className="px-2.5 pt-1.5 pb-1 text-overline uppercase text-[var(--ink-muted)]">Keep in documents of</p>
						<button type="button" className={ROW} onClick={() => setPage("client")}>
							{names.client ? <Avatar name={names.client} size={20} shape="square" /> : EMPTY_MARK}
							<span className="min-w-0 flex-1 truncate">{names.client ?? "No client"}</span>
							<span className="text-sm text-[var(--ink-muted)]">Client</span>
							<Icon name="chevron-right" size={16} />
						</button>
						<button type="button" className={ROW} onClick={() => setPage("project")}>
							{names.project ? <Avatar name={names.project} size={20} shape="square" /> : EMPTY_MARK}
							<span className="min-w-0 flex-1 truncate">{names.project ?? "No project"}</span>
							<span className="text-sm text-[var(--ink-muted)]">Project</span>
							<Icon name="chevron-right" size={16} />
						</button>
						{extra ? (
							<>
								<div aria-hidden className="mx-1 my-1.5 h-px bg-[var(--line)]" />
								{extra(onClose)}
							</>
						) : null}
					</div>
				) : (
					<div key={page} className="animate-push flex min-h-0 flex-1 flex-col">
						<div className="flex items-center gap-1 pb-1">
							<button
								type="button"
								aria-label="Back"
								onClick={() => {
									setPage("place");
									setFilter("");
								}}
								className="inline-flex h-[32px] w-[32px] flex-none items-center justify-center rounded-[var(--radius-md)] text-[var(--ink-muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
							>
								<Icon name="chevron-left" size={16} />
							</button>
							<input
								// The list is what this page is for, so typing starts at once.
								autoFocus
								value={filter}
								onChange={(event) => setFilter(event.target.value)}
								placeholder={page === "client" ? "Find a client" : "Find a project"}
								aria-label={page === "client" ? "Find a client" : "Find a project"}
								className="h-[32px] min-w-0 flex-1 rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--surface)] px-2.5 text-base placeholder:text-[var(--ink-muted)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--focus)]"
							/>
						</div>
						<ul className="min-h-0 flex-1 overflow-y-auto">
							{needle ? null : (
								<li>
									<button
										type="button"
										className={ROW}
										onClick={() => (page === "client" ? chooseClient("") : choose({ clientId: value.clientId, projectId: "" }))}
									>
										{EMPTY_MARK}
										<span className="min-w-0 flex-1 truncate">{page === "client" ? "No client" : "No project"}</span>
										{chosen ? null : <Icon name="check" size={16} />}
									</button>
								</li>
							)}
							{shown.map((row) => (
								<li key={row.id}>
									<button
										type="button"
										className={ROW}
										onClick={() => (page === "client" ? chooseClient(row.id) : chooseProject(row.id))}
									>
										<Avatar name={row.name} size={20} shape="square" />
										<span className="min-w-0 flex-1 truncate">{row.name}</span>
										{row.id === chosen ? <Icon name="check" size={16} /> : null}
									</button>
								</li>
							))}
							{shown.length === 0 && needle ? (
								<li className="px-2.5 py-2 text-sm text-[var(--ink-muted)]">
									{page === "client" ? "No client by that name." : "No project by that name."}
								</li>
							) : null}
						</ul>
					</div>
				)}
			</div>
		</>,
		document.body,
	);
}
