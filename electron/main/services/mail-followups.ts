/**
 * The one clock behind snoozing and waiting for a reply (decision 117). Runs
 * on start, on a timer and after each sync, and never while locked.
 */
import { getDb, type Db } from "../db";
import { wakeDue } from "./mail-snooze";
import { checkDue } from "./mail-watches";

const TICK_MS = 30 * 1000;

let timer: NodeJS.Timeout | null = null;
let running = false;

export async function runDue(db: Db = getDb()): Promise<void> {
	if (running) return;
	running = true;
	try {
		wakeDue(db);
		await checkDue(db);
	} finally {
		running = false;
	}
}

export function startScheduler(isPaused: () => boolean): void {
	if (timer) return;
	const tick = () => {
		if (!isPaused()) void runDue().catch(() => undefined);
	};
	timer = setInterval(tick, TICK_MS);
	timer.unref();
	tick();
}

export function stopScheduler(): void {
	if (timer) clearInterval(timer);
	timer = null;
}
