import { useCallback, useState } from "react";
import type { DocumentRecord } from "@shared/types";
import { usePublishBreadcrumb } from "../../app/breadcrumb-context";
import { TitleBarSlot } from "../../app/TitleBarSlot";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { MenuButton, type MenuItem } from "../../components/Menu";
import { Toast } from "../../components/Toast";
import { messageOf } from "../../lib/errors";
import { announceDocumentsChanged } from "../../lib/pdf-drop";
import { useScreenAction } from "../../lib/screen-actions";
import { accountantPeriods, localToday, type NamedPeriod } from "../accountant/periods";
import { DocumentTakeover } from "../documents/DocumentTakeover";
import { DocumentsPanel } from "../documents/DocumentsPanel";
import { takeoverLabel, type DocumentTakeoverRequest } from "../documents/takeover";

/**
 * The seventh place (decision 82): the owner's own files, the ones that
 * belong to no client and no project. A spreadsheet, the terms and
 * conditions, a logo, a checklist page. It is a client's Documents tab with
 * no client: the same list, the same keys, and New page and Add files in
 * the title bar and a paste keep what they make here.
 */
export function FilesScreen() {
	const [takeover, setTakeover] = useState<DocumentTakeoverRequest | null>(null);
	const [deleted, setDeleted] = useState<DocumentRecord | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [version, setVersion] = useState(0);
	const [search, setSearch] = useState("");
	// The period whose unsent files are on show in place of Files (decision 115).
	const [unsent, setUnsent] = useState<NamedPeriod | null>(null);

	const place = unsent ? [{ label: "Files", onSelect: () => setUnsent(null) }, { label: "Not sent to the accountant" }] : [{ label: "Files" }];
	usePublishBreadcrumb(
		takeover
			? [
					{ label: "Files", onSelect: () => (setTakeover(null), setUnsent(null)) },
					...(unsent ? [{ label: "Not sent to the accountant", onSelect: () => setTakeover(null) }] : []),
					{ label: takeoverLabel(takeover) },
				]
			: place,
	);

	// New in the title bar, Ctrl N and the palette make a page here and open it.
	const newPage = useCallback(async () => {
		try {
			const page = await window.juno.pages.create({ clientId: null, projectId: null });
			announceDocumentsChanged();
			setTakeover({ kind: "page", record: page.document });
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}, []);
	useScreenAction("files", (action) => {
		if (action === "new") void newPage();
	});

	// Everything kept in a period, from every client and project, as one ZIP
	// with a list in it: what an accountant asks for at the end of a quarter.
	const periods = accountantPeriods(localToday());
	const exportItems: MenuItem[] = periods.map((named, index) => ({
		id: named.id,
		label: `Export ${named.label.charAt(0).toLowerCase()}${named.label.slice(1)}`,
		icon: "export",
		separatorBefore: index === 0 || index === 2,
		onSelect: () => {
			void window.juno.accountant
				.exportPeriod(named.period)
				.then((result) => {
					if (!result) return;
					const left = result.missing.length;
					setNotice(
						`${result.files} ${result.files === 1 ? "file" : "files"} exported.${left > 0 ? ` ${left} had no file and ${left === 1 ? "is" : "are"} only in the list.` : ""}`,
					);
				})
				.catch((cause: unknown) => setNotice(messageOf(cause)));
		},
	}));

	// What never went to the accountant, for the two quarters a VAT return is about.
	const unsentItems: MenuItem[] = periods.slice(0, 2).map((named) => ({
		id: `unsent-${named.id}`,
		label: `Not sent to the accountant, ${named.id === "last-quarter" ? "last" : "this"} quarter`,
		icon: "forward",
		onSelect: () => setUnsent(named),
	}));

	if (takeover) {
		return (
			<DocumentTakeover
				request={takeover}
				onTitleChange={(title) =>
					setTakeover((current) => (current && current.record.title !== title ? { ...current, record: { ...current.record, title } } : current))
				}
				onClose={(sentence, gone) => {
					setTakeover(null);
					setVersion((value) => value + 1);
					if (gone) setDeleted(gone);
					else if (sentence) setNotice(sentence);
				}}
			/>
		);
	}

	return (
		<div className="relative h-full overflow-y-auto">
			<TitleBarSlot side="overflow">
				<MenuButton items={[...unsentItems, ...exportItems]} ariaLabel="For the accountant" icon="more" />
			</TitleBarSlot>
			<div className="flex w-full flex-col px-6 pt-4 pb-8">
				{unsent ? (
					<>
						<div className="mb-2">
							<Button size="dense" onClick={() => setUnsent(null)}>
								<Icon name="chevron-left" size={14} />
								Files
							</Button>
						</div>
						<DocumentsPanel
							key={`${unsent.id}:${version}`}
							scope={{ unsent: unsent.period }}
							name="the list"
							periodName={unsent.label.split(", ")[1]}
							onChanged={() => undefined}
							onTakeOver={setTakeover}
						/>
					</>
				) : (
					<DocumentsPanel
						key={version}
						scope={{ files: true }}
						name="Files"
						search={search}
						onSearch={setSearch}
						onChanged={() => undefined}
						onTakeOver={setTakeover}
					/>
				)}
			</div>
			{deleted ? (
				<Toast
					message={`${deleted.title} deleted.`}
					actionLabel="Undo"
					onAction={() => {
						const back = deleted;
						setDeleted(null);
						void window.juno.documents
							.restore(back.id)
							.then(() => setVersion((value) => value + 1))
							.catch((cause: unknown) => setNotice(messageOf(cause)));
					}}
					onDismiss={() => setDeleted(null)}
				/>
			) : notice ? (
				<Toast message={notice} onDismiss={() => setNotice(null)} />
			) : null}
		</div>
	);
}
