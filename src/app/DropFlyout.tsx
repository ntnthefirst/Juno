import { useEffect, useRef, useState } from "react";
import { Avatar } from "../components/Avatar";
import { edgeScroll } from "../lib/band-select";
import { ownDrop } from "../lib/document-drag";
import { listAllClients } from "../lib/list-all-clients";
import { dropHeading, readDrop, type Carried, type DropPayload, type DropPlace } from "./rail-drop";

export type DropTarget = {
	id: string;
	name: string;
	/** A project's client, which a document moved onto the project is kept under too. Null for a client. */
	clientId: string | null;
};

type DropFlyoutProps = {
	place: DropPlace;
	carried: Carried;
	/** The corner under the mode it hangs from, in the window's coordinates. */
	anchor: { x: number; y: number };
	onDrop: (target: DropTarget, payload: DropPayload) => void;
};

/** The list's own height cap, so a long one scrolls instead of running off the window. */
const LIST_MAX = 360;
const MARGIN = 12;
const WIDTH = 280;

type Load = { status: "loading" } | { status: "ready"; targets: DropTarget[] } | { status: "error" };

/** Clients or projects, the ones touched last first, since that is where mail and files usually go. */
async function readTargets(place: DropPlace): Promise<DropTarget[]> {
	if (place === "client") {
		const clients = await listAllClients();
		return [...clients]
			.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt) || a.name.localeCompare(b.name))
			.map((client) => ({ id: client.id, name: client.name, clientId: null }));
	}
	const projects = await window.juno.projects.list();
	return [...projects]
		.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name))
		.map((project) => ({ id: project.id, name: project.name, clientId: project.clientId }));
}

/**
 * The list under Clients or Projects that a dragged conversation or document is let go
 * of on (decision 90, frame "14 Mail / Dragging onto a client"). It opens
 * while the drag rests on Clients or Projects and stays while the pointer is
 * over it. The row under the pointer is the one it goes to, and the list
 * scrolls when the pointer rests at its top or bottom edge.
 */
export function DropFlyout({ place, carried, anchor, onDrop }: DropFlyoutProps) {
	const [load, setLoad] = useState<Load>({ status: "loading" });
	const [over, setOver] = useState<string | null>(null);
	const scroller = useRef<HTMLUListElement>(null);

	// The modes key this by place, so another place is a fresh list and nothing here is reset.
	useEffect(() => {
		let cancelled = false;
		readTargets(place)
			.then((targets) => {
				if (!cancelled) setLoad({ status: "ready", targets });
			})
			.catch(() => {
				if (!cancelled) setLoad({ status: "error" });
			});
		return () => {
			cancelled = true;
		};
	}, [place]);

	// Kept on screen: it hangs under the mode and moves in from the edge of a narrow window.
	const top = Math.max(MARGIN, Math.min(anchor.y, window.innerHeight - LIST_MAX - 56 - MARGIN));
	const left = Math.max(MARGIN, Math.min(anchor.x, window.innerWidth - WIDTH - MARGIN));
	const noun = place === "client" ? "clients" : "projects";

	function scrollAtEdge(pointerY: number) {
		const list = scroller.current;
		if (!list) return;
		const box = list.getBoundingClientRect();
		const by = edgeScroll(pointerY, box.top, box.bottom);
		if (by !== 0) list.scrollTop += by;
	}

	return (
		<div
			data-drop-list={place}
			role="group"
			aria-label={dropHeading(place)}
			style={{ top, left, width: WIDTH }}
			className="animate-scale fixed z-50 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] shadow-[var(--shadow-popover)]"
			onDragOver={(event) => scrollAtEdge(event.clientY)}
			onDragLeave={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
			}}
		>
			<p className="border-b border-[var(--line)] px-3 py-2 text-overline uppercase text-[var(--ink-muted)]">
				{dropHeading(place)}
			</p>
			{load.status === "loading" ? (
				<p className="px-3 py-3 text-dense text-[var(--ink-muted)]">Reading {noun}...</p>
			) : load.status === "error" ? (
				<p className="px-3 py-3 text-dense text-[var(--ink-muted)]">Could not read your {noun}. Use Move to instead.</p>
			) : load.targets.length === 0 ? (
				<p className="px-3 py-3 text-dense text-[var(--ink-muted)]">You have no {noun} yet.</p>
			) : (
				<ul ref={scroller} style={{ maxHeight: LIST_MAX }} className="overflow-y-auto p-1">
					{load.targets.map((target) => {
						const lit = over === target.id;
						return (
							<li
								key={target.id}
								data-drop-target={target.id}
								onDragOver={(event) => {
									event.preventDefault();
									// A document that left as a file comes back by the platform's drag, which offers a copy.
									event.dataTransfer.dropEffect = event.dataTransfer.types.includes("Files") ? "copy" : "move";
									if (over !== target.id) setOver(target.id);
								}}
								onDrop={(event) => {
									event.preventDefault();
									const files = carried === "documents" ? ownDrop(Array.from(event.dataTransfer.files)) : null;
									const payload = readDrop((type) => event.dataTransfer.getData(type), files);
									setOver(null);
									if (payload) onDrop(target, payload);
								}}
								className={[
									"flex h-9 items-center gap-2 rounded-[var(--radius-md)] border px-2",
									lit ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-transparent",
								].join(" ")}
							>
								<Avatar name={target.name} size={20} shape="square" />
								<span className="min-w-0 flex-1 truncate text-dense text-[var(--ink)]">{target.name}</span>
								{lit ? (
									<span className="flex-none whitespace-nowrap text-micro text-[var(--accent)]">Drop to file here</span>
								) : null}
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}
