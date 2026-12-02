import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MailFolder } from "@shared/types";
import { Icon, type IconName } from "../../components/Icon";
import { listAllClients } from "../../lib/list-all-clients";
import { useLoaded } from "../../lib/use-loaded";
import { buildFolderTree, flattenTree, SPECIAL_ICONS, SPECIAL_LABELS, specialFolders } from "./folder-tree";

export type FileUnderTarget = { kind: "client" | "project"; id: string; name: string };

type MoveToPickerProps = {
	/** How many conversations are being moved. */
	count: number;
	/** The folders of the account they are in. Empty when they span accounts, which leaves only filing. */
	folders: MailFolder[];
	busy: boolean;
	onClose: () => void;
	onMove: (folderId: string) => void;
	onFile: (target: FileUnderTarget) => void;
};

type Row = {
	key: string;
	label: string;
	detail?: string;
	icon: IconName;
	depth: number;
	/** What typing is matched against. */
	words: string;
	run: () => void;
};

/** How many clients and projects are offered before anything is typed. */
const AT_REST = 4;
const MATCHES = 8;

const loadProjects = () => window.juno.projects.list();
const loadClients = () => listAllClients();

/**
 * Where the selected conversations go, found by typing (frame "14 Mail /
 * Selecting, move to"). One list holds both answers: a folder on the mail
 * server, or a client or project to file them under. It is driven from the
 * keyboard the whole way, since it is opened from it as often as not.
 */
