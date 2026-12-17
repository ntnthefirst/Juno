import { useCallback, useState, type DragEvent } from "react";
import type { ComposeBlock, ComposeBlockKind, SettingsTarget } from "@shared/types";
import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { Icon } from "../../../components/Icon";
import { IconButton } from "../../../components/IconButton";
import { RowsSkeleton } from "../../../components/RowsSkeleton";
import { messageOf } from "../../../lib/errors";
import { useLoaded } from "../../../lib/use-loaded";
import { KIND_LABEL, moveBefore, moveBy, RULE_DESCRIPTION } from "../../mail/blocks/block-text";
import { PageHeader } from "../PageHeader";
import type { SettingsPage } from "../pages";
import { Section, SectionError } from "../Section";
import { PAGE_PADDING } from "../section-layout";
import { BlockForm } from "./BlockForm";

type IntrosPageProps = {
	/** The page whose title is drawn here, because the form replaces the whole page, header included. */
	page: SettingsPage;
	onSaved: (message: string) => void;
	/** Where the composer sent this page: one block, or a new one of a kind. */
	target?: { value: SettingsTarget; nonce: number } | null;
};

/** The block being edited: a saved one, or one that does not exist yet. */
type Editing = { id: string } | { newKind: ComposeBlockKind };

const KINDS: ComposeBlockKind[] = ["intro", "outro"];
const DRAG_TYPE = "application/x-juno-mail-block";

/**
 * Intros and outros, in the order that decides which one wins when two match.
 * Dragging a row changes the order, and so does Alt with the arrow keys, as it
 * does for mailbox rules. Opening one is a form page in place of the list.
 */
