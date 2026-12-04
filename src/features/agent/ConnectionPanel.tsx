import { useCallback, useEffect, useState } from "react";
import type { AgentPermissionKind, McpServerStatus, ToolSummary } from "@shared/types";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { Notice } from "../../components/Notice";
import { StatusBadge } from "../../components/StatusBadge";
import { Toggle } from "../../components/Toggle";
import { messageOf } from "../../lib/errors";
import { Section } from "../settings/Section";
import { ClaudeDesktopConnect } from "./ClaudeDesktopConnect";
import { ConnectedClients } from "./ConnectedClients";
import { CardSkeleton } from "../../components/CardSkeleton";

type ConnectionPanelProps = {
	onNotice: (message: string) => void;
	/**
	 * One page of it, for the settings window, which draws the server, the
	 * client setup and the tool list as three pages. Leave it out for all of it
	 * on one screen, which is what the agent screen wants.
	 */
	part?: "server" | "connect" | "tools";
};

/**
 * How an agent reaches Juno, who has been let in, and what it can do.
 *
 * The server is an address, the way Figma's is: a client is given the URL and
 * nothing else. The first time it connects it opens a page with a code and
 * Juno asks for that code, so there is no key to copy and none to leak. Juno
 * writes nothing into another program's configuration: the person adds the
 * URL in the client, the way they would add any other server.
 */
