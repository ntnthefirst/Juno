import { useEffect, useRef, useState } from "react";
import type { UpdateStatus as UpdateState } from "@shared/types";
import { Button } from "../components/Button";
import { messageOf } from "../lib/errors";
import { StatusItem } from "./StatusItem";
import { TitleMenu } from "./TitleMenu";

type UpdateStatusProps = {
	showDetail: boolean;
	showLabel: boolean;
};

const PANEL_WIDTH = 320;

/** What the item says for each stage worth saying anything about. Quiet stages draw nothing. */
function describe(status: UpdateState): { label: string; detail: string | null } | null {
	switch (status.stage) {
		case "available":
			return { label: "Update available", detail: status.newVersion };
		case "downloading":
			return { label: "Downloading update", detail: `${Math.round(status.percent)}%` };
		case "ready":
			return { label: "Update ready", detail: status.newVersion ? `restart for ${status.newVersion}` : "restart to install" };
		case "installing":
			return { label: "Installing update", detail: null };
		default:
			return null;
	}
}

/**
 * A newer Juno, at the right of the status bar while there is one (decision
 * 92): found, downloading, or ready and a restart away. Clicking it rises a
 * panel with what the version changes and the way to install it. When Juno
 * is current, nothing is drawn.
 */
export function UpdateStatus({ showDetail, showLabel }: UpdateStatusProps) {
	const [status, setStatus] = useState<UpdateState | null>(null);
	const [at, setAt] = useState<{ x: number; y: number } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const button = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		let cancelled = false;
		void window.juno.updates
			.status()
			.then((value) => {
				if (!cancelled) setStatus(value);
			})
			.catch(() => undefined);
		const off = window.juno.updates.onChange(setStatus);
		return () => {
			cancelled = true;
			off();
		};
	}, []);

	const said = status ? describe(status) : null;
	if (!status || !said) return null;

	function toggle() {
		setError(null);
		if (at) return setAt(null);
		const box = button.current?.getBoundingClientRect();
		if (box) setAt({ x: box.right - PANEL_WIDTH, y: box.top - 4 });
	}

	const notes = status.newNotes;
	return (
		<>
			<StatusItem
				icon="update"
				label={said.label}
				detail={said.detail}
				showDetail={showDetail}
				showLabel={showLabel}
				ariaLabel={said.detail ? `${said.label}, ${said.detail}` : said.label}
				expanded={at !== null}
				onClick={toggle}
				buttonRef={button}
			/>
			{at ? (
				<TitleMenu
					at={at}
					above
					label="Update"
					width={PANEL_WIDTH}
					onClose={() => setAt(null)}
					footer={{ label: "Release notes", onSelect: () => void window.juno.window.openSettings("general") }}
				>
					<div className="flex flex-col gap-2 px-2.5 py-2">
						<p className="text-base font-[var(--weight-medium)] text-[var(--ink)]">
							{status.newVersion ? `Juno ${status.newVersion}` : "A newer Juno"}
						</p>
						{notes?.summary ? <p className="text-sm text-[var(--ink-muted)]">{notes.summary}</p> : null}
						{status.stage === "downloading" ? (
							<p className="tabular text-sm text-[var(--ink-muted)]">Downloading, {Math.round(status.percent)}%.</p>
						) : null}
						{error ? <p className="text-sm text-[var(--risk)]">{error}</p> : null}
						{status.stage === "ready" || status.stage === "available" ? (
							<div className="flex justify-end">
								<Button
									size="dense"
									variant="primary"
									onClick={() => {
										setError(null);
										void window.juno.updates.install().catch((cause: unknown) => setError(messageOf(cause)));
									}}
								>
									{status.stage === "ready" ? "Restart now" : "Download and restart"}
								</Button>
							</div>
						) : null}
					</div>
				</TitleMenu>
			) : null}
		</>
	);
}
