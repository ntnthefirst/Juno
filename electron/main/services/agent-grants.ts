/**
 * Grants: one yes that covers more than one action (decision 96).
 *
 * A grant is made by a person pressing Approve with a wider choice than "this
 * one only", and by nothing else. It lives in memory, so it cannot outlive the
 * run: it is gone after a restart, a lock, a disconnect, a count or a clock,
 * and the person can end it at any moment. Every action done under one is
 * still a row in `agent_actions` and in the audit log with the grant's id, so
 * the database keeps what happened and this file keeps only what is allowed
 * to happen next.
 *
 * Three rules this file exists to keep:
 *
 * - **No tool reaches it.** `create`, `end` and `list` have IPC channels and no
 *   MCP tool, for the reason `approve` has none (.claude/rules/mcp.md
 *   section 4, security.md section 9).
 * - **A grant is narrow.** It names a row, a limit the request itself carried
 *   (the clients its recipients belong to, the exact addresses, the mailbox),
 *   a ceiling, a time and the one connection that asked. A call outside any of
 *   those parks as it did before.
 * - **The never-list is checked twice**, when a grant is made and when a call is
 *   matched (`grantRefusal` in shared/agent-grants.ts), and an automation's
 *   call is never matched at all.
 *
 * This file imports no other service that could import the gate back. What
 * only the main process can answer, which limit a call carries, is injected at
 * startup, as the tool executor is.
 */
import {
	DEFAULT_GRANT_CEILING,
	DEFAULT_GRANT_MINUTES,
	GRANT_ENDS_IF,
	MAX_GRANT_CEILING,
	MAX_GRANT_MINUTES,
	NEVER_GRANTED,
	grantRefusal,
	limitPhrase,
	minutesPhrase,
	unitOf,
	type GrantRefusal,
} from "../../shared/agent-grants";
import type {
	AgentActionSource,
	AgentGrant,
	AgentGrantLimit,
	AgentPermissionKind,
} from "../../shared/types";
import type { Db } from "../db";
import { uuidv7 } from "../db/columns";
import * as audit from "./agent-audit";

export type GrantEndReason =
	| "used up"
	| "expired"
	| "locked"
	| "quit"
	| "disconnected"
	| "ended by you";

/** What a person is told when a grant cannot be made. Code lets a caller pick its own wording. */
export class GrantError extends Error {
	readonly code: GrantRefusal | "NO_CONNECTION" | "NO_LIMIT" | "NOT_FOUND";
	constructor(code: GrantError["code"], message: string) {
		super(message);
		this.name = "GrantError";
		this.code = code;
	}
}

/** Works out what a call is limited to. Injected, because it reads the mail and client tables. */
export type LimitResolver = (
	toolName: string,
	args: Record<string, unknown>,
) => Promise<AgentGrantLimit | null>;

export interface AgentGrantDeps {
	resolveLimit: LimitResolver;
	/** What a connection calls itself, or null once it is gone. */
	connectionName?: (connectionId: string) => string | null;
	/** Where the audit rows go. The open database unless a test says otherwise. */
	db?: Db;
}

interface Live {
	id: string;
	row: AgentPermissionKind;
	scope: "batch" | "conversation";
	toolName: string;
	limit: AgentGrantLimit;
	ceiling: number;
	minutes: number;
	used: number;
	createdAt: number;
	expiresAt: number;
	connectionId: string;
	actionIds: string[];
	timer: NodeJS.Timeout | null;
}

let deps: AgentGrantDeps | null = null;
let clock: () => number = () => Date.now();
const grants = new Map<string, Live>();
const listeners = new Set<() => void>();

export function configureAgentGrants(next: AgentGrantDeps): void {
	deps = next;
}

