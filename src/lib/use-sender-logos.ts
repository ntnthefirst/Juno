import { useEffect, useState } from "react";

const NONE: Record<string, string> = {};

/**
 * The saved logo of each mail address or client, empty while the setting is
 * off (decision 119). It answers at once with what is saved and reads again
 * when another one arrives, so a list never waits for it.
 */
export function useSenderLogos(of: "addresses" | "clients", keys: string[]): Record<string, string> {
	const [logos, setLogos] = useState<Record<string, string>>(NONE);
	const wanted = [...new Set(keys)].sort().join("\n");

	useEffect(() => {
		let cancelled = false;
		const list = wanted ? wanted.split("\n") : [];
		const load = () => {
			const bridge = window.juno.logos;
			void (of === "addresses" ? bridge.forAddresses(list) : bridge.forClients(list))
				.then((found) => {
					if (!cancelled) setLogos(found);
				})
				.catch(() => undefined);
		};
		load();
		const unsubscribe = window.juno.logos.onChange(load);
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [of, wanted]);

	return logos;
}
