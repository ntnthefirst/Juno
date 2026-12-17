import { useId, useState, type FormEvent } from "react";
import type { ComposeBlock, ComposeBlockKind, ComposeBlockRule } from "@shared/types";
import { Button } from "../../../components/Button";
import { Field } from "../../../components/Field";
import { FormPage } from "../../../components/FormPage";
import { Icon } from "../../../components/Icon";
import { Segmented } from "../../../components/Segmented";
import { messageOf } from "../../../lib/errors";
import { RULE_CHOICES } from "../../mail/blocks/block-text";

type BlockFormProps = {
	/** The saved block, or null while writing a new one. */
	block: ComposeBlock | null;
	/** What a new one starts as. Read only when block is null. */
	newKind: ComposeBlockKind;
	onClose: () => void;
	onSaved: (saved: ComposeBlock) => void;
};

const OVERLINE = "mb-1.5 block text-overline text-[var(--ink-muted)] uppercase";

/**
 * One intro or outro: its name, its text as the client reads it, and the rule
 * for when it is added on its own. A page, because it has fields in it.
 */
export function BlockForm({ block, newKind, onClose, onSaved }: BlockFormProps) {
	const [kind, setKind] = useState<ComposeBlockKind>(block?.kind ?? newKind);
	const [name, setName] = useState(block?.name ?? "");
	const [body, setBody] = useState(block?.body ?? "");
	const [rule, setRule] = useState<ComposeBlockRule>(block?.rule ?? "manual");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const formId = useId();
	const textId = useId();

	const dirty = block
		? name !== block.name || body !== block.body || rule !== block.rule
		: name.trim() !== "" || body.trim() !== "";
	const canSave = name.trim() !== "" && body.trim() !== "" && dirty && !busy;

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (!canSave) return;
		setBusy(true);
		setError(null);
		try {
			const saved = block
				? await window.juno.mail.blocks.update(block.id, { name, body, rule })
				: await window.juno.mail.blocks.create({ kind, name, body, rule });
			onSaved(saved);
		} catch (cause: unknown) {
			setError(messageOf(cause));
			setBusy(false);
		}
	}

	return (
		<FormPage
			title={block ? block.name : kind === "intro" ? "New intro" : "New outro"}
			backLabel="Intros and outros"
			onBack={onClose}
			description="Plain text, as the client reads it. You can still change or remove it in the mail."
			actions={
				<>
					<Button onClick={onClose}>Cancel</Button>
					<Button type="submit" form={formId} variant="primary" disabled={!canSave}>
						{busy ? "Saving" : "Save"}
					</Button>
				</>
			}
		>
			<form id={formId} onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
				{block === null ? (
					<div>
						<span className={OVERLINE}>Kind</span>
						<Segmented
							label="Kind"
							value={kind}
							onChange={setKind}
							options={[
								{ id: "intro", label: "Intro" },
								{ id: "outro", label: "Outro" },
							]}
						/>
					</div>
				) : null}

				<Field
					label="Name"
					value={name}
					onChange={setName}
					placeholder={kind === "intro" ? "Greeting for clients" : "Sign-off"}
					required
				/>

				<div>
					<label htmlFor={textId} className="mb-1.5 block text-sm font-[var(--weight-medium)] text-[var(--ink)]">
						Text
					</label>
					{/* An older block may still hold a {{name}} token from when blocks had variables; it is filled in as before. */}
					<textarea
						id={textId}
						value={body}
						rows={2}
						onChange={(event) => setBody(event.target.value)}
						className="min-h-16 w-full resize-none rounded-[var(--radius-sm)] border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--ink)] [field-sizing:content] focus:border-[var(--focus)] focus:shadow-[inset_0_0_0_1px_var(--focus)]"
					/>
				</div>

				<div>
					<span className={OVERLINE}>When to add it</span>
					<div role="radiogroup" aria-label="When to add it" className="flex flex-col">
						{RULE_CHOICES.map((choice) => (
							<button
								key={choice.rule}
								type="button"
								role="radio"
								aria-checked={rule === choice.rule}
								onClick={() => setRule(choice.rule)}
								className="flex h-9 items-center gap-3 rounded-[var(--radius-md)] text-left text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
							>
								<span
									aria-hidden
									className={[
										"flex h-6 w-6 flex-none items-center justify-center rounded-[var(--radius-full)] border-[1.5px] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)]",
										rule === choice.rule
											? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
											: "border-[var(--line-strong)] bg-[var(--surface)] text-transparent",
									].join(" ")}
								>
									<Icon name="check" size={16} />
								</span>
								{choice.label}
							</button>
						))}
					</div>
					<p className="mt-2 max-w-[62ch] text-sm text-[var(--ink-muted)]">
						An intro or outro never sends anything by itself.
					</p>
				</div>

				{error ? (
					<p role="alert" data-selectable className="border-l-2 border-[var(--risk)] pl-3 text-sm text-[var(--risk)]">
						{error}
					</p>
				) : null}
			</form>
		</FormPage>
	);
}