/** Fires when a grant is made, used, or ends, so the window reads the list again. */
export function onChange(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function announce(): void {
	for (const listener of listeners) {
		try {
			listener();
		} catch {
			// A listener that throws is not allowed to break the gate.
		}
	}
}

/* --------------------------------------------------------------- wording */

function unitFor(grant: Pick<Live, "limit" | "toolName">): ReturnType<typeof unitOf> {
	return unitOf(grant.limit.kind === "account" ? "mail.file" : grant.toolName);
}

/** "Up to 20 sends to clients of Noir koffiebar for 30 minutes". */
export function limitText(grant: Pick<Live, "ceiling" | "minutes" | "limit" | "toolName">): string {
	const unit = unitFor(grant);
	return `Up to ${grant.ceiling} ${unit.many} ${limitPhrase(grant.limit, grant.toolName)} for ${minutesPhrase(grant.minutes)}`;
}

function toView(grant: Live): AgentGrant {
	return {
		id: grant.id,
		row: grant.row,
		scope: grant.scope,
		toolName: grant.scope === "batch" ? grant.toolName : null,
		limit: grant.limit,
		limitText: limitText(grant),
		used: grant.used,
		ceiling: grant.ceiling,
		createdAt: new Date(grant.createdAt).toISOString(),
		expiresAt: new Date(grant.expiresAt).toISOString(),
		endsIf: GRANT_ENDS_IF,
		clientName: deps?.connectionName?.(grant.connectionId) ?? null,
		connectionId: grant.connectionId,
		actionIds: [...grant.actionIds],
	};
}

/* ---------------------------------------------------------------- reading */

/** Drops what ran out of time. Run before every read, so nothing has to depend on a timer. */
function prune(): void {
	const at = clock();
	for (const grant of [...grants.values()]) {
		if (grant.expiresAt <= at) finish(grant, "expired");
	}
}

/** The live grants, oldest first. */
export function list(): AgentGrant[] {
	prune();
	return [...grants.values()].sort((a, b) => a.createdAt - b.createdAt).map(toView);
}

export function get(id: string): AgentGrant | null {
	prune();
	const grant = grants.get(id);
	return grant ? toView(grant) : null;
}

/* ---------------------------------------------------------------- ending */

function finish(grant: Live, reason: GrantEndReason): void {
	if (!grants.delete(grant.id)) return;
	if (grant.timer) clearTimeout(grant.timer);
	audit.record({
		actor: reason === "ended by you" ? "user" : "agent",
		toolName: "agent.grant",
		args: { grantId: grant.id },
		summary: `Grant ended (${reason}): ${limitText(grant)}, ${grant.used} of ${grant.ceiling} used.`,
		result: "ok",
		grantId: grant.id,
	}, deps?.db);
	announce();
}

/** The owner ends one. Throws for one that is already gone, so the window can say so. */
export function end(id: string): AgentGrant {
	prune();
	const grant = grants.get(id);
	if (!grant) throw new GrantError("NOT_FOUND", "That grant has already ended.");
	const view = toView(grant);
	finish(grant, "ended by you");
	return view;
}

/** Juno locked or is quitting: nothing is left standing. */
export function endAll(reason: Extract<GrantEndReason, "locked" | "quit" | "disconnected">): number {
	const all = [...grants.values()];
	for (const grant of all) finish(grant, reason);
	return all.length;
}

/** The client behind a grant is no longer let in, or the server stopped. */
export function endForConnection(connectionId: string): number {
	const mine = [...grants.values()].filter((grant) => grant.connectionId === connectionId);
	for (const grant of mine) finish(grant, "disconnected");
	return mine.length;
}

/** Ends every grant whose connection is not in this set. Called when the list of connections changes. */
export function endWithoutConnection(live: Set<string>): number {
	const gone = [...grants.values()].filter((grant) => !live.has(grant.connectionId));
	for (const grant of gone) finish(grant, "disconnected");
	return gone.length;
}

/* -------------------------------------------------------------- making one */

export interface CreateInput {
	scope: "batch" | "conversation";
	toolName: string;
	row: AgentPermissionKind;
	args: Record<string, unknown>;
	connectionId: string | null;
	source: AgentActionSource;
	ceiling?: number;
	minutes?: number;
}

/** Why a request cannot be covered by more than one yes, or null when it can. */
/**
 * A grant is a short yes. A send timed for later would go out after it ended,
 * so it waits for a yes of its own (decision 117).
 */
function isTimedSend(toolName: string, args: Record<string, unknown>): boolean {
	return toolName === "mail.send" && typeof args.send_after === "string";
}

export async function refusalFor(input: {
	toolName: string;
	row: AgentPermissionKind;
	args: Record<string, unknown>;
	connectionId: string | null;
	source: AgentActionSource;
}): Promise<{ code: GrantError["code"]; message: string } | null> {
	if (input.source === "automation") return { code: "automation", message: NEVER_GRANTED.automation };
	const refused = grantRefusal(input.toolName, input.row);
	if (refused) return { code: refused, message: NEVER_GRANTED[refused] };
	if (isTimedSend(input.toolName, input.args)) {
		return { code: "unsupported", message: "A send at a later time is approved one at a time." };
	}
	if (input.source !== "mcp" || !input.connectionId) {
		return {
			code: "NO_CONNECTION",
			message: "This request has no connected client to tie a grant to, so it is approved one at a time.",
		};
	}
	const limit = await limitFor(input.toolName, input.args);
	if (!limit) {
		return {
			code: "NO_LIMIT",
			message: "Nothing narrower than everything to limit this to, so it is approved one at a time.",
		};
	}
	return null;
}

export async function limitFor(toolName: string, args: Record<string, unknown>): Promise<AgentGrantLimit | null> {
	if (!deps) throw new Error("The grant store is not ready yet. Try again in a moment.");
	try {
		return await deps.resolveLimit(toolName, args);
	} catch {
		// A request whose limit cannot be read is one that cannot be narrowed.
		return null;
	}
}

/** A count or a number of minutes a person picked, held between 1 and the most allowed. */
export function bounded(value: number | undefined, fallback: number, max: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.min(Math.max(Math.floor(value), 1), max);
}

/** The most a person may pick, and what the options start from. */
export const BOUNDS = {
	defaultCeiling: DEFAULT_GRANT_CEILING,
	defaultMinutes: DEFAULT_GRANT_MINUTES,
	maxCeiling: MAX_GRANT_CEILING,
	maxMinutes: MAX_GRANT_MINUTES,
};

/**
 * Makes a grant. Only `approve` in agent-actions calls this, and only for a
 * person's press. It does not count the action it was made on: the caller
 * reserves that one through `reserveOwn`, so the count is one number.
 */
export async function create(input: CreateInput): Promise<AgentGrant> {
	const refusal = await refusalFor(input);
	if (refusal) throw new GrantError(refusal.code, refusal.message);
	const limit = (await limitFor(input.toolName, input.args))!;
	const ceiling = bounded(input.ceiling, DEFAULT_GRANT_CEILING, MAX_GRANT_CEILING);
	const minutes = bounded(input.minutes, DEFAULT_GRANT_MINUTES, MAX_GRANT_MINUTES);
	const at = clock();
	const grant: Live = {
		id: uuidv7(),
		row: input.row,
		scope: input.scope,
		toolName: input.toolName,
		limit,
		ceiling,
		minutes,
		used: 0,
		createdAt: at,
		expiresAt: at + minutes * 60_000,
		connectionId: input.connectionId!,
		actionIds: [],
		timer: null,
	};
	// A timer so the window hears about an expiry; every read prunes too, so
	// nothing depends on it. unref keeps it from holding the process open.
	grant.timer = setTimeout(() => {
		prune();
	}, minutes * 60_000 + 50);
	grant.timer.unref?.();
	grants.set(grant.id, grant);
	audit.record({
		actor: "user",
		toolName: "agent.grant",
		args: { grantId: grant.id },
		summary: `Grant made: ${limitText(grant)}.`,
		result: "ok",
		grantId: grant.id,
	}, deps?.db);
	announce();
	return toView(grant);
}

/* ---------------------------------------------------------------- matching */

/** Whether everything a call is limited to lies inside what the grant is limited to. */
export function covers(grant: AgentGrantLimit, call: AgentGrantLimit): boolean {
	if (grant.kind === "clients" && call.kind === "clients") {
		return call.clientIds.length > 0 && call.clientIds.every((id) => grant.clientIds.includes(id));
	}
	if (grant.kind === "recipients" && call.kind === "recipients") {
		const have = new Set(grant.addresses.map((a) => a.toLowerCase()));
		return call.addresses.length > 0 && call.addresses.every((a) => have.has(a.toLowerCase()));
	}
	if (grant.kind === "account" && call.kind === "account") {
		return call.accountIds.length > 0 && call.accountIds.every((id) => grant.accountIds.includes(id));
	}
	return false;
}

export interface MatchInput {
	toolName: string;
	row: AgentPermissionKind;
	args: Record<string, unknown>;
	connectionId: string | null | undefined;
	source: AgentActionSource;
}

/**
 * Finds a live grant that covers this call and uses one of its places.
 *
 * The place is taken here, before the call runs, and never given back: a send
 * that fails still counts, because a ceiling that a failing tool could
 * stretch is not a ceiling. Returns null for anything the never-list names, for
 * an automation, for another client's call and for one outside the limit.
 */
export async function match(input: MatchInput, only?: string): Promise<AgentGrant | null> {
	if (input.source !== "mcp" || !input.connectionId) return null;
	if (grantRefusal(input.toolName, input.row) || isTimedSend(input.toolName, input.args)) return null;
	prune();

	const candidates = [...grants.values()].filter(
		(grant) =>
			(only === undefined || grant.id === only) &&
			grant.connectionId === input.connectionId &&
			grant.row === input.row &&
			grant.used < grant.ceiling &&
			(grant.scope === "conversation" || grant.toolName === input.toolName),
	);
	if (candidates.length === 0) return null;

	const limit = await limitFor(input.toolName, input.args);
	if (!limit) return null;

	// Checked again after the await: another call may have used the last place,
	// or the grant may have ended, while the limit was being worked out.
	prune();
	for (const grant of candidates) {
		if (!grants.has(grant.id) || grant.used >= grant.ceiling) continue;
		if (!covers(grant.limit, limit)) continue;
		return take(grant);
	}
	return null;
}

/** Uses a place on a grant that was just made, for the action it was made on. */
export function reserveOwn(grantId: string): void {
	const grant = grants.get(grantId);
	if (grant) take(grant);
}

function take(grant: Live): AgentGrant {
	grant.used += 1;
	const view = toView(grant);
	if (grant.used >= grant.ceiling) finish(grant, "used up");
	else announce();
	return view;
}

/** Remembers which request ran under a grant, for "See what it did". */
export function noteAction(grantId: string, actionId: string): void {
	const grant = grants.get(grantId);
	if (!grant) return;
	grant.actionIds.push(actionId);
	announce();
}

export function resetForTests(): void {
	for (const grant of grants.values()) if (grant.timer) clearTimeout(grant.timer);
	grants.clear();
	listeners.clear();
	deps = null;
	clock = () => Date.now();
}

export function setClockForTests(next: () => number): void {
	clock = next;
}
