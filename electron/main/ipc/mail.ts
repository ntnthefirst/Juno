/**
 * Mail channels. Thin: accounts in ../services/mail-accounts.ts, folders in
 * mail-folders.ts, the reader in mail-threads.ts, the engine in mail-sync.ts.
 *
 * Note what is absent. No channel returns a password, and no channel takes a
 * path: attachments are addressed by id and resolved inside the mail folder.
 */
import { BrowserWindow, dialog, ipcMain, shell } from "electron";
import { copyFileSync } from "node:fs";
import type {
	ComposeBlockContext,
	ComposeBlockInput,
	ComposeBlockKind,
	MailWritingSettings,
	ComposeBlockPatch,
	GoogleFontRequest,
	MailAccountInput,
	MailBlockConversion,
	MailAccountPatch,
	MailProviderId,
	MailDraftInput,
	MailDraftPatch,
	MailOutboxListQuery,
	MailRuleInput,
	MailRulePatch,
	MailRuleRunQuery,
	MailReplyMode,
	MailLayoutPreviewInput,
	MailThreadIdsQuery,
	MailThreadListQuery,
	StyledDraftInput,
	StyledSourceKind,
	StyledSourceQuery,
} from "../../shared/types";
import * as actions from "../services/mail-actions";
import * as accounts from "../services/mail-accounts";
import { guess as guessAutoconfig, resolveByMx } from "../services/mail-autoconfig";
import { openPasswordPage, openProviderPage } from "../services/mail-provider-pages";
import { chooseAccountPicture } from "../services/mail-account-picture-actions";
import * as accountPictures from "../services/mail-account-pictures";
import * as signIns from "../services/mail-sign-in";
import * as blocks from "../services/mail-blocks";
import * as followups from "../services/mail-followup-events";
import * as snoozes from "../services/mail-snooze";
import * as watches from "../services/mail-watches";
import * as writing from "../services/mail-writing";
import * as folders from "../services/mail-folders";
import * as fonts from "../services/mail-fonts";
import * as pictures from "../services/mail-pictures";
import type { MailFolderInput } from "../services/mail-folders";
import * as outbox from "../services/mail-outbox";
import * as outboxFiles from "../services/mail-outbox-files";
import * as outboxPicker from "../services/mail-outbox-picker";
import * as purgeMail from "../services/mail-purge";
import * as recipients from "../services/mail-recipients";
import * as rules from "../services/mail-rules";
import { isHttpsLink } from "../../shared/mail-link";
import * as sender from "../services/mail-send";
import * as styled from "../services/mail-styled";
import * as sync from "../services/mail-sync";
import * as templates from "../services/mail-templates";
import * as threads from "../services/mail-threads";

