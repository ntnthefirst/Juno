import { useRef, useState, type ReactNode } from "react";
import { Icon } from "../../components/Icon";
import type { DocumentOwnerChoice } from "./DocumentOwnerFields";
import { PlaceLabel } from "./PlaceLabel";
import { PlaceMenu } from "./PlaceMenu";
import { placeNames, type Places } from "./use-places";

type PlacePickerProps = {
	value: DocumentOwnerChoice;
	onChange: (next: DocumentOwnerChoice) => void;
	/** The clients and projects, from usePlaces in the caller, which names the place too. */
	places: Places;
	/** The button's accessible name, "Where to keep this file". */
	label: string;
	disabled?: boolean;
	/** More rows under the client and the project, under a rule. Given a way to close the menu. */
	extra?: (close: () => void) => ReactNode;
};

/**
 * Where a document is kept, as a button in a preview's header that shows the
 * place in one line and opens a small menu to change it: the client, the
 * project, and whatever the caller adds under them. Mirrors the rule in
 * services/document-owner.ts, as DocumentOwnerFields does: with a client
 * chosen only its projects are offered, and a project brings its client.
 */
export function PlacePicker({ value, onChange, places, label, disabled = false, extra }: PlacePickerProps) {
	const button = useRef<HTMLButtonElement>(null);
	const [at, setAt] = useState<{ x: number; y: number } | null>(null);
	const names = placeNames(places, { clientId: value.clientId || null, projectId: value.projectId || null });

	function open() {
		const rect = button.current?.getBoundingClientRect();
		if (rect) setAt({ x: rect.right, y: rect.bottom + 6 });
	}

	return (
		<>
			<button
				ref={button}
				type="button"
				aria-label={label}
				aria-haspopup="dialog"
				aria-expanded={at !== null}
				disabled={disabled}
				onClick={() => (at ? setAt(null) : open())}
				className={`inline-flex h-[32px] min-w-0 max-w-[320px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--line)] pl-1.5 pr-2 text-base transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] disabled:opacity-50 ${
					at ? "bg-[var(--hover)]" : "bg-[var(--surface)]"
				}`}
			>
				<PlaceLabel client={names.client} project={names.project} />
				<span
					aria-hidden
					className={`flex text-[var(--ink-muted)] transition-transform duration-[var(--duration-quick)] ease-[var(--ease-smooth)] ${at ? "rotate-180" : ""}`}
				>
					<Icon name="chevron-down" size={16} />
				</span>
			</button>
			{at ? (
				<PlaceMenu
					at={at}
					value={value}
					places={places}
					onChange={onChange}
					onClose={() => setAt(null)}
					{...(extra ? { extra } : {})}
				/>
			) : null}
		</>
	);
}