export function MoveToPicker({ count, folders, busy, onClose, onMove, onFile }: MoveToPickerProps) {
	const [term, setTerm] = useState("");
	const [active, setActive] = useState(0);
	const clients = useLoaded(loadClients);
	const projects = useLoaded(loadProjects);
	const listId = useId();
	const list = useRef<HTMLDivElement>(null);

	// The focus goes back to where it was, so the keys carry on in the list. Read
	// as the picker is first drawn, before its own field takes the focus.
	const [before] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
	useEffect(() => () => before?.focus({ preventScroll: true }), [before]);

	const needle = term.trim().toLowerCase();
	const sections = useMemo(() => {
		const matches = (row: Row) => needle === "" || row.words.includes(needle);
		const folderRows: Row[] = [
			...specialFolders(folders).map(({ folder, use }) => ({
				key: `folder:${folder.id}`,
				label: SPECIAL_LABELS[use],
				icon: SPECIAL_ICONS[use],
				depth: 0,
				words: `${SPECIAL_LABELS[use]} ${folder.path}`.toLowerCase(),
				run: () => onMove(folder.id),
			})),
			...flattenTree(buildFolderTree(folders)).map(({ node, depth }) => ({
				key: `folder:${node.folder.id}`,
				label: node.label,
				icon: "projects" as const,
				// A match is shown flat: its place in the tree means nothing among the others.
				depth: needle === "" ? depth : 0,
				words: `${node.label} ${node.folder.path}`.toLowerCase(),
				run: () => onMove(node.folder.id),
			})),
		].filter(matches);
		const limit = needle === "" ? AT_REST : MATCHES;
		const clientRows: Row[] = (clients.status === "ready" ? clients.value : [])
			.map((client) => ({
				key: `client:${client.id}`,
				label: client.name,
				icon: "clients" as const,
				depth: 0,
				words: client.name.toLowerCase(),
				run: () => onFile({ kind: "client", id: client.id, name: client.name }),
			}))
			.filter(matches)
			.slice(0, limit);
		const projectRows: Row[] = (projects.status === "ready" ? projects.value : [])
			.map((project) => ({
				key: `project:${project.id}`,
				label: project.name,
				...(project.clientName ? { detail: project.clientName } : {}),
				icon: "projects" as const,
				depth: 0,
				words: `${project.name} ${project.clientName ?? ""}`.toLowerCase(),
				run: () => onFile({ kind: "project", id: project.id, name: project.name }),
			}))
			.filter(matches)
			.slice(0, limit);
		return [
			{ title: "Folders", rows: folderRows },
			{ title: "File under", rows: [...clientRows, ...projectRows] },
		].filter((section) => section.rows.length > 0);
	}, [folders, clients, projects, needle, onMove, onFile]);

	const flat = useMemo(() => sections.flatMap((section) => section.rows), [sections]);
	const indexOf = useMemo(() => new Map(flat.map((row, index) => [row.key, index])), [flat]);
	const at = Math.min(active, Math.max(0, flat.length - 1));

	useEffect(() => {
		list.current?.querySelector<HTMLElement>(`[data-index="${at}"]`)?.scrollIntoView({ block: "nearest" });
	}, [at]);

	function onKeyDown(event: React.KeyboardEvent) {
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			if (!busy) onClose();
		} else if (event.key === "ArrowDown") {
			event.preventDefault();
			setActive(Math.min(at + 1, flat.length - 1));
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			setActive(Math.max(at - 1, 0));
		} else if (event.key === "Enter") {
			event.preventDefault();
			if (!busy) flat[at]?.run();
		}
	}

	const what = count === 1 ? "1 conversation" : `${count} conversations`;

	return createPortal(
		<div
			className="animate-fade fixed inset-0 z-[80] flex items-start justify-center bg-[var(--ink)]/25 px-6 pt-[13vh]"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget && !busy) onClose();
			}}
		>
			<div
				role="dialog"
				aria-modal="true"
				aria-label={`Move ${what}`}
				onKeyDown={onKeyDown}
				className="animate-scale flex max-h-[min(520px,70vh)] w-[min(480px,100%)] flex-col overflow-hidden rounded-[var(--radius-xl)] border border-[var(--line)] bg-[var(--surface)] shadow-[var(--shadow-modal)]"
			>
				<div className="flex flex-none items-center gap-3 border-b border-[var(--line)] px-4 py-3">
					<Icon name="move-right" size={16} className="flex-none text-[var(--ink-muted)]" />
					<input
						autoFocus
						value={term}
						onChange={(event) => {
							setTerm(event.target.value);
							setActive(0);
						}}
						placeholder={`Move ${what} to`}
						aria-label={`Move ${what} to`}
						role="combobox"
						aria-expanded="true"
						aria-controls={listId}
						aria-activedescendant={flat[at] ? `${listId}-${at}` : undefined}
						className="min-w-0 flex-1 bg-transparent text-lg text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)]"
					/>
				</div>
				<div ref={list} id={listId} role="listbox" aria-label="Where to" className="min-h-0 flex-1 overflow-y-auto p-2">
					{flat.length === 0 ? (
						<p className="px-3 py-8 text-center text-dense text-[var(--ink-muted)]">
							{needle === "" ? "No folders yet. Sync this account to list them." : "Nothing matches that."}
						</p>
					) : (
						sections.map((section) => (
							<div key={section.title}>
								<p className="px-3 pt-2.5 pb-1 text-overline text-[var(--ink-muted)] uppercase first:pt-1">{section.title}</p>
								{section.rows.map((row) => {
									const mine = indexOf.get(row.key) ?? 0;
									const isActive = mine === at;
									return (
										<button
											key={row.key}
											id={`${listId}-${mine}`}
											type="button"
											role="option"
											aria-selected={isActive}
											data-index={mine}
											disabled={busy}
											tabIndex={-1}
											onMouseMove={() => setActive(mine)}
											onClick={row.run}
											style={{ paddingLeft: `calc(var(--space-3) + var(--space-3) * ${row.depth})` }}
											className={[
												"flex h-[var(--row-height)] w-full items-center gap-2.5 rounded-[var(--radius-md)] pr-3 text-left text-base disabled:opacity-50",
												isActive ? "bg-[var(--accent-soft)]" : "",
											].join(" ")}
										>
											<Icon name={row.icon} size={15} className={`flex-none ${isActive ? "text-[var(--accent)]" : "text-[var(--ink-muted)]"}`} />
											{row.detail ? (
												<span className="min-w-0 truncate">
													<span className="text-[var(--ink-muted)]">{row.detail} › </span>
													{row.label}
												</span>
											) : (
												<span className="min-w-0 truncate">{row.label}</span>
											)}
										</button>
									);
								})}
							</div>
						))
					)}
				</div>
				<div className="flex flex-none items-center gap-4 bg-[var(--sunken)] px-4 py-2.5 text-sm text-[var(--ink-muted)]">
					<span>
						<span className="font-mono text-micro">↑↓</span> to choose
					</span>
					<span>
						<span className="font-mono text-micro">Enter</span> to move
					</span>
					<span>
						<span className="font-mono text-micro">Esc</span> to cancel
					</span>
				</div>
			</div>
		</div>,
		document.body,
	);
}
