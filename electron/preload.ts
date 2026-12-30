/**
 * The bridge, and the entire surface the renderer has.
 *
 * Two rules this file exists to keep:
 * - It exposes methods, never `ipcRenderer` itself. Handing the renderer a
 *   general-purpose `invoke` would make the allow-list in
 *   main/ipc/lock-guard.ts pointless and let any future renderer bug reach any
 *   channel.
 * - Nothing here returns a credential. `lock.unlock` offers a secret and gets a
 *   yes or no back. There is no method that reads one.
 *
 * The shape is checked against JunoApi at the bottom, so a channel that drifts
 * from the contract fails the typecheck rather than at runtime.
 */
import { contextBridge, ipcRenderer } from "electron";
import type { JunoApi } from "./shared/api";
import type {
	AgentAction,
	AutomationRun,
	ChildClosedInfo,
	DocumentsChanged,
	LockState,
	MailOutboxMessage,
	MailSyncStatus,
	ProjectRun,
	RunningTimer,
	SettingsSection,
	SettingsTarget,
	ThemeSetting,
	UpdateStatus,
} from "./shared/types";

const call = <T>(channel: string, ...args: unknown[]): Promise<T> =>
	ipcRenderer.invoke(channel, ...args) as Promise<T>;

const api: JunoApi = {
	app: {
		info: () => call("app.info"),
		edit: {
			cut: () => call("app.edit.cut"),
			copy: () => call("app.edit.copy"),
			paste: () => call("app.edit.paste"),
			pasteAsText: () => call("app.edit.pasteAsText"),
			selectAll: () => call("app.edit.selectAll"),
		},
	},

	menu: {
		show: (request) => call("menu.show", request),
		setIcons: (icons) => call("menu.setIcons", icons),
	},
	spelling: {
		composer: (open) => call("spelling.composer", open),
		useLanguage: (language) => call("spelling.useLanguage", language),
		atPointer: () => call("spelling.atPointer"),
	},
	window: {
		openSettings: (section, target) => call("window.openSettings", section, target),
		closeSettings: () => call("window.closeSettings"),
		isSettingsOpen: () => call("window.isSettingsOpen"),
		onShowSection: (listener) => {
			const handler = (
				_event: Electron.IpcRendererEvent,
				section: SettingsSection,
				target: SettingsTarget | null,
			) => listener(section, target ?? null);
			ipcRenderer.on("settings.showSection", handler);
			return () => {
				ipcRenderer.off("settings.showSection", handler);
			};
		},
		onChildClosed: (listener) => {
			const handler = (_event: Electron.IpcRendererEvent, info?: ChildClosedInfo) =>
				listener(info ?? { created: null, changed: null });
			ipcRenderer.on("window.childClosed", handler);
			return () => {
				ipcRenderer.off("window.childClosed", handler);
			};
		},
		takeShellRequest: () => call("window.takeShellRequest"),
		onShellRequest: (listener) => {
			const handler = () => listener();
			ipcRenderer.on("window.shellRequest", handler);
			return () => {
				ipcRenderer.off("window.shellRequest", handler);
			};
		},
		openNewRecord: (kind, prefill) => call("window.openNewRecord", kind, prefill),
		closeNewRecord: (created) => call("window.closeNewRecord", created),
		showWalkthrough: () => call("window.showWalkthrough"),
	},

	clients: {
		list: (query) => call("clients.list", query),
		get: (id) => call("clients.get", id),
		create: (input) => call("clients.create", input),
		update: (id, patch) => call("clients.update", id, patch),
		remove: (id) => call("clients.remove", id),
		restore: (id) => call("clients.restore", id),
		archiveMany: (ids) => call("clients.archiveMany", ids),
		removeMany: (ids) => call("clients.removeMany", ids),
		restoreMany: (ids) => call("clients.restoreMany", ids),
		timeline: (query) => call("clients.timeline", query),
		timelineCounts: (clientId) => call("clients.timelineCounts", clientId),
	},

	clientNotes: {
		listForClient: (clientId) => call("clientNotes.listForClient", clientId),
		get: (id) => call("clientNotes.get", id),
		create: (input) => call("clientNotes.create", input),
		update: (id, patch) => call("clientNotes.update", id, patch),
		remove: (id) => call("clientNotes.remove", id),
		restore: (id) => call("clientNotes.restore", id),
	},

	contacts: {
		listForClient: (clientId) => call("contacts.listForClient", clientId),
		create: (input) => call("contacts.create", input),
		update: (id, patch) => call("contacts.update", id, patch),
		remove: (id) => call("contacts.remove", id),
		restore: (id) => call("contacts.restore", id),
		setPrimary: (id) => call("contacts.setPrimary", id),
	},

	clientEmails: {
		listForClient: (clientId) => call("clientEmails.listForClient", clientId),
		create: (input) => call("clientEmails.create", input),
		update: (id, patch) => call("clientEmails.update", id, patch),
		remove: (id) => call("clientEmails.remove", id),
		restore: (id) => call("clientEmails.restore", id),
		setPrimary: (id) => call("clientEmails.setPrimary", id),
	},

	clientLinks: {
		listForClient: (clientId) => call("clientLinks.listForClient", clientId),
		create: (input) => call("clientLinks.create", input),
		update: (id, patch) => call("clientLinks.update", id, patch),
		remove: (id) => call("clientLinks.remove", id),
		restore: (id) => call("clientLinks.restore", id),
		open: (id) => call("clientLinks.open", id),
	},
	clientPhones: {
		listForClient: (clientId) => call("clientPhones.listForClient", clientId),
		create: (input) => call("clientPhones.create", input),
		update: (id, patch) => call("clientPhones.update", id, patch),
		remove: (id) => call("clientPhones.remove", id),
		restore: (id) => call("clientPhones.restore", id),
		setPrimary: (id) => call("clientPhones.setPrimary", id),
	},

	clientAddresses: {
		listForClient: (clientId) => call("clientAddresses.listForClient", clientId),
		create: (input) => call("clientAddresses.create", input),
		update: (id, patch) => call("clientAddresses.update", id, patch),
		remove: (id) => call("clientAddresses.remove", id),
		restore: (id) => call("clientAddresses.restore", id),
		setPrimary: (id) => call("clientAddresses.setPrimary", id),
	},

	time: {
		list: (projectId) => call("time.list", projectId),
		total: (projectId) => call("time.total", projectId),
		running: () => call("time.running"),
		start: (projectId, note) => call("time.start", projectId, note),
		stop: (note) => call("time.stop", note),
		create: (input) => call("time.create", input),
		update: (id, patch) => call("time.update", id, patch),
		remove: (id) => call("time.remove", id),
		exportCsv: (query) => call("time.exportCsv", query),
		onRunningChange: (listener) => {
			const handler = (_event: Electron.IpcRendererEvent, running: RunningTimer | null) =>
				listener(running);
			ipcRenderer.on("time.runningChanged", handler);
			return () => {
				ipcRenderer.off("time.runningChanged", handler);
			};
		},
	},

	pages: {
		get: (id) => call("pages.get", id),
		create: (input) => call("pages.create", input),
		update: (id, patch) => call("pages.update", id, patch),
		replaceText: (id, find, replacement) => call("pages.replaceText", id, find, replacement),
		chooseImage: (id) => call("pages.chooseImage", id),
		openLink: (url) => call("pages.openLink", url),
	},

	projects: {
		list: (query) => call("projects.list", query),
		get: (id) => call("projects.get", id),
		create: (input) => call("projects.create", input),
		update: (id, patch) => call("projects.update", id, patch),
		remove: (id) => call("projects.remove", id),
		restore: (id) => call("projects.restore", id),
		archive: (id) => call("projects.archive", id),
		archiveMany: (ids) => call("projects.archiveMany", ids),
		removeMany: (ids) => call("projects.removeMany", ids),
		restoreMany: (ids) => call("projects.restoreMany", ids),
		timeline: (query) => call("projects.timeline", query),
		storage: (id) => call("projects.storage", id),
		setStorage: (id, choice) => call("projects.setStorage", id, choice),
		chooseStorageFolder: (id, move) => call("projects.chooseStorageFolder", id, move),
		useAppStorage: (id, move) => call("projects.useAppStorage", id, move),
		openStorageFolder: (id) => call("projects.openStorageFolder", id),
		chooseLocalFolder: () => call("projects.chooseLocalFolder"),
		openLocalFolder: (id) => call("projects.openLocalFolder", id),
		setCover: (id, assetId) => call("projects.setCover", id, assetId),

		amountsDue: {
			list: (projectId) => call("projects.amountsDue.list", projectId),
			listOpen: (query) => call("projects.amountsDue.listOpen", query),
			create: (input) => call("projects.amountsDue.create", input),
			update: (id, patch) => call("projects.amountsDue.update", id, patch),
			markPaid: (id, paidOn) => call("projects.amountsDue.markPaid", id, paidOn),
			reopen: (id) => call("projects.amountsDue.reopen", id),
			remove: (id) => call("projects.amountsDue.remove", id),
			draftReminder: (id, options) => call("projects.amountsDue.draftReminder", id, options),
		},
		links: {
			list: (projectId) => call("projects.links.list", projectId),
			create: (input) => call("projects.links.create", input),
			update: (id, patch) => call("projects.links.update", id, patch),
			remove: (id) => call("projects.links.remove", id),
			reorder: (projectId, orderedIds) => call("projects.links.reorder", projectId, orderedIds),
			open: (id) => call("projects.links.open", id),
		},

		assets: {
			list: (projectId) => call("projects.assets.list", projectId),
			choose: (projectId, storage) => call("projects.assets.choose", projectId, storage),
			addFromMail: (projectId, attachmentId) => call("projects.assets.addFromMail", projectId, attachmentId),
			update: (id, patch) => call("projects.assets.update", id, patch),
			remove: (id) => call("projects.assets.remove", id),
			restore: (id) => call("projects.assets.restore", id),
			reorder: (projectId, orderedIds) => call("projects.assets.reorder", projectId, orderedIds),
			open: (id) => call("projects.assets.open", id),
		},

		commands: {
			list: (projectId) => call("projects.commands.list", projectId),
			create: (input) => call("projects.commands.create", input),
			update: (id, patch) => call("projects.commands.update", id, patch),
			remove: (id) => call("projects.commands.remove", id),
			reorder: (projectId, orderedIds) =>
				call("projects.commands.reorder", projectId, orderedIds),
		},

		runs: {
			list: (projectId) => call("projects.runs.list", projectId),
			start: (commandId) => call("projects.runs.start", commandId),
			stop: (commandId) => call("projects.runs.stop", commandId),
			clear: (commandId) => call("projects.runs.clear", commandId),
			onChange: (listener) => {
				const handler = (_event: Electron.IpcRendererEvent, run: ProjectRun) => listener(run);
				ipcRenderer.on("projects.runChanged", handler);
				return () => {
					ipcRenderer.off("projects.runChanged", handler);
				};
			},
		},
	},

	reference: {
		listSets: () => call("reference.listSets"),
		getSet: (key) => call("reference.getSet", key),
		createItem: (input) => call("reference.createItem", input),
		updateItem: (id, patch) => call("reference.updateItem", id, patch),
		hideItem: (id) => call("reference.hideItem", id),
		unhideItem: (id) => call("reference.unhideItem", id),
		usage: (id) => call("reference.usage", id),
		reorder: (setId, orderedIds) => call("reference.reorder", setId, orderedIds),
		resetSet: (key, userItems) => call("reference.resetSet", key, userItems),
		resetAll: (userItems) => call("reference.resetAll", userItems),
	},

	settings: {
		get: () => call("settings.get"),
		getSignaturePath: () => call("settings.getSignaturePath"),
		getSignatureImage: () => call("settings.getSignatureImage"),
		chooseSignature: () => call("settings.chooseSignature"),
		clearSignature: () => call("settings.clearSignature"),
		getDocumentsFolder: () => call("settings.getDocumentsFolder"),
		chooseDocumentsFolder: () => call("settings.chooseDocumentsFolder"),
		resetDocumentsFolder: () => call("settings.resetDocumentsFolder"),
		getTheme: () => call("settings.getTheme"),
		getProjectsView: () => call("settings.getProjectsView"),
		setProjectsView: (patch) => call("settings.setProjectsView", patch),
		setTheme: (theme) => call("settings.setTheme", theme),
		themeApplied: () => call("settings.themeApplied"),
		onThemeChange: (listener) => {
			const handler = (_event: Electron.IpcRendererEvent, theme: ThemeSetting) => listener(theme);
			ipcRenderer.on("settings.themeChanged", handler);
			return () => {
				ipcRenderer.off("settings.themeChanged", handler);
			};
		},
		getAccountingTool: () => call("settings.getAccountingTool"),
		setAccountingTool: (patch) => call("settings.setAccountingTool", patch),
		getVatReturns: () => call("settings.getVatReturns"),
		setVatReturns: (patch) => call("settings.setVatReturns", patch),
		getOwner: () => call("settings.getOwner"),
		setOwner: (patch) => call("settings.setOwner", patch),
		addOwnerEmail: (input) => call("settings.addOwnerEmail", input),
		updateOwnerEmail: (id, patch) => call("settings.updateOwnerEmail", id, patch),
		removeOwnerEmail: (id) => call("settings.removeOwnerEmail", id),
		addOwnerPhone: (input) => call("settings.addOwnerPhone", input),
		updateOwnerPhone: (id, patch) => call("settings.updateOwnerPhone", id, patch),
		removeOwnerPhone: (id) => call("settings.removeOwnerPhone", id),
	},

	desktop: {
		get: () => call("desktop.get"),
		update: (patch) => call("desktop.update", patch),
	},
	updates: {
		status: () => call("updates.status"),
		check: () => call("updates.check"),
		install: () => call("updates.install"),
		setAutoInstall: (value) => call("updates.setAutoInstall", value),
		releaseNotes: () => call("updates.releaseNotes"),
		onChange: (listener) => {
			const handler = (_event: Electron.IpcRendererEvent, status: UpdateStatus) => listener(status);
			ipcRenderer.on("updates.changed", handler);
			return () => {
				ipcRenderer.off("updates.changed", handler);
			};
		},
	},

	lock: {
		state: () => call("lock.state"),
		getSettings: () => call("lock.getSettings"),
		setSettings: (patch) => call("lock.setSettings", patch),
		configure: (input) => call("lock.configure", input),
		disable: (currentSecret) => call("lock.disable", currentSecret),
		lock: () => call("lock.lock"),
		unlock: (secret) => call("lock.unlock", secret),
		onChange: (listener) => {
			const handler = (_event: Electron.IpcRendererEvent, state: LockState) => listener(state);
			ipcRenderer.on("lock.changed", handler);
			return () => {
				ipcRenderer.off("lock.changed", handler);
			};
		},
	},

	backup: {
		create: () => call("backup.create"),
		list: () => call("backup.list"),
		restore: (path) => call("backup.restore", path),
		revealFolder: () => call("backup.revealFolder"),
	},

	search: {
		global: (term, limit) => call("search.global", term, limit),
		query: (input) => call("search.query", input),
	},

	suggestions: {
		forMessage: (messageId) => call("suggestions.forMessage", messageId),
		dismiss: (messageId, kind) => call("suggestions.dismiss", messageId, kind),
		accept: (messageId, kind) => call("suggestions.accept", messageId, kind),
		sources: {
			get: () => call("suggestions.sources.get"),
			set: (patch) => call("suggestions.sources.set", patch),
		},
	},
	recent: {
		list: () => call("recent.list"),
		touch: (kind, recordId) => call("recent.touch", kind, recordId),
		clear: () => call("recent.clear"),
	},

	agent: {
		server: {
			status: () => call("agent.server.status"),
			setEnabled: (enabled) => call("agent.server.setEnabled", enabled),
			setBackground: (background) => call("agent.server.setBackground", background),
			setPort: (port) => call("agent.server.setPort", port),
		},
		claudeDesktop: {
			connect: () => call("agent.claudeDesktop.connect"),
		},
		tools: () => call("agent.tools"),
		permissions: {
			get: () => call("agent.permissions.get"),
			set: (patch) => call("agent.permissions.set", patch),
		},
		instructions: {
			get: () => call("agent.instructions.get"),
			set: (instructions) => call("agent.instructions.set", instructions),
		},
		connections: {
			list: () => call("agent.connections.list"),
			revoke: (id) => call("agent.connections.revoke", id),
			createToken: (name) => call("agent.connections.createToken", name),
			onChange: (listener) => {
				const handler = () => listener();
				ipcRenderer.on("agent.connectionsChanged", handler);
				return () => {
					ipcRenderer.off("agent.connectionsChanged", handler);
				};
			},
		},
		pairing: {
			list: () => call("agent.pairing.list"),
			answer: (id, code) => call("agent.pairing.answer", id, code),
			deny: (id) => call("agent.pairing.deny", id),
		},
		actions: {
			list: (query) => call("agent.actions.list", query),
			get: (id) => call("agent.actions.get", id),
			forDraft: (draftId) => call("agent.actions.forDraft", draftId),
			pendingCount: () => call("agent.actions.pendingCount"),
			approve: (id, options) => call("agent.actions.approve", id, options),
			grantOptions: (id, choice) => call("agent.actions.grantOptions", id, choice),
			reject: (id) => call("agent.actions.reject", id),
			remove: (id) => call("agent.actions.remove", id),
			describe: (ids) => call("agent.actions.describe", ids),
			onChange: (listener) => {
				const handler = (_event: Electron.IpcRendererEvent, action: AgentAction) => listener(action);
				ipcRenderer.on("agent.actionChanged", handler);
				return () => {
					ipcRenderer.off("agent.actionChanged", handler);
				};
			},
		},
		grants: {
			list: () => call("agent.grants.list"),
			end: (id) => call("agent.grants.end", id),
			onChange: (listener) => {
				const handler = () => listener();
				ipcRenderer.on("agent.grantsChanged", handler);
				return () => {
					ipcRenderer.off("agent.grantsChanged", handler);
				};
			},
		},
		audit: {
			list: (query) => call("agent.audit.list", query),
			describe: (ids) => call("agent.audit.describe", ids),
			purge: () => call("agent.audit.purge"),
		},
	},

	automations: {
		list: () => call("automations.list"),
		get: (id) => call("automations.get", id),
		create: (input) => call("automations.create", input),
		update: (id, patch) => call("automations.update", id, patch),
		remove: (id) => call("automations.remove", id),
		run: (id) => call("automations.run", id),
		runs: (automationId, limit) => call("automations.runs", automationId, limit),
		cancelRun: (runId) => call("automations.cancelRun", runId),
		onRunChange: (listener) => {
			const handler = (_event: Electron.IpcRendererEvent, run: AutomationRun) => listener(run);
			ipcRenderer.on("agent.runChanged", handler);
			return () => {
				ipcRenderer.off("agent.runChanged", handler);
			};
		},
	},

	briefing: {
		today: () => call("briefing.today"),
		overview: () => call("briefing.overview"),
		client: (clientId) => call("briefing.client", clientId),
		month: (month) => call("briefing.month", month),
	},

	accountant: {
		getSettings: () => call("accountant.getSettings"),
		setSettings: (patch) => call("accountant.setSettings", patch),
		send: (sources) => call("accountant.send", sources),
		listHandoffs: (documentId) => call("accountant.listHandoffs", documentId),
		exportPeriod: (query) => call("accountant.exportPeriod", query),
	},

	documents: {
		list: (query) => call("documents.list", query),
		link: (id, input) => call("documents.link", id, input),
		get: (id) => call("documents.get", id),
		pickPdfs: () => call("documents.pickPdfs"),
		pickFiles: () => call("documents.pickFiles"),
		analyseImport: (input) => call("documents.analyseImport", input),
		compareText: (input) => call("documents.compareText", input),
		importFile: (input) => call("documents.importFile", input),
		addVersion: (input) => call("documents.addVersion", input),
		addVersionFromContent: (input) => call("documents.addVersionFromContent", input),
		listPlaceholders: (documentId) => call("documents.listPlaceholders", documentId),
		fill: (documentId, values) => call("documents.fill", documentId, values),
		importFromMail: (input) => call("documents.importFromMail", input),
		threadAttachments: (threadId) => call("documents.threadAttachments", threadId),
		saveThreadAttachments: (input) => call("documents.saveThreadAttachments", input),
		keepMessage: (input) => call("documents.keepMessage", input),
		listUnfiled: () => call("documents.listUnfiled"),
		move: (id, input) => call("documents.move", id, input),
		moveMany: (ids, input) => call("documents.moveMany", ids, input),
		rename: (id, title) => call("documents.rename", id, title),
		duplicate: (id) => call("documents.duplicate", id),
		clipboard: {
			copy: (ids, mode) => call("documents.clipboard.copy", ids, mode),
			paste: (place) => call("documents.clipboard.paste", place),
			copyPicture: (source) => call("documents.clipboard.copyPicture", source),
		},
		copyTo: (id, target) => call("documents.copyTo", id, target),
		convertPdf: (id) => call("documents.convertPdf", id),
		preview: (source, options) => call("documents.preview", source, options),
		open: (id) => call("documents.open", id),
		startDrag: (ids) => call("documents.startDrag", ids),
		onChanged: (listener) => {
			const handler = (_event: Electron.IpcRendererEvent, change: DocumentsChanged) => listener(change);
			ipcRenderer.on("documents.changed", handler);
			return () => {
				ipcRenderer.off("documents.changed", handler);
			};
		},
		versions: (documentId) => call("documents.versions", documentId),
		openVersion: (versionId) => call("documents.openVersion", versionId),
		openCertificate: (versionId) => call("documents.openCertificate", versionId),
		readPdf: (id) => call("documents.readPdf", id),
		readVersion: (versionId) => call("documents.readVersion", versionId),
		downloadVersion: (versionId) => call("documents.downloadVersion", versionId),
		confirmVersionUse: (versionId, use) => call("documents.confirmVersionUse", versionId, use),
		deleteVersion: (versionId) => call("documents.deleteVersion", versionId),
		timeline: (documentId) => call("documents.timeline", documentId),
		setStatus: (id, statusId) => call("documents.setStatus", id, statusId),
		remove: (id) => call("documents.remove", id),
		restore: (id) => call("documents.restore", id),
		previewHtml: (id) => call("documents.previewHtml", id),
		renderPdf: (id) => call("documents.renderPdf", id),
		sign: (input) => call("documents.sign", input),
		signatures: (documentId) => call("documents.signatures", documentId),
		openPdf: (id) => call("documents.openPdf", id),
	},

	signingCertificate: {
		get: () => call("signingCertificate.get"),
		choose: (passphrase) => call("signingCertificate.choose", passphrase),
		remove: () => call("signingCertificate.remove"),
	},

	reminders: {
		list: (query) => call("reminders.list", query),
		get: (id) => call("reminders.get", id),
		create: (input) => call("reminders.create", input),
		update: (id, patch) => call("reminders.update", id, patch),
		complete: (id, note, dueOn) => call("reminders.complete", id, note, dueOn),
		snooze: (id, until) => call("reminders.snooze", id, until),
		reopen: (id) => call("reminders.reopen", id),
		remove: (id) => call("reminders.remove", id),
		restore: (id) => call("reminders.restore", id),
		history: (id) => call("reminders.history", id),
		suggestions: () => call("reminders.suggestions"),
		accept: (suggestion) => call("reminders.accept", suggestion),
		openAction: (id) => call("reminders.openAction", id),
	},

	logos: {
		settings: () => call("logos.settings"),
		setEnabled: (enabled) => call("logos.setEnabled", enabled),
		clear: () => call("logos.clear"),
		forAddresses: (addresses) => call("logos.forAddresses", addresses),
		forClients: (ids) => call("logos.forClients", ids),
		onChange: (listener) => {
			const handler = () => listener();
			ipcRenderer.on("logos.changed", handler);
			return () => {
				ipcRenderer.off("logos.changed", handler);
			};
		},
	},

	calendar: {
		list: (query) => call("calendar.list", query),
		get: (id) => call("calendar.get", id),
		create: (input) => call("calendar.create", input),
		update: (id, patch, target) => call("calendar.update", id, patch, target),
		remove: (id, target) => call("calendar.remove", id, target),
		restore: (id) => call("calendar.restore", id),
		attendees: {
			list: (eventId) => call("calendar.attendees.list", eventId),
			set: (eventId, guests) => call("calendar.attendees.set", eventId, guests),
		},
		invite: (eventId, accountId) => call("calendar.invite", eventId, accountId),
		cancelInvitation: (eventId, accountId) => call("calendar.cancelInvitation", eventId, accountId),
		exportIcs: (query) => call("calendar.exportIcs", query),
		importIcs: () => call("calendar.importIcs"),
		accounts: {
			list: () => call("calendar.accounts.list"),
			find: (input) => call("calendar.accounts.find", input),
			connect: (input, ticked) => call("calendar.accounts.connect", input, ticked),
			sync: (id) => call("calendar.accounts.sync", id),
			setSynced: (calendarId, synced) => call("calendar.accounts.setSynced", calendarId, synced),
			changePassword: (id, password) => call("calendar.accounts.changePassword", id, password),
			remove: (id, keepEvents) => call("calendar.accounts.remove", id, keepEvents),
			seenNotice: (eventId) => call("calendar.accounts.seenNotice", eventId),
			onChange: (listener) => {
				const handler = () => listener();
				ipcRenderer.on("calendar.accounts.changed", handler);
				return () => {
					ipcRenderer.off("calendar.accounts.changed", handler);
				};
			},
		},
		subscriptions: {
			list: () => call("calendar.subscriptions.list"),
			get: (id) => call("calendar.subscriptions.get", id),
			preview: (url) => call("calendar.subscriptions.preview", url),
			create: (input) => call("calendar.subscriptions.create", input),
			update: (id, patch) => call("calendar.subscriptions.update", id, patch),
			refresh: (id) => call("calendar.subscriptions.refresh", id),
			remove: (id) => call("calendar.subscriptions.remove", id),
		},
	},

	geocoding: {
		suggestLocal: (query) => call("geocoding.suggestLocal", query),
		lookupAddress: (query) => call("geocoding.lookupAddress", query),
	},

	mail: {
		accounts: {
			guess: (email, provider) => call("mail.accounts.guess", email, provider ?? null),
			lookUp: (email) => call("mail.accounts.lookUp", email),
			list: () => call("mail.accounts.list"),
			get: (id) => call("mail.accounts.get", id),
			create: (input) => call("mail.accounts.create", input),
			update: (id, patch) => call("mail.accounts.update", id, patch),
			remove: (id) => call("mail.accounts.remove", id),
			removed: () => call("mail.accounts.removed"),
			purge: (id, confirmEmail) => call("mail.accounts.purge", id, confirmEmail),
			test: (input) => call("mail.accounts.test", input),
			testSmtp: (input) => call("mail.accounts.testSmtp", input),
			connect: (input) => call("mail.accounts.connect", input),
			changePassword: (id, password) => call("mail.accounts.changePassword", id, password),
			choosePicture: (id) => call("mail.accounts.choosePicture", id),
			removePicture: (id) => call("mail.accounts.removePicture", id),
			openPasswordPage: (provider) => call("mail.accounts.openPasswordPage", provider),
			openProviderPage: (provider) => call("mail.accounts.openProviderPage", provider),
			signInWithMicrosoft: (email) => call("mail.accounts.signInWithMicrosoft", email),
			cancelSignIn: () => call("mail.accounts.cancelSignIn"),
			signInAgain: (id) => call("mail.accounts.signInAgain", id),
		},
		folders: {
			list: (accountId) => call("mail.folders.list", accountId),
			setSyncEnabled: (id, enabled) => call("mail.folders.setSyncEnabled", id, enabled),
			create: (input) => call("mail.folders.create", input),
			rename: (id, name) => call("mail.folders.rename", id, name),
			remove: (id) => call("mail.folders.remove", id),
		},
		recipients: {
			suggest: (term, limit) => call("mail.recipients.suggest", term, limit),
			clientsFor: (addresses) => call("mail.recipients.clientsFor", addresses),
		},
		sync: {
			run: (accountId) => call("mail.sync.run", accountId),
			status: () => call("mail.sync.status"),
			onChange: (listener) => {
				const handler = (_event: Electron.IpcRendererEvent, status: MailSyncStatus) =>
					listener(status);
				ipcRenderer.on("mail.syncChanged", handler);
				return () => {
					ipcRenderer.off("mail.syncChanged", handler);
				};
			},
		},
		threads: {
			list: (query) => call("mail.threads.list", query),
			listIds: (query) => call("mail.threads.listIds", query),
			get: (id) => call("mail.threads.get", id),
			linkClient: (id, clientId) => call("mail.threads.linkClient", id, clientId),
			unlinkClient: (id) => call("mail.threads.unlinkClient", id),
			linkProject: (id, projectId) => call("mail.threads.linkProject", id, projectId),
			countDrafts: (accountId) => call("mail.threads.countDrafts", accountId),
			countForClient: (clientId) => call("mail.threads.countForClient", clientId),
			snooze: (id, until) => call("mail.threads.snooze", id, until),
			wake: (id) => call("mail.threads.wake", id),
			seenReturn: (id) => call("mail.threads.seenReturn", id),
		},
		watches: {
			list: () => call("mail.watches.list"),
			stop: (id) => call("mail.watches.stop", id),
		},
		onFollowupsChange: (listener) => {
			const handler = () => listener();
			ipcRenderer.on("mail.followupsChanged", handler);
			return () => {
				ipcRenderer.off("mail.followupsChanged", handler);
			};
		},
		file: {
			archive: (threadIds) => call("mail.file.archive", threadIds),
			trash: (threadIds) => call("mail.file.trash", threadIds),
			junk: (threadIds) => call("mail.file.junk", threadIds),
			moveToFolder: (threadIds, folderId) => call("mail.file.moveToFolder", threadIds, folderId),
			deleteForever: (threadIds) => call("mail.file.deleteForever", threadIds),
			archiveMessages: (messageIds) => call("mail.file.archiveMessages", messageIds),
			trashMessages: (messageIds) => call("mail.file.trashMessages", messageIds),
			junkMessages: (messageIds) => call("mail.file.junkMessages", messageIds),
			moveMessagesToFolder: (messageIds, folderId) => call("mail.file.moveMessagesToFolder", messageIds, folderId),
			deleteMessagesForever: (messageIds) => call("mail.file.deleteMessagesForever", messageIds),
			setSeen: (messageIds, seen) => call("mail.file.setSeen", messageIds, seen),
			setThreadsSeen: (threadIds, seen) => call("mail.file.setThreadsSeen", threadIds, seen),
			setFlagged: (messageIds, flagged) => call("mail.file.setFlagged", messageIds, flagged),
			setFolderSeen: (folderId, seen) => call("mail.file.setFolderSeen", folderId, seen),
			emptyFolder: (folderId) => call("mail.file.emptyFolder", folderId),
		},
		messages: {
			get: (id) => call("mail.messages.get", id),
			body: (id) => call("mail.messages.body", id),
		},
		attachments: {
			open: (id) => call("mail.attachments.open", id),
			save: (id) => call("mail.attachments.save", id),
		},
		openLink: (url) => call("mail.openLink", url),
		blocks: {
			list: (kind) => call("mail.blocks.list", kind),
			get: (id) => call("mail.blocks.get", id),
			create: (input) => call("mail.blocks.create", input),
			update: (id, patch) => call("mail.blocks.update", id, patch),
			remove: (id) => call("mail.blocks.remove", id),
			reorder: (kind, ids) => call("mail.blocks.reorder", kind, ids),
			resolve: (context) => call("mail.blocks.resolve", context),
			render: (id, context) => call("mail.blocks.render", id, context),
			values: (context) => call("mail.blocks.values", context),
		},
		writing: {
			get: () => call("mail.writing.get"),
			update: (patch) => call("mail.writing.update", patch),
			words: () => call("mail.writing.words"),
			addWord: (word) => call("mail.writing.addWord", word),
			removeWord: (word) => call("mail.writing.removeWord", word),
		},
		rules: {
			list: (accountId) => call("mail.rules.list", accountId),
			get: (id) => call("mail.rules.get", id),
			create: (input) => call("mail.rules.create", input),
			update: (id, patch) => call("mail.rules.update", id, patch),
			remove: (id) => call("mail.rules.remove", id),
			reorder: (accountId, ids) => call("mail.rules.reorder", accountId, ids),
			describe: (id) => call("mail.rules.describe", id),
			runs: (query) => call("mail.rules.runs", query),
		},
		styled: {
			list: (query) => call("mail.styled.list", query),
			get: (kind, id) => call("mail.styled.get", kind, id),
			preview: (kind, id) => call("mail.styled.preview", kind, id),
			create: (input) => call("mail.styled.create", input),
			hideDesign: (id) => call("mail.styled.hideDesign", id),
		},
		templates: {
			parseBody: (html) => call("mail.templates.parseBody", html),
			loadPicture: (address) => call("mail.templates.loadPicture", address),
			loadGoogleFont: (request) => call("mail.templates.loadGoogleFont", request),
			convertBlock: (input) => call("mail.templates.convertBlock", input),
			preview: (input) => call("mail.templates.preview", input),
		},
		outbox: {
			list: (query) => call("mail.outbox.list", query),
			get: (id) => call("mail.outbox.get", id),
			counts: (accountId) => call("mail.outbox.counts", accountId),
			createDraft: (input) => call("mail.outbox.createDraft", input),
			updateDraft: (id, patch) => call("mail.outbox.updateDraft", id, patch),
			replySeed: (messageId, mode) => call("mail.outbox.replySeed", messageId, mode),
			replySeedOutgoing: (outboxId, mode) => call("mail.outbox.replySeedOutgoing", outboxId, mode),
			send: (id, sendAfter) => call("mail.outbox.send", id, sendAfter ?? null),
			sendNow: (id) => call("mail.outbox.sendNow", id),
			returnToDraft: (id) => call("mail.outbox.returnToDraft", id),
			retry: (id) => call("mail.outbox.retry", id),
			remove: (id) => call("mail.outbox.remove", id),
			sendMany: (ids) => call("mail.outbox.sendMany", ids),
			removeMany: (ids) => call("mail.outbox.removeMany", ids),
			files: {
				choose: (outboxId) => call("mail.outbox.files.choose", outboxId),
				add: (outboxId, input) => call("mail.outbox.files.add", outboxId, input),
				addFromProject: (outboxId, assetId) => call("mail.outbox.files.addFromProject", outboxId, assetId),
				addOriginals: (outboxId, originalId) => call("mail.outbox.files.addOriginals", outboxId, originalId),
				remove: (fileId) => call("mail.outbox.files.remove", fileId),
				setKeep: (fileId, keep) => call("mail.outbox.files.setKeep", fileId, keep),
			},
			onChange: (listener) => {
				const handler = (_event: Electron.IpcRendererEvent, message: MailOutboxMessage) =>
					listener(message);
				ipcRenderer.on("mail.outboxChanged", handler);
				return () => {
					ipcRenderer.off("mail.outboxChanged", handler);
				};
			},
			onAgentDraft: (listener) => {
				const handler = (_event: Electron.IpcRendererEvent, message: MailOutboxMessage) =>
					listener(message);
				ipcRenderer.on("mail.agentDraft", handler);
				return () => {
					ipcRenderer.off("mail.agentDraft", handler);
				};
			},
		},
	},
};

contextBridge.exposeInMainWorld("juno", api);