export function ConnectionPanel({ onNotice, part }: ConnectionPanelProps) {
	const [status, setStatus] = useState<McpServerStatus | null>(null);
	const [tools, setTools] = useState<ToolSummary[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [filter, setFilter] = useState("");
	const [switching, setSwitching] = useState(false);

	useEffect(() => {
		let cancelled = false;
		Promise.all([window.juno.agent.server.status(), window.juno.agent.tools()])
			.then(([current, toolRows]) => {
				if (cancelled) return;
				setStatus(current);
				setTools(toolRows);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const run = useCallback(
		async (change: () => Promise<McpServerStatus>) => {
			setSwitching(true);
			try {
				setStatus(await change());
			} catch (cause: unknown) {
				onNotice(messageOf(cause));
			} finally {
				setSwitching(false);
			}
		},
		[onNotice],
	);

	async function copy(text: string, done: string) {
		try {
			await navigator.clipboard.writeText(text);
			onNotice(done);
		} catch (cause: unknown) {
			onNotice(messageOf(cause));
		}
	}

	if (error) {
		return (
			<div className="border-l-2 border-[var(--risk)] pl-4">
				<p className="font-[var(--weight-medium)] text-[var(--risk)]">Could not read the server state.</p>
				<p data-selectable className="mt-1 text-sm text-[var(--ink-muted)]">
					{error}
				</p>
			</div>
		);
	}
	if (!status) return <CardSkeleton lines={4} />;

	const showServer = part === undefined || part === "server";
	const showConnect = part === undefined || part === "connect";
	const showTools = part === undefined || part === "tools";

	const shown = tools.filter((tool) => {
		const needle = filter.trim().toLowerCase();
		return !needle || tool.name.toLowerCase().includes(needle) || tool.title.toLowerCase().includes(needle);
	});
	const readOnly = tools.filter((tool) => tool.readOnly).length;

	return (
		<div className={part === undefined ? "w-full" : undefined}>
			{showServer ? (
				<>
					<Section title="MCP server" anchor="mcp-server">
						<Toggle
							label="Let agents connect"
							description="Juno answers on this computer only. An agent has to be let in once, with a code."
							checked={status.enabled}
							disabled={switching}
							onChange={(next) => void run(() => window.juno.agent.server.setEnabled(next))}
						/>
						<Toggle
							label="Run in the background"
							description="Juno starts with your computer and stays running with no window, so agents can reach it without you opening it. Quit it from the tray icon."
							checked={status.background}
							disabled={switching || !status.enabled}
							onChange={(next) => void run(() => window.juno.agent.server.setBackground(next))}
						/>

						<div className="mt-4 flex flex-wrap items-center gap-3">
							<span
								className={`inline-block h-2 w-2 rounded-[var(--radius-full)] ${status.running ? "bg-[var(--ok)]" : status.enabled ? "bg-[var(--risk)]" : "bg-[var(--ink-faint)]"}`}
								aria-hidden
							/>
							<p className="text-dense">
								{status.running
									? `Listening, ${status.toolCount} tools.`
									: status.enabled
										? "Not listening."
										: "Off. Nothing can connect."}
							</p>
						</div>
						{status.error ? (
							<p data-selectable role="alert" className="mt-1 text-sm text-[var(--risk)]">
								{status.error}
							</p>
						) : null}

						<div className="mt-4 flex items-center gap-2">
							<p
								data-selectable
								className="min-w-0 flex-1 truncate rounded-[var(--radius-sm)] bg-[var(--sunken)] px-3 py-2 font-mono text-dense text-[var(--ink)]"
							>
								{status.url}
							</p>
							<Button size="dense" onClick={() => void copy(status.url, "URL copied.")}>
								<Icon name="copy" />
								Copy URL
							</Button>
						</div>
						<p className="mt-2 max-w-[68ch] text-sm text-[var(--ink-muted)]">
							Paste this into any client that takes an MCP server URL. Juno has to be running and unlocked.
						</p>

						<PortRow
							status={status}
							busy={switching}
							onChange={(port) => void run(() => window.juno.agent.server.setPort(port))}
						/>
					</Section>

					<Section title="Connected clients" anchor="mcp-clients">
						<ConnectedClients onNotice={onNotice} />
					</Section>
				</>
			) : null}

			{showConnect ? (
				<Section title="Connect a client" anchor="mcp-connect">
					<Notice tone="info" layout="inline">
						Add the server URL as a new MCP server in your client. The first time it connects it opens a
						page with a code. Type that code into the prompt Juno shows. Claude Desktop cannot reach an
						address on this machine, so it gets an extension and a token instead.
					</Notice>

					{/* The agent screen shows the server above this, URL and all. */}
					{part === "connect" ? (
						<div className="mt-4 flex items-center gap-2">
							<p
								data-selectable
								className="min-w-0 flex-1 truncate rounded-[var(--radius-sm)] bg-[var(--sunken)] px-3 py-2 font-mono text-dense text-[var(--ink)]"
							>
								{status.url}
							</p>
							<Button size="dense" onClick={() => void copy(status.url, "URL copied.")}>
								<Icon name="copy" />
								Copy URL
							</Button>
						</div>
					) : null}

					<div className="mt-4">
						<ClaudeDesktopConnect onNotice={onNotice} serverRunning={status.running} />
					</div>
				</Section>
			) : null}

			{showTools ? (
				<Section
					title="What an agent can do"
					anchor="mcp-tools"
					description="Tools an agent can call. Anything that sends, signs, files or deletes waits for your approval."
				>
					<div className="flex items-center gap-3">
						<input
							type="search"
							value={filter}
							onChange={(event) => setFilter(event.target.value)}
							placeholder="Filter tools"
							aria-label="Filter tools"
							className="min-w-0 flex-1 rounded-[var(--radius-sm)] border border-transparent bg-[var(--sunken)] px-3 py-2 text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--accent)] focus:bg-[var(--surface)]"
						/>
						<span className="flex-none text-sm text-[var(--ink-muted)]">
							{readOnly} read, {tools.length - readOnly} that change something
						</span>
					</div>

					<div role="table" aria-label="Tools" className="mt-3">
						<div
							role="row"
							className="flex items-center gap-3 border-b border-[var(--line)] px-2 py-2 text-base text-[var(--ink-muted)]"
						>
							<span role="columnheader" className="min-w-0 flex-1">
								Tool
							</span>
							<span role="columnheader" className="w-[170px] flex-none">
								Kind
							</span>
							<span role="columnheader" className="w-[48px] flex-none text-right">
								Calls
							</span>
						</div>
						{shown.map((tool) => {
							const kind = TOOL_KINDS[tool.row];
							return (
								<div
									key={tool.name}
									role="row"
									title={tool.title}
									className="flex min-h-[44px] items-center gap-3 border-b border-[var(--line)] px-2 py-1.5 transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)]"
								>
									<span role="cell" className="min-w-0 flex-1 truncate font-mono text-dense">
										{tool.name}
									</span>
									<span role="cell" className="w-[170px] flex-none">
										<StatusBadge label={kind.label} tone={kind.tone} />
									</span>
									<span role="cell" className="tabular w-[48px] flex-none text-right text-base">
										{tool.calls}
									</span>
								</div>
							);
						})}
						{shown.length === 0 ? (
							<p className="mt-3 text-[var(--ink-muted)]">Nothing matches that.</p>
						) : null}
					</div>
				</Section>
			) : null}
		</div>
	);
}

/** What the Kind column says, by the permission row a tool sits in. The row is also what decides whether it can run unattended. */
const TOOL_KINDS: Record<AgentPermissionKind, { label: string; tone: string | null }> = {
	read: { label: "Read", tone: null },
	change: { label: "Changes a record", tone: "warn" },
	drafts: { label: "Writes a draft", tone: "warn" },
	send: { label: "Sends, signs or files", tone: "risk" },
	delete: { label: "Deletes", tone: "risk" },
};

type PortRowProps = {
	status: McpServerStatus;
	busy: boolean;
	/** A port, or null for the default. */
	onChange: (port: number | null) => void;
};

/**
 * The port is a small thing most people never touch, so it is one quiet line
 * rather than a form. Changing it moves the URL, and every client already
 * pointed at the old one has to be pointed again, which the line says.
 */
function PortRow({ status, busy, onChange }: PortRowProps) {
	const [draft, setDraft] = useState(String(status.port));

	const parsed = Number(draft);
	const valid = Number.isInteger(parsed) && parsed >= 1024 && parsed <= 32767;
	const changed = valid && parsed !== status.port;
	const custom = status.port !== status.defaultPort;

	return (
		<div className="mt-5">
			<div className="flex flex-wrap items-end gap-2">
				<label className="block">
					<span className="mb-1 block text-sm text-[var(--ink-muted)]">Port</span>
					<input
						type="number"
						inputMode="numeric"
						min={1024}
						max={32767}
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						className="tabular w-[110px] rounded-[var(--radius-sm)] border border-transparent bg-[var(--sunken)] px-3 py-2 text-[var(--ink)] focus:border-[var(--accent)] focus:bg-[var(--surface)]"
					/>
				</label>
				<Button size="dense" disabled={busy || !changed} onClick={() => onChange(parsed)}>
					Change port
				</Button>
				{custom ? (
					<Button
						size="dense"
						disabled={busy}
						onClick={() => {
							setDraft(String(status.defaultPort));
							onChange(null);
						}}
					>
						Use {status.defaultPort}
					</Button>
				) : null}
			</div>
			<p className="mt-2 max-w-[68ch] text-sm text-[var(--ink-muted)]">
				{draft !== "" && !valid
					? "Pick a port from 1024 to 32767. Higher ones are handed out to other programs at random."
					: "Changing the port changes the URL, so clients have to be pointed at it again."}
			</p>
		</div>
	);
}
