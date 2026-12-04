import { useEffect, useRef, useState } from "react";
import type { RunningTimer } from "@shared/types";
import { Button } from "../components/Button";
import { requestOpen } from "../lib/open-entity";
import { formatClock } from "../features/projects/time-format";
import { StatusItem } from "./StatusItem";
import { TitleMenu } from "./TitleMenu";

type TimerStatusProps = {
	/** The window has no room for the project's name, only the clock. */
	compact: boolean;
};

/**
 * The one running timer, in the status bar for as long as it runs, from any
 * screen (decision 56). It reads the main process rather than the screen that
 * started it, so a timer an agent started shows up too, and stopping it here
 * is the same call the Time tab makes. Nothing is drawn while no timer runs.
 */
export function TimerStatus({ compact }: TimerStatusProps) {
	const [running, setRunning] = useState<RunningTimer | null>(null);
	const [now, setNow] = useState(() => Date.now());
	const [at, setAt] = useState<{ x: number; y: number } | null>(null);
	const button = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		let cancelled = false;
		void window.juno.time
			.running()
			.then((value) => {
				if (!cancelled) setRunning(value);
			})
			.catch(() => undefined);
		const off = window.juno.time.onRunningChange(setRunning);
		return () => {
			cancelled = true;
			off();
		};
	}, []);

	// A second is the smallest thing the clock shows, so it ticks once a second
	// and only while there is something to tick.
	useEffect(() => {
		if (!running) return;
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [running]);

	if (!running) return null;

	const clock = formatClock((now - Date.parse(running.entry.startedAt)) / 1000);
	const name = running.projectName;
	const open = () => requestOpen({ kind: "project", id: running.entry.projectId, name });

	function toggle() {
		if (at) return setAt(null);
		const box = button.current?.getBoundingClientRect();
		if (box) setAt({ x: box.right - 280, y: box.top - 4 });
	}

	return (
		<>
			<StatusItem
				icon="timer"
				label={compact ? clock : name}
				detail={compact ? null : clock}
				detailTone="ink"
				tabular
				ariaLabel={`Timer running on ${name}, ${clock}`}
				expanded={at !== null}
				onClick={toggle}
				buttonRef={button}
			/>
			{at ? (
				<TitleMenu at={at} above label="Timer" width={280} onClose={() => setAt(null)} footer={{ label: "Open project", onSelect: open }}>
					<div className="flex items-center gap-3 px-2.5 py-2">
						<div className="min-w-0 flex-1">
							<p className="truncate text-base font-[var(--weight-medium)] text-[var(--ink)]">{name}</p>
							<p className="tabular text-sm text-[var(--ink-muted)]">{clock} so far</p>
						</div>
						<Button
							size="dense"
							onClick={() => {
								setAt(null);
								void window.juno.time.stop().catch(() => undefined);
							}}
						>
							Stop
						</Button>
					</div>
				</TitleMenu>
			) : null}
		</>
	);
}
