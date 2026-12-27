import { useEffect, useState } from "react";
import type { MailAddress } from "@shared/types";
import type { VariableValues } from "./VariableMenu";

/**
 * What each variable comes to for this message as it stands: the same answer
 * the service gives itself when the message is sent, so an empty one is known
 * before Send refuses it. Null until it is known, and when it cannot be,
 * because a wrong "no value" is worse than none.
 */
export function useVariableValues(to: MailAddress[], clientId: string | null, projectId: string | null): VariableValues | null {
	const [values, setValues] = useState<VariableValues | null>(null);
	const context = JSON.stringify({ to, clientId, projectId });

	useEffect(() => {
		let cancelled = false;
		window.juno.mail.blocks
			.values(JSON.parse(context))
			.then((found) => {
				if (!cancelled) setValues(found);
			})
			.catch(() => {
				// A courtesy. Sending checks the same thing and says so.
				if (!cancelled) setValues(null);
			});
		return () => {
			cancelled = true;
		};
	}, [context]);

	return values;
}
