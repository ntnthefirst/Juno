import { useEffect, useState } from "react";
import type { ClientSummary, ProjectSummary } from "@shared/types";
import { listAllClients } from "../../lib/list-all-clients";

export type Places = { clients: ClientSummary[]; projects: ProjectSummary[]; ready: boolean };

/** Every client and project a document can be kept under, read once while the picker is on show. */
export function usePlaces(): Places {
	const [places, setPlaces] = useState<Places>({ clients: [], projects: [], ready: false });
	useEffect(() => {
		let cancelled = false;
		Promise.all([listAllClients(), window.juno.projects.list()])
			.then(([clients, projects]) => {
				if (!cancelled) setPlaces({ clients, projects, ready: true });
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, []);
	return places;
}

/** The names a place is shown by: the client's, the project's, or both. */
export function placeNames(
	places: Places,
	choice: { clientId: string | null; projectId: string | null },
): { client: string | null; project: string | null } {
	const project = choice.projectId ? (places.projects.find((row) => row.id === choice.projectId) ?? null) : null;
	const clientId = choice.clientId ?? project?.clientId ?? null;
	const client = clientId ? (places.clients.find((row) => row.id === clientId) ?? null) : null;
	return { client: client?.name ?? null, project: project?.name ?? null };
}
