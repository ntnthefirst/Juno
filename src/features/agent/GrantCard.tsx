import { useState } from "react";
import { limitPhrase, unitOf } from "@shared/agent-grants";
import type { AgentAction, AgentGrant } from "@shared/types";
import { Collapse } from "../../components/Collapse";
import { Icon } from "../../components/Icon";
import { messageOf } from "../../lib/errors";
import { formatWhen } from "./format";

type GrantCardProps = {
	grant: AgentGrant;
	/** Every request on the tab, for the ones done under this grant. */
	actions: AgentAction[];
	now: number | null;
	onEnded: () => void;
	onNotice: (message: string) => void;
};

const TEXT_BUTTON =
	"rounded-[var(--radius-sm)] px-2 py-1.5 text-base font-[var(--weight-medium)] transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] disabled:opacity-50";

/**
 * A yes that is still covering requests (decision 96): what it covers, how
 * much of it is used and how long it has left, what it did, and End now. It
 * is gone from the list the moment it ends, however it ends.
 */
export function GrantCard({ grant, actions, now, onEnded, onNotice }: GrantCardProps) {
	const [open, setOpen] = useState(false);
	const [ending, setEnding] = useState(false);
	const unit = unitOf(grant.limit.kind === "account" ? "mail.file" : (grant.toolName ?? "mail.send"));
	const sending = unit.one === "send";
	const title = `${sending ? "Send mail" : "File mail"} ${limitPhrase(grant.limit, grant.toolName ?? (sending ? "mail.send" : "mail.file"))}`;
	const left = now === null ? null : Math.max(0, Math.ceil((Date.parse(grant.expiresAt) - now) / 60_000));
	const share = grant.ceiling > 0 ? Math.min(1, grant.used / grant.ceiling) : 0;
	const done = grant.actionIds.flatMap((id) => actions.filter((action) => action.id === id));
	const endsIf = grant.endsIf.charAt(0).toLowerCase() + grant.endsIf.slice(1);

	async function end() {
		if (ending) return;
		setEnding(true);
		try {
			await window.juno.agent.grants.end(grant.id);
			onNotice("Ended. The next request waits for you again.");
		} catch (cause: unknown) {
			onNotice(messageOf(cause));
		} finally {
			setEnding(false);
			onEnded();
		}
	}

	return (
		<article className="animate-rise rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] px-6 py-4">
			<div className="flex flex-wrap items-center gap-4">
				<span className="flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--ok-soft)] text-[var(--ok)]">
					<Icon name="check" size={20} />
				</span>
				<div className="min-w-0 flex-1">
					<h3 className="truncate text-base font-[var(--weight-medium)]">{title}</h3>
					<p className="tabular text-dense text-[var(--ink-muted)]">
						{grant.used} of {grant.ceiling} {sending ? "sent" : "filed"}
						{left !== null ? ` · ${left} min left` : ""} · {endsIf}
					</p>
				</div>
				<div
					role="progressbar"
					aria-label={`${grant.used} of ${grant.ceiling} used`}
					aria-valuemin={0}
					aria-valuemax={grant.ceiling}
					aria-valuenow={grant.used}
					className="h-1.5 w-40 shrink-0 overflow-hidden rounded-[var(--radius-full)] bg-[var(--sunken)]"
				>
					<div
						className="h-full w-full origin-left rounded-[var(--radius-full)] bg-[var(--accent)] transition-transform duration-[var(--duration-smooth)] ease-[var(--ease-smooth)]"
						style={{ transform: `scaleX(${share})` }}
					/>
				</div>
				<div className="flex shrink-0 items-center gap-2">
					<button
						type="button"
						aria-expanded={open}
						onClick={() => setOpen((value) => !value)}
						className={`${TEXT_BUTTON} text-[var(--ink)] hover:bg-[var(--hover)]`}
					>
						<span className="flex items-center gap-1.5">
							See what it did
							<span
								aria-hidden
								className={`flex text-[var(--ink-muted)] transition-transform duration-[var(--duration-quick)] ease-[var(--ease-smooth)] ${open ? "rotate-90" : ""}`}
							>
								<Icon name="chevron-right" size={14} />
							</span>
						</span>
					</button>
					<button
						type="button"
						disabled={ending}
						onClick={() => void end()}
						className={`${TEXT_BUTTON} text-[var(--risk)] hover:bg-[var(--risk-soft)]`}
					>
						{ending ? "Ending" : "End now"}
					</button>
				</div>
			</div>
			<Collapse open={open}>
				<div className="pt-3 pl-14">
					{done.length === 0 ? (
						<p className="text-dense text-[var(--ink-muted)]">Nothing has run under it yet.</p>
					) : (
						<ol className="flex flex-col gap-1">
							{done.map((action) => (
								<li key={action.id} className="flex items-baseline gap-3 text-dense">
									<span className="tabular shrink-0 text-[var(--ink-muted)]">{formatWhen(action.updatedAt)}</span>
									<span data-selectable className="min-w-0 truncate">
										{action.summary}
									</span>
									{action.state === "failed" ? <span className="shrink-0 text-[var(--risk)]">failed</span> : null}
								</li>
							))}
						</ol>
					)}
				</div>
			</Collapse>
		</article>
	);
}
