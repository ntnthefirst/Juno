/**
 * An answer to an agent that carries pictures as well as words (decision 87).
 *
 * A service returns its row as it always does. When the answer is something to
 * look at, a page of a scan or a photo a client sent, it returns this instead:
 * the words as `value` and each picture beside them. The agent server turns
 * `value` into the text of the reply and every picture into an image block,
 * and knows nothing about which tool it came from.
 *
 * A picture here is already what leaves the machine: a JPEG or a PNG that
 * services/agent-pictures.ts scaled down and encoded again. Nothing else makes
 * one.
 */
export const AGENT_CONTENT = "juno.agent-content";

export type AgentPictureType = "image/jpeg" | "image/png";

export interface AgentPicture {
	mimeType: AgentPictureType;
	/** The bytes, in base64. */
	data: string;
}

export interface AgentContent<T = unknown> {
	kind: typeof AGENT_CONTENT;
	value: T;
	pictures: AgentPicture[];
}

export function agentContent<T>(value: T, pictures: AgentPicture[]): AgentContent<T> {
	return { kind: AGENT_CONTENT, value, pictures };
}

export function isAgentContent(result: unknown): result is AgentContent {
	if (typeof result !== "object" || result === null) return false;
	const candidate = result as Partial<AgentContent>;
	return candidate.kind === AGENT_CONTENT && Array.isArray(candidate.pictures) && "value" in candidate;
}

/**
 * The words alone, for whatever keeps a result: an approved request's row, an
 * automation's log. A picture is read when it is asked for and is never
 * written into the database a second time.
 */
export function withoutPictures(result: unknown): unknown {
	return isAgentContent(result) ? result.value : result;
}