export function IntrosPage({ page, onSaved, target = null }: IntrosPageProps) {
	const load = useCallback(() => window.juno.mail.blocks.list(), []);
	const loaded = useLoaded(load);
	const { reload } = loaded;
	const blocks = loaded.status === "ready" ? loaded.value : null;

	const [editing, setEditing] = useState<Editing | null>(null);
	const [removing, setRemoving] = useState<ComposeBlock | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [dragging, setDragging] = useState<string | null>(null);
	const [over, setOver] = useState<string | null>(null);
	// A target is acted on once, while rendering, so the form it asks for paints
	// on the same frame rather than after an effect.
	const [seenTarget, setSeenTarget] = useState(0);
	if (target && target.nonce !== seenTarget) {
		setSeenTarget(target.nonce);
		if (target.value.kind === "block") setEditing({ id: target.value.blockId });
		else if (target.value.kind === "new-block") setEditing({ newKind: target.value.blockKind });
		else setEditing(null);
	}

	async function run(work: () => Promise<unknown>) {
		try {
			await work();
			setError(null);
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
		reload();
	}

	const editingBlock = editing && "id" in editing ? (blocks?.find((block) => block.id === editing.id) ?? null) : null;
	// A block asked for by id is drawn once the list has it. One that has gone
	// since leaves the list showing.
	if (editing && ("newKind" in editing || editingBlock)) {
		return (
			<BlockForm
				key={editingBlock ? editingBlock.id : `new:${"newKind" in editing ? editing.newKind : ""}`}
				block={editingBlock}
				newKind={"newKind" in editing ? editing.newKind : "intro"}
				onClose={() => setEditing(null)}
				onSaved={(saved) => {
					setEditing(null);
					onSaved(`${saved.name} saved.`);
					reload();
				}}
			/>
		);
	}

	return (
		<div className={PAGE_PADDING}>
			<PageHeader page={page} />
			<div>
				<Section
					title="Intros and outros"
					anchor="mail-blocks"
					description="Lines added at the start and end of a mail. Each has a rule for when it is added for you, and when two match, the higher one wins."
				>
					{loaded.status === "error" ? (
						<SectionError message={loaded.message} />
					) : blocks === null ? (
						<RowsSkeleton rows={4} />
					) : (
						<div className="flex flex-col gap-6">
							{KINDS.map((kind) => {
								const rows = blocks.filter((block) => block.kind === kind);
								const ids = rows.map((row) => row.id);
								const reorder = (next: string[]) => {
									if (next.join() !== ids.join()) void run(() => window.juno.mail.blocks.reorder(kind, next));
								};
								return (
									<section key={kind} aria-label={`${KIND_LABEL[kind]}s`}>
										<div className="mb-1 flex items-center justify-between gap-4">
											<h2 className="text-overline text-[var(--ink-muted)] uppercase">{KIND_LABEL[kind]}s</h2>
											<Button variant="quiet" size="dense" onClick={() => setEditing({ newKind: kind })}>
												<Icon name="add" size={14} />
												New {kind}
											</Button>
										</div>
										{rows.length === 0 ? (
											<p className="py-2 text-[var(--ink-muted)]">No {kind}s yet.</p>
										) : (
											<ol aria-label={`${KIND_LABEL[kind]}s in the order that wins`} className="flex flex-col">
												{rows.map((block, index) => (
													<li
														key={block.id}
														draggable
														onDragStart={(event: DragEvent) => {
															event.dataTransfer.setData(DRAG_TYPE, block.id);
															event.dataTransfer.effectAllowed = "move";
															setDragging(block.id);
														}}
														onDragEnd={() => {
															setDragging(null);
															setOver(null);
														}}
														onDragOver={(event) => {
															// A block only moves among its own kind.
															if (!dragging || !ids.includes(dragging)) return;
															event.preventDefault();
															setOver(block.id);
														}}
														onDrop={(event) => {
															event.preventDefault();
															const source = event.dataTransfer.getData(DRAG_TYPE);
															setDragging(null);
															setOver(null);
															reorder(moveBefore(ids, source, block.id));
														}}
														onKeyDown={(event) => {
															if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
															event.preventDefault();
															reorder(moveBy(ids, block.id, event.key === "ArrowUp" ? -1 : 1));
														}}
														className={`relative flex min-h-[var(--row-height)] items-center gap-2 border-b border-[var(--line)]/60 py-1.5 last:border-b-0 ${dragging === block.id ? "opacity-50" : ""}`}
													>
														{over === block.id && dragging !== block.id ? (
															<span
																aria-hidden
																className="absolute -top-px right-2 left-2 h-0.5 rounded-[var(--radius-full)] bg-[var(--accent)]"
															/>
														) : null}
														<span
															aria-hidden
															className="tabular w-5 flex-none cursor-grab text-center text-sm text-[var(--ink-muted)]"
														>
															{index + 1}
														</span>
														<button
															type="button"
															onClick={() => setEditing({ id: block.id })}
															className="flex min-w-0 flex-1 flex-col items-start rounded-[var(--radius-md)] px-2 py-1 text-left transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
														>
															<span className="max-w-full truncate text-base font-[var(--weight-medium)]">{block.name}</span>
															<span className="max-w-full truncate text-sm text-[var(--ink-muted)]">
																{RULE_DESCRIPTION[block.rule]}
															</span>
														</button>
														<IconButton icon="edit" label={`Edit ${block.name}`} onClick={() => setEditing({ id: block.id })} />
														<IconButton icon="remove" label={`Delete ${block.name}`} danger onClick={() => setRemoving(block)} />
													</li>
												))}
											</ol>
										)}
									</section>
								);
							})}
						</div>
					)}
					<SectionError message={error} />
				</Section>
			</div>

			{removing ? (
				<Dialog title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)} width="narrow">
					<p className="text-[var(--ink)]">
						This removes the {removing.kind} from the list. Mails that already contain its text keep it.
					</p>
					<div className="mt-4 flex justify-end gap-2">
						<Button onClick={() => setRemoving(null)}>Cancel</Button>
						<Button
							variant="danger"
							onClick={() => {
								const block = removing;
								setRemoving(null);
								void run(async () => {
									await window.juno.mail.blocks.remove(block.id);
									onSaved(`${block.name} deleted.`);
								});
							}}
						>
							Delete
						</Button>
					</div>
				</Dialog>
			) : null}
		</div>
	);
}
