import { useCallback, useState } from "react";
import type { SenderLogoSettings } from "@shared/types";
import { Button } from "../../components/Button";
import { Toggle } from "../../components/Toggle";
import { messageOf } from "../../lib/errors";
import { useLoaded } from "../../lib/use-loaded";
import { Section, SectionError } from "./Section";

type SenderLogosSectionProps = {
	onSaved: (message: string) => void;
};

/** The switch for a company's icon beside its mail (decision 119). Off until turned on. */
export function SenderLogosSection({ onSaved }: SenderLogosSectionProps) {
	const load = useCallback(() => window.juno.logos.settings(), []);
	const loaded = useLoaded(load);
	const [changed, setChanged] = useState<SenderLogoSettings | null>(null);
	const [error, setError] = useState<string | null>(null);
	const current = changed ?? (loaded.status === "ready" ? loaded.value : null);

	async function apply(work: () => Promise<SenderLogoSettings>, message: string) {
		setError(null);
		try {
			setChanged(await work());
			onSaved(message);
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
	}

	return (
		<Section title="Sender logos" anchor="mail-logos">
			<Toggle
				label="Show a logo for companies that mail you"
				description="Juno asks the sender's website for its icon, so that site sees a request from your address on the internet. Nothing is asked for private mail addresses."
				checked={current?.enabled ?? false}
				disabled={current === null}
				onChange={(enabled) =>
					void apply(
						() => window.juno.logos.setEnabled(enabled),
						enabled ? "Sender logos are on." : "Sender logos are off.",
					)
				}
			/>
			<div className="mt-3 flex items-center gap-3">
				<Button
					size="dense"
					disabled={!current || current.saved === 0}
					onClick={() => void apply(() => window.juno.logos.clear(), "Saved logos cleared.")}
				>
					Clear the saved logos
				</Button>
				{current ? <span className="tabular text-sm text-[var(--ink-muted)]">{current.saved} saved</span> : null}
			</div>
			<SectionError message={loaded.status === "error" ? loaded.message : error} />
		</Section>
	);
}
