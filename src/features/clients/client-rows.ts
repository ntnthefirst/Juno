import type { ClientSummary } from "@shared/types";
import { listAllClients } from "../../lib/list-all-clients";
import { warmSlot } from "../../lib/warm";

/** Every client, as the list last read them: what the screen starts from. */
export const clientRows = warmSlot<ClientSummary[]>("clients");

/** Reads the clients that match, and keeps the whole list for the next mount. */
export async function readClientRows(search?: string): Promise<ClientSummary[]> {
	const rows = await listAllClients(search);
	if (!search) clientRows.keep(rows);
	return rows;
}