export function registerMailIpc(): void {
	ipcMain.handle("mail.accounts.guess", (_event, email: string, provider: MailProviderId | null) =>
		guessAutoconfig(email, provider),
	);
	ipcMain.handle("mail.accounts.lookUp", (_event, email: string) => resolveByMx(email));
	ipcMain.handle("mail.accounts.list", () => accounts.list());
	ipcMain.handle("mail.accounts.get", (_event, id: string) => accounts.get(id));
	ipcMain.handle("mail.accounts.create", (_event, input: MailAccountInput) => accounts.create(input));
	ipcMain.handle("mail.accounts.update", (_event, id: string, patch: MailAccountPatch) =>
		accounts.update(id, patch),
	);
	ipcMain.handle("mail.accounts.remove", (_event, id: string) => accounts.remove(id));
	ipcMain.handle("mail.accounts.removed", () => purgeMail.removedAccounts());
	ipcMain.handle("mail.accounts.purge", (_event, id: string, confirmEmail: string) =>
		purgeMail.purge(id, confirmEmail),
	);
	ipcMain.handle("mail.accounts.test", (_event, input: Parameters<typeof accounts.test>[0]) =>
		accounts.test(input),
	);
	ipcMain.handle("mail.accounts.testSmtp", (_event, input: Parameters<typeof accounts.testSmtp>[0]) =>
		accounts.testSmtp(input),
	);
	ipcMain.handle("mail.accounts.connect", (_event, input: MailAccountInput) => accounts.connect(input));
	ipcMain.handle("mail.accounts.changePassword", (_event, id: string, password: string) =>
		accounts.changePassword(id, password),
	);
	// The picture is interface only, like a file picked in a dialog: no tool sets or reads it.
	ipcMain.handle("mail.accounts.choosePicture", (_event, id: string) => chooseAccountPicture(id));
	ipcMain.handle("mail.accounts.removePicture", (_event, id: string) => accountPictures.remove(id));
	ipcMain.handle("mail.accounts.openPasswordPage", (_event, provider: MailProviderId) => openPasswordPage(provider));
	ipcMain.handle("mail.accounts.openProviderPage", (_event, provider: MailProviderId) => openProviderPage(provider));
	// Signing in is a person in their own browser, so these three are IPC only.
	// No MCP tool starts a sign-in or sees a token (security.md section 9).
	ipcMain.handle("mail.accounts.signInWithMicrosoft", (_event, email: string) => signIns.signIn(email));
	ipcMain.handle("mail.accounts.cancelSignIn", () => signIns.cancelSignIn());
	ipcMain.handle("mail.accounts.signInAgain", (_event, id: string) => accounts.signInAgain(id));

	ipcMain.handle("mail.folders.list", (_event, accountId: string) => folders.list(accountId));
	ipcMain.handle("mail.folders.setSyncEnabled", (_event, id: string, enabled: boolean) =>
		folders.setSyncEnabled(id, enabled),
	);
	// Folder work reaches the server first, like filing does. Removing one
	// destroys mail, so the window asks with the count in front of the person.
	ipcMain.handle("mail.folders.create", (_event, input: MailFolderInput) => folders.create(input));
	ipcMain.handle("mail.folders.rename", (_event, id: string, name: string) => folders.rename(id, name));
	ipcMain.handle("mail.folders.remove", (_event, id: string) => folders.remove(id));

	ipcMain.handle("mail.recipients.suggest", (_event, term: string, limit?: number) =>
		recipients.suggest(term, limit === undefined ? {} : { limit }),
	);
	ipcMain.handle("mail.recipients.clientsFor", (_event, addresses: string[]) =>
		recipients.clientsFor(addresses),
	);

	ipcMain.handle("mail.sync.run", (_event, accountId?: string) =>
		accountId ? sync.syncAccount(accountId).then((s) => [s]) : sync.syncAll(),
	);
	ipcMain.handle("mail.sync.status", () => sync.status());

	ipcMain.handle("mail.threads.list", (_event, query?: MailThreadListQuery) =>
		threads.listThreads(query ?? {}),
	);
	ipcMain.handle("mail.threads.listIds", (_event, query?: MailThreadIdsQuery) =>
		threads.listThreadIds(query ?? {}),
	);
	ipcMain.handle("mail.threads.get", (_event, id: string) => threads.getThread(id));
	ipcMain.handle("mail.threads.linkClient", (_event, id: string, clientId: string) =>
		threads.linkClient(id, clientId),
	);
	ipcMain.handle("mail.threads.unlinkClient", (_event, id: string) => threads.unlinkClient(id));
	ipcMain.handle("mail.threads.linkProject", (_event, id: string, projectId: string | null) =>
		threads.linkProject(id, projectId),
	);
	ipcMain.handle("mail.threads.countDrafts", (_event, accountId?: string) => threads.countDrafts(accountId));
	ipcMain.handle("mail.threads.countForClient",(_event, clientId: string) =>
		threads.countForClient(clientId),
	);

	ipcMain.handle("mail.threads.snooze", (_event, id: string, until: string) => snoozes.snooze(id, until));
	ipcMain.handle("mail.threads.wake", (_event, id: string) => snoozes.wake(id));
	ipcMain.handle("mail.threads.seenReturn", (_event, id: string) => snoozes.markReturnSeen(id));
	ipcMain.handle("mail.watches.list", () => watches.list());
	ipcMain.handle("mail.watches.stop", (_event, id: string) => watches.stop(id));

	// Filing. Each of these reaches the server before it touches a local row,
	// so nothing here is quietly undone by the next sync. The window confirms
	// deleteForever with a count first; the agent's route to the same service
	// is parked for approval by the generic gate.
	ipcMain.handle("mail.file.archive", (_event, threadIds: string[]) => actions.archiveThreads(threadIds));
	ipcMain.handle("mail.file.trash", (_event, threadIds: string[]) => actions.trashThreads(threadIds));
	ipcMain.handle("mail.file.junk", (_event, threadIds: string[]) => actions.junkThreads(threadIds));
	ipcMain.handle("mail.file.moveToFolder", (_event, threadIds: string[], folderId: string) =>
		actions.moveThreads(threadIds, { folderId }),
	);
	ipcMain.handle("mail.file.deleteForever", (_event, threadIds: string[]) =>
		actions.deleteThreadsForever(threadIds),
	);
	ipcMain.handle("mail.file.archiveMessages", (_event, messageIds: string[]) =>
		actions.archiveMessages(messageIds),
	);
	ipcMain.handle("mail.file.trashMessages", (_event, messageIds: string[]) => actions.trashMessages(messageIds));
	ipcMain.handle("mail.file.junkMessages", (_event, messageIds: string[]) => actions.junkMessages(messageIds));
	ipcMain.handle("mail.file.moveMessagesToFolder", (_event, messageIds: string[], folderId: string) =>
		actions.move(messageIds, { folderId }),
	);
	ipcMain.handle("mail.file.deleteMessagesForever", (_event, messageIds: string[]) =>
		actions.deleteForever(messageIds),
	);
	ipcMain.handle("mail.file.setSeen", (_event, messageIds: string[], seen: boolean) =>
		actions.setSeen(messageIds, seen),
	);
	ipcMain.handle("mail.file.setThreadsSeen", (_event, threadIds: string[], seen: boolean) =>
		actions.setThreadsSeen(threadIds, seen),
	);
	ipcMain.handle("mail.file.setFlagged", (_event, messageIds: string[], flagged: boolean) =>
		actions.setFlagged(messageIds, flagged),
	);
	ipcMain.handle("mail.file.setFolderSeen", (_event, folderId: string, seen: boolean) =>
		actions.setFolderSeen(folderId, seen),
	);
	// Emptying a folder destroys mail. The window says how much first.
	ipcMain.handle("mail.file.emptyFolder", (_event, folderId: string) => actions.emptyFolder(folderId));

	ipcMain.handle("mail.messages.get", (_event, id: string) => threads.getMessage(id));
	ipcMain.handle("mail.messages.body", (_event, id: string) => threads.getBody(id));

	// Opened only for the short list of plain document, image and media types
	// the service allows. The window offers it for a trusted sender or mail
	// the person sent.
	ipcMain.handle("mail.attachments.open", async (_event, id: string) => {
		const error = await shell.openPath(threads.openableAttachmentPath(id));
		if (error) throw new Error("No app on this machine could open that file. Use Save as instead.");
	});

	ipcMain.handle("mail.attachments.save", async (event, id: string) => {
		const { path, filename } = threads.attachmentPath(id);
		const owner = BrowserWindow.fromWebContents(event.sender);
		const result = owner
			? await dialog.showSaveDialog(owner, { defaultPath: filename })
			: await dialog.showSaveDialog({ defaultPath: filename });
		if (result.canceled || !result.filePath) return null;
		copyFileSync(path, result.filePath);
		return result.filePath;
	});

	ipcMain.handle("mail.openLink", async (_event, url: string) => {
		// security.md section 3: a link from a message reaches the shell on https
		// only, the same check the reader makes before it offers the button.
		if (!isHttpsLink(url)) {
			throw new Error("Juno only opens https links from a message. Copy the address to use it elsewhere.");
		}
		await shell.openExternal(url);
	});

	// Styled mail: what a new one starts from, and making one as a copy. It is a
	// draft afterwards, written and sent through mail.outbox like any other.
	ipcMain.handle("mail.styled.list", (_event, query?: StyledSourceQuery) => styled.styledSources(query ?? {}));
	ipcMain.handle("mail.styled.get", (_event, kind: StyledSourceKind, id: string) => styled.styledSource(kind, id));
	ipcMain.handle("mail.styled.preview", (_event, kind: StyledSourceKind, id: string) =>
		styled.styledPreview(kind, id),
	);
	ipcMain.handle("mail.styled.create", (_event, input: StyledDraftInput) => styled.createStyledDraft(input));
	ipcMain.handle("mail.styled.hideDesign", (_event, id: string) => styled.hideDesign(id));
	ipcMain.handle("mail.blocks.list", (_event, kind?: ComposeBlockKind) => blocks.list(kind));
	ipcMain.handle("mail.blocks.get", (_event, id: string) => blocks.get(id));
	ipcMain.handle("mail.blocks.create", (_event, input: ComposeBlockInput) => blocks.create(input));
	ipcMain.handle("mail.blocks.update", (_event, id: string, patch: ComposeBlockPatch) =>
		blocks.update(id, patch),
	);
	ipcMain.handle("mail.blocks.remove", (_event, id: string) => blocks.remove(id));
	ipcMain.handle("mail.blocks.reorder", (_event, kind: ComposeBlockKind, ids: string[]) =>
		blocks.reorder(kind, ids),
	);
	ipcMain.handle("mail.writing.get", () => writing.get());
	ipcMain.handle("mail.writing.update", (_event, patch: Partial<MailWritingSettings>) => writing.update(patch));
	ipcMain.handle("mail.writing.words", () => writing.words());
	ipcMain.handle("mail.writing.addWord", (_event, word: string) => writing.addWord(word));
	ipcMain.handle("mail.writing.removeWord", (_event, word: string) => writing.removeWord(word));
	// The owner writing a rule is the one way a rule comes to exist; an agent goes
	// through the tools, which ask first.
	ipcMain.handle("mail.rules.list", (_event, accountId: string) => rules.list(accountId));
	ipcMain.handle("mail.rules.get", (_event, id: string) => rules.get(id));
	ipcMain.handle("mail.rules.create", (_event, input: MailRuleInput) => rules.create(input));
	ipcMain.handle("mail.rules.update", (_event, id: string, patch: MailRulePatch) => rules.update(id, patch));
	ipcMain.handle("mail.rules.remove", (_event, id: string) => rules.remove(id));
	ipcMain.handle("mail.rules.reorder", (_event, accountId: string, ids: string[]) =>
		rules.reorder(accountId, ids),
	);
	ipcMain.handle("mail.rules.describe", (_event, id: string) => rules.explain(id));
	ipcMain.handle("mail.rules.runs", (_event, query: MailRuleRunQuery) => rules.runs(query));

	ipcMain.handle("mail.blocks.resolve", (_event, context: ComposeBlockContext) => blocks.resolve(context));
	ipcMain.handle("mail.blocks.values", (_event, context: ComposeBlockContext) => blocks.valuesFor(context));
	ipcMain.handle("mail.blocks.render", (_event, id: string, context: ComposeBlockContext) =>
		blocks.render(id, context),
	);
	ipcMain.handle("mail.templates.parseBody", (_event, html: string) => templates.parseBody(html));
	ipcMain.handle("mail.templates.loadPicture", (_event, address: string) => pictures.loadPicture(address));
	ipcMain.handle("mail.templates.loadGoogleFont", (_event, request: GoogleFontRequest) => fonts.loadGoogleFont(request));
	ipcMain.handle("mail.templates.convertBlock", (_event, input: MailBlockConversion) => templates.convertBlock(input));
	ipcMain.handle("mail.templates.preview", (_event, input: MailLayoutPreviewInput) =>
		templates.previewLayout(input),
	);

	// The window's list keeps the bodies, as it always had them. An agent's list leaves them out.
	ipcMain.handle("mail.outbox.list", (_event, query?: MailOutboxListQuery) =>
		outbox.list({ ...(query ?? {}), withBody: true }),
	);
	ipcMain.handle("mail.outbox.get", (_event, id: string) => outbox.get(id));
	ipcMain.handle("mail.outbox.counts", (_event, accountId?: string) => outbox.counts(accountId));
	ipcMain.handle("mail.outbox.createDraft", (_event, input: MailDraftInput) => outbox.createDraft(input));
	ipcMain.handle("mail.outbox.updateDraft", (_event, id: string, patch: MailDraftPatch) =>
		outbox.updateDraft(id, patch),
	);
	ipcMain.handle("mail.outbox.replySeedOutgoing", (_event, outboxId: string, mode: MailReplyMode) =>
		outbox.replySeedForOutgoing(outboxId, { mode }),
	);
	ipcMain.handle("mail.outbox.replySeed", (_event, messageId: string, mode: MailReplyMode) =>
		outbox.replySeed(messageId, { mode }),
	);
	// A person pressed Send. This channel is only reachable from the window, and
	// an agent has no tool that reaches the queue at all (../mcp/mail-outbox.ts
	// writes drafts and nothing else).
	ipcMain.handle("mail.outbox.send", (_event, id: string, sendAfter?: string | null) =>
		outbox.requestSend(id, undefined, sendAfter ?? null),
	);
	ipcMain.handle("mail.outbox.sendNow", (_event, id: string) => outbox.sendNow(id));
	ipcMain.handle("mail.outbox.returnToDraft", (_event, id: string) => outbox.returnToDraft(id));
	ipcMain.handle("mail.outbox.retry", (_event, id: string) => outbox.retry(id));
	ipcMain.handle("mail.outbox.remove", (_event, id: string) => outbox.remove(id));
	// Several at once, from a selection in Drafts or Outbox. Sending is a
	// person's press here too, so it has no MCP twin either.
	ipcMain.handle("mail.outbox.sendMany", (_event, ids: string[]) => outbox.requestSendMany(ids));
	ipcMain.handle("mail.outbox.removeMany", (_event, ids: string[]) => outbox.removeMany(ids));
	// Files from this machine. No MCP twin on purpose: adding one takes a file
	// the person chose here, and no tool may take a path (mcp.md section 7).
	ipcMain.handle("mail.outbox.files.choose", (_event, outboxId: string) => outboxPicker.choose(outboxId));
	ipcMain.handle(
		"mail.outbox.files.add",
		(_event, outboxId: string, input: { fileName: string; data: Uint8Array; fileDate?: string }) =>
			outboxFiles.add(outboxId, input),
	);
	ipcMain.handle("mail.outbox.files.addFromProject", (_event, outboxId: string, assetId: string) =>
		outboxFiles.addFromProject(outboxId, assetId),
	);
	// The agent's way to the same files is mail.forward, which makes the draft and attaches them in one call.
	ipcMain.handle("mail.outbox.files.addOriginals", (_event, outboxId: string, originalId: string) =>
		outboxFiles.addOriginals(outboxId, originalId),
	);
	ipcMain.handle("mail.outbox.files.remove", (_event, fileId: string) => outboxFiles.remove(fileId));
	ipcMain.handle("mail.outbox.files.setKeep", (_event, fileId: string, keep: boolean) =>
		outboxFiles.setKeep(fileId, keep),
	);

	// Progress is pushed rather than polled, the same way the lock is.
	sync.onChange((status) => {
		for (const window of BrowserWindow.getAllWindows()) {
			if (!window.isDestroyed()) window.webContents.send("mail.syncChanged", status);
		}
	});
	sender.onChange((message) => {
		for (const window of BrowserWindow.getAllWindows()) {
			if (!window.isDestroyed()) window.webContents.send("mail.outboxChanged", message);
		}
	});
	// A draft an agent wrote opens in the editor, the way one a person started
	// would. The window decides what to do with it; nothing here sends it.
	outbox.onAgentDraft((message) => {
		for (const window of BrowserWindow.getAllWindows()) {
			if (!window.isDestroyed()) window.webContents.send("mail.agentDraft", message);
		}
	});
	// A draft autosaved, edited, returned to a draft, retried or removed: the sender never
	// touches these, so without this an open outbox list never learned about
	// them.
	// Something was snoozed, woke, or is no longer waited on, whoever did it.
	followups.onChange(() => {
		for (const window of BrowserWindow.getAllWindows()) {
			if (!window.isDestroyed()) window.webContents.send("mail.followupsChanged");
		}
	});
	outbox.onChange((message) => {
		for (const window of BrowserWindow.getAllWindows()) {
			if (!window.isDestroyed()) window.webContents.send("mail.outboxChanged", message);
		}
	});
}
