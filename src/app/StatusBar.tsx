import { useRef, useState } from "react";
import { useWindowWidth } from "../lib/use-window-width";
import { AccountsStatus } from "./AccountsStatus";
import { AgentMenu } from "./AgentMenu";
import { StatusItem } from "./StatusItem";
import { TimerStatus } from "./TimerStatus";
import { UpdateStatus } from "./UpdateStatus";

type StatusBarProps = {
	/** Requests waiting for a person. */
	agentPending: number;
	onOpenAgent: () => void;
};

const AGENT_MENU_WIDTH = 360;

/**
 * The 30px bar along the foot of the window (decision 92), on the page colour
 * like the title bar. It says what Juno is doing rather than what you are:
 * Settings and each mail account's sync at the left, the running timer, the
 * agent and a waiting update at the right. Every item opens what belongs to
 * it, rising above the bar.
 *
 * The window decides how much it says: everything when wide, no details from
 * 1279px down (a failure still says so), and only dots, glyphs and counts
 * under 760px.
 */
export function StatusBar({ agentPending, onOpenAgent }: StatusBarProps) {
	const width = useWindowWidth();
	const showDetail = width === "wide";
	const showLabel = width !== "tiny";
	const [agentAt, setAgentAt] = useState<{ x: number; y: number } | null>(null);
	const agentButton = useRef<HTMLButtonElement>(null);

	function toggleAgent() {
		if (agentAt) return setAgentAt(null);
		const box = agentButton.current?.getBoundingClientRect();
		if (box) setAgentAt({ x: box.right - AGENT_MENU_WIDTH, y: box.top - 4 });
	}

	const waiting = agentPending > 0 ? `${agentPending} waiting` : null;

	return (
		<footer
			aria-label="Status"
			className="flex h-[30px] flex-none items-center gap-0.5 overflow-hidden bg-[var(--paper)] px-2"
		>
			<StatusItem
				navId="settings"
				icon="settings"
				label="Settings"
				showLabel={showLabel}
				ariaLabel="Settings"
				onClick={() => void window.juno.window.openSettings()}
			/>
			<span aria-hidden className="mx-1 h-3.5 w-px flex-none bg-[var(--line)]" />
			<div className="flex min-w-0 items-center gap-0.5 overflow-hidden">
				<AccountsStatus showDetail={showDetail} showLabel={showLabel} />
			</div>
			<span className="min-w-2 flex-1" />
			<TimerStatus compact={!showDetail} />
			<StatusItem
				navId="agent"
				icon="agent"
				label="Agent"
				detail={waiting}
				detailTone="accent"
				showDetail={waiting !== null}
				showLabel={showLabel || waiting === null}
				ariaLabel={waiting ? `Agent, ${waiting} for you` : "Agent"}
				expanded={agentAt !== null}
				onClick={toggleAgent}
				buttonRef={agentButton}
			/>
			<UpdateStatus showDetail={showDetail} showLabel={showLabel} />
			{agentAt ? <AgentMenu at={agentAt} above onClose={() => setAgentAt(null)} onOpenScreen={onOpenAgent} /> : null}
		</footer>
	);
}
