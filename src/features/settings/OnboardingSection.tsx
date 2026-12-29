import { useState } from "react";
import { Button } from "../../components/Button";
import { messageOf } from "../../lib/errors";
import { Section, SectionError } from "./Section";

/**
 * The tour of the app, on request. It runs over the main window, and this one
 * sits in front of it as a modal, so the main process closes this window and
 * asks the main one to start.
 */
export function OnboardingSection() {
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	async function showWalkthrough() {
		setBusy(true);
		setError(null);
		try {
			await window.juno.window.showWalkthrough();
		} catch (cause: unknown) {
			setError(messageOf(cause));
			setBusy(false);
		}
	}

	return (
		<Section
			title="Getting started"
			anchor="onboarding"
			lead
			description="A short tour of every screen. It closes this window and starts in Juno."
		>
			<div className="flex justify-start">
				<Button disabled={busy} onClick={() => void showWalkthrough()}>
					Show the walkthrough
				</Button>
			</div>
			<SectionError message={error} />
		</Section>
	);
}
