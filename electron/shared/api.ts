/**
 * The contract the preload bridge exposes on `window.juno`.
 *
 * This is the single definition of what the renderer can ask for. The main
 * process implements it in `electron/main/ipc/`, the preload forwards it, and
 * the renderer consumes it. All three typecheck against this file.
 *
 * What is deliberately absent:
 * - Anything that returns a secret. The renderer can ask to unlock; it can never
 *   read what it is unlocking with.
 * - Any raw SQL. The renderer never sees the database.
 *
 * Every method is async because it crosses a process boundary, even where the
 * service behind it is synchronous.
 */
import type { MenuIconSet, MenuOutcome, MenuRequest } from "./menu";
import type {
	AmountDue,
	AmountDueInput,
	AmountDuePatch,
	OpenAmountDue,
	PaymentReminderOptions,
	DesktopPatch,
	DesktopView,
	ShellRequest,
	ComposeBlock,
	ComposeBlockContext,
	ComposeBlockInput,
	ComposeBlockKind,
	ComposeBlockPatch,
	ComposeBlockRendered,
	ComposeBlockVariable,
	MailWritingSettings,
	SpellLanguage,
	SpellingAtPointer,
	ComposeBlockResolution,
	MailRule,
	MailRuleInput,
	MailRulePatch,
	MailRuleRun,
	MailRuleRunQuery,
	AgentConnection,
	AgentTokenCreated,
	ClaudeDesktopSetup,
	AgentAction,
	AgentActionListQuery,
	AgentApproveOptions,
	AgentGrant,
	AgentGrantOptions,
	AppInfo,
	PageDetail,
	PageTextReplaced,
	PageInput,
	PagePatch,
	AppSettings,
	AuditEvent,
	AgentActionView,
	AgentAuditView,
	AuditListQuery,
	Automation,
	AutomationInput,
	AutomationPatch,
	AutomationRun,
	Briefing,
	OverviewSummary,
	McpServerStatus,
	PairingAnswer,
	PairingRequest,
	SearchQuery,
	ToolSummary,
	CalendarEditTarget,
	CalendarEvent,
	CalendarEventInput,
	CalendarEventPatch,
	CalendarImportResult,
	CalendarInvitationResult,
	EventAttendee,
	EventAttendeeInput,
	CalendarSubscription,
	CalendarSubscriptionInput,
	CalendarSubscriptionPatch,
	CalendarSubscriptionPreview,
	CalendarItem,
	CalendarRangeQuery,
	DocumentPlaceholders,
	DocumentRecord,
	DocumentSignature,
	DocumentTimelineEntry,
	VersionUse,
	CompareTextInput,
	TextComparison,
	AddContentVersionInput,
	AddVersionInput,
	DocumentVersion,
	FillDocumentResult,
	ImportAnalysis,
	ImportFileInput,
	PickedPdf,
	PickedFile,
	ClipboardCopyResult,
	PasteResult,
	DocumentPlace,
	AnalyseImportInput,
	ImportFromMailInput,
	ImportFromMailResult,
	KeepMessageInput,
	KeepMessageResult,
	SaveThreadAttachmentsInput,
	SaveThreadAttachmentsResult,
	ThreadAttachments,
	DocumentMoveInput,
	ConvertPdfResult,
	FilePreview,
	FilePreviewOptions,
	FilePreviewSource,
	DocumentsChanged,
	IsoDate,
	AccountantExportQuery,
	AccountantExportResult,
	AccountantHandoff,
	AccountantSendResult,
	AccountantSettings,
	AccountantSettingsPatch,
	AccountantSources,
	AccountingTool,
	VatSettings,
	DocumentListFilter,
	HoursExportQuery,
	Reminder,
	ReminderCompletion,
	ReminderInput,
	ReminderListQuery,
	ReminderPatch,
	ReminderSuggestion,
	SignDocumentInput,
	SigningCertificateInfo,
	AddressCandidate,
	BackupInfo,
	DocumentsFolder,
	Client,
	ClientAddress,
	ClientAddressInput,
	ClientAddressPatch,
	ClientEmail,
	ClientEmailInput,
	ClientEmailPatch,
	ClientPatch,
	ClientPhone,
	ClientPhoneInput,
	ClientLink,
	ClientLinkInput,
	ClientLinkPatch,
	ClientPhonePatch,
	ClientSummary,
	Contact,
	ContactInput,
	ContactPatch,
	LocationSuggestion,
	LockSettings,
	LockState,
	MailAccount,
	MailPasswordChange,
	ClientNote,
	ClientNoteInput,
	ClientNotePatch,
	ClientTimelineEntry,
	ClientTimelineKind,
	ClientTimelineQuery,
	MailFileResult,
	MailAccountInput,
	MailAutoconfig,
	MailConnectResult,
	MailProviderId,
	MailSignInResult,
	MailAccountPatch,
	MailConnectionTest,
	MailPurgeResult,
	MailDraftInput,
	MailDraftPatch,
	MailFolder,
	MailMessage,
	MailMessageBody,
	MailMessageClient,
	MailOutboxCounts,
	MailOutboxManyResult,
	MailOutboxListQuery,
	MailOutboxMessage,
	MailRecipientSuggestion,
	MailReplyMode,
	MailReplySeed,
	MailSecurity,
	MailSyncStatus,
	MailTemplate,
	MailLayoutPreview,
	MailLayoutPreviewInput,
	StyledDraftInput,
	StyledSourceDetail,
	StyledSourceKind,
	StyledSourcePage,
	StyledSourcePreview,
	StyledSourceQuery,
	MailLayout,
	GoogleFontLoad,
	PictureLoad,
	GoogleFontRequest,
	MailBlockConversion,
	MailThread,
	MailSnooze,
	MailWatch,
	MailThreadIdsQuery,
	MailThreadListQuery,
	MailThreadSummary,
	RemovedMailAccount,
	Project,
	ProjectInput,
	ProjectPatch,
	ProjectAsset,
	ProjectAssetPatch,
	ProjectAssetStorage,
	ProjectCommand,
	ProjectCommandInput,
	ProjectCommandPatch,
	ProjectLink,
	ProjectLinkInput,
	ProjectLinkPatch,
	ProjectRun,
	ProjectsView,
	ProjectStorageChoice,
	ProjectStorageInfo,
	ProjectSummary,
	ProjectTimelineEntry,
	ProjectTimelineQuery,
	RunningTimer,
	TimeEntry,
	TimeEntryInput,
	TimeEntryPatch,
	TimeTotals,
	ReferenceItem,
	ReferenceItemInput,
	ReferenceItemPatch,
	ReferenceSetKey,
	ReferenceSetWithItems,
	ReferenceUsage,
	ResetResult,
	ResetUserItems,
	SearchHit,
	RecentItem,
	RecentKind,
	ThemeSetting,
	OwnerEmailInput,
	OwnerEmailPatch,
	OwnerPhoneInput,
	OwnerPhonePatch,
	OwnerProfile,
	OwnerProfilePatch,
	SettingsSection,
	SettingsTarget,
	ChildClosedInfo,
	ClientIntakeInput,
	NewRecordKind,
	NewRecordPrefill,
	MessageSuggestion,
	SuggestionKind,
	SuggestionOutcome,
	SuggestionSources,
	UpdateStatus,
	ReleaseNote,
	AgentInstructions,
	AgentInstructionsView,
	AgentPermissions,
	AgentPermissionsView,
	CalendarAccount,
	CalendarAccountInput,
	CalendarDiscovery,
	SenderLogoSettings,
} from "./types";

export interface ListClientsQuery {
	search?: string;
	statusId?: string | null;
	includeDeleted?: boolean;
	limit?: number;
	offset?: number;
}

export interface JunoApi {
	app: {
		info(): Promise<AppInfo>;

		/**
		 * The clipboard commands, run against whatever has focus in this window.
		 *
		 * Electron draws no context menu of its own, so cut, copy and paste have
		 * to come from somewhere for the app's own menu to offer them. They are
		 * routed through the main process rather than the renderer reading the
		 * clipboard itself, which means no clipboard content ever crosses the
		 * bridge: the renderer asks for the edit, the main process performs it on
		 * the focused element, and nothing comes back.
		 */
		edit: {
			cut(): Promise<void>;
			copy(): Promise<void>;
			paste(): Promise<void>;
			/** Pastes the clipboard as plain text in the style of where it lands. */
			pasteAsText(): Promise<void>;
			selectAll(): Promise<void>;
		};
	};

	/**
	 * Opening and closing windows. Settings is a modal child of the main window,
	 * so `openSettings` disables the application behind it until it is closed.
	 * There is no method to open a second main window: there is only ever one.
	 */
	window: {
		/**
		 * A section opens that tab, which is how a screen sends you where it needs
		 * you. A target goes one step further on that tab: the Add calendar page, or
		 * a new rule on one account's page.
		 */
		openSettings(section?: SettingsSection, target?: SettingsTarget): Promise<void>;
		closeSettings(): Promise<void>;
		isSettingsOpen(): Promise<boolean>;
		/**
		 * Fires in the settings window when it is already open and something asks
		 * for a different tab. The tab cannot ride in the URL at that point, and
		 * reloading would throw away whatever was half-typed.
		 */
		onShowSection(listener: (section: SettingsSection, target: SettingsTarget | null) => void): () => void;
		/**
		 * Fires in the main window when either modal child closes. Neither child
		 * has a channel back, so this is how a setting changed in one of them, and
		 * setup finishing, reach the application behind it.
		 */
		onChildClosed(listener: (info: ChildClosedInfo) => void): () => void;
		/**
		 * What a toast or the tray asked of the main window, held until it can act.
		 * Null while locked, so nothing asked for runs behind the lock.
		 */
		takeShellRequest(): Promise<ShellRequest | null>;
		/** Fires when the main window is already up and a request arrives. Read it with `takeShellRequest`. */
		onShellRequest(listener: () => void): () => void;
		/**
		 * A small window for making one event, client, project or reminder, over
		 * the main window (decision 60). `prefill` is what it starts from, which
		 * is how a client or a project record quick-adds one of its own. With
		 * `editId` the same window edits that record (decision 109).
		 */
		openNewRecord(kind: NewRecordKind, prefill?: NewRecordPrefill): Promise<void>;
		/** Called by that window when it is done. `saved` says whether anything was saved. */
		closeNewRecord(saved: boolean): Promise<void>;
		/** The first-run window. It is asked for by the main window, and by settings. */
		/** Closes settings and asks the main window to start the tour. */
		showWalkthrough(): Promise<void>;
	};

	/**
	 * The right-click menus, drawn by the platform. The renderer names a kind and
	 * a record and where to open; what the menu offers is decided in the main
	 * process, and what comes back says what the screen has to do. There is no
	 * way to hand it a list of items.
	 */
	menu: {
		show(request: MenuRequest): Promise<MenuOutcome>;
		/** Hands over the pictures the native menus draw beside their labels. */
		setIcons(icons: MenuIconSet): Promise<void>;
	};

	/**
	 * What the composer tells the spell checker. The settings themselves are
	 * mail.writing; these describe the window, so they have no tool.
	 */
	spelling: {
		/** A composer opened (true) or closed (false). Words are checked while one is open. */
		composer(open: boolean): Promise<void>;
		/** The language the open message is written in, or null for every chosen one. */
		useLanguage(language: SpellLanguage | null): Promise<void>;
		/**
		 * Asked while a right click is handled, and only when the page did not
		 * cancel it: the word Chromium found under the pointer if it does not
		 * know it, and up to five corrections.
		 */
		atPointer(): Promise<SpellingAtPointer>;
	};

	clients: {
		list(query?: ListClientsQuery): Promise<ClientSummary[]>;
		get(id: string): Promise<Client | null>;
		create(input: ClientIntakeInput): Promise<Client>;
		update(id: string, patch: ClientPatch): Promise<Client>;
		/** Soft delete. Returns the row so the interface can offer an undo. */
		remove(id: string): Promise<Client>;
		restore(id: string): Promise<Client>;
		/**
		 * The same three for a selection, each in one go. An id that is not a
		 * client refuses the whole call; a client already in that state is left
		 * out of what comes back.
		 */
		archiveMany(ids: string[]): Promise<Client[]>;
		removeMany(ids: string[]): Promise<Client[]>;
		restoreMany(ids: string[]): Promise<Client[]>;
		/**
		 * What has happened with this client, assembled from the records that
		 * already hold it. Newest first.
		 */
		timeline(query: ClientTimelineQuery): Promise<ClientTimelineEntry[]>;
		timelineCounts(clientId: string): Promise<Record<ClientTimelineKind, number>>;
	};

	/** Calls, meetings and anything else that leaves no other trace. */
	clientNotes: {
		listForClient(clientId: string): Promise<ClientNote[]>;
		get(id: string): Promise<ClientNote | null>;
		create(input: ClientNoteInput): Promise<ClientNote>;
		update(id: string, patch: ClientNotePatch): Promise<ClientNote>;
		remove(id: string): Promise<ClientNote>;
		restore(id: string): Promise<ClientNote>;
	};

	contacts: {
		listForClient(clientId: string): Promise<Contact[]>;
		create(input: ContactInput): Promise<Contact>;
		update(id: string, patch: ContactPatch): Promise<Contact>;
		remove(id: string): Promise<Contact>;
		restore(id: string): Promise<Contact>;
		/** Clears the flag on every sibling, so exactly one can hold it. */
		setPrimary(id: string): Promise<Contact>;
	};

	/**
	 * A client's email addresses. The one created first becomes primary on its
	 * own; after that, `isPrimary` only moves when asked.
	 */
	clientEmails: {
		listForClient(clientId: string): Promise<ClientEmail[]>;
		create(input: ClientEmailInput): Promise<ClientEmail>;
		update(id: string, patch: ClientEmailPatch): Promise<ClientEmail>;
		remove(id: string): Promise<ClientEmail>;
		restore(id: string): Promise<ClientEmail>;
		setPrimary(id: string): Promise<ClientEmail>;
	};

	clientPhones: {
		listForClient(clientId: string): Promise<ClientPhone[]>;
		create(input: ClientPhoneInput): Promise<ClientPhone>;
		update(id: string, patch: ClientPhonePatch): Promise<ClientPhone>;
		remove(id: string): Promise<ClientPhone>;
		restore(id: string): Promise<ClientPhone>;
		setPrimary(id: string): Promise<ClientPhone>;
	};

	clientLinks: {
		listForClient(clientId: string): Promise<ClientLink[]>;
		create(input: ClientLinkInput): Promise<ClientLink>;
		update(id: string, patch: ClientLinkPatch): Promise<ClientLink>;
		remove(id: string): Promise<ClientLink>;
		restore(id: string): Promise<ClientLink>;
		/** Opens the link in the default browser. Resolved from the id, never from an address. */
		open(id: string): Promise<void>;
	};

	clientAddresses: {
		listForClient(clientId: string): Promise<ClientAddress[]>;
		create(input: ClientAddressInput): Promise<ClientAddress>;
		update(id: string, patch: ClientAddressPatch): Promise<ClientAddress>;
		remove(id: string): Promise<ClientAddress>;
		restore(id: string): Promise<ClientAddress>;
		setPrimary(id: string): Promise<ClientAddress>;
	};

	time: {
		list(projectId: string): Promise<TimeEntry[]>;
		total(projectId: string): Promise<TimeTotals>;
		/** The one timer that is running, or null. */
		running(): Promise<RunningTimer | null>;
		/** Throws when another timer is already running. */
		start(projectId: string, note?: string | null): Promise<TimeEntry>;
		stop(note?: string | null): Promise<TimeEntry>;
		create(input: TimeEntryInput): Promise<TimeEntry>;
		update(id: string, patch: TimeEntryPatch): Promise<TimeEntry>;
		remove(id: string): Promise<TimeEntry>;
		/** Saves the hours of a period through a save dialog. Null when cancelled. */
		exportCsv(query: HoursExportQuery): Promise<string | null>;
		/** Fires when a timer starts or stops, from the interface or from an agent. */
		onRunningChange(listener: (running: RunningTimer | null) => void): () => void;
	};

	/** A page is a document of kind `page`. Listing and deleting go through `documents`. */
	pages: {
		get(id: string): Promise<PageDetail>;
		create(input?: PageInput): Promise<PageDetail>;
		update(id: string, patch: PagePatch): Promise<PageDetail>;
		/** Replaces every exact occurrence of a piece of text in the page's blocks. */
		replaceText(id: string, find: string, replacement: string): Promise<PageTextReplaced>;
		/** Asks for a picture and keeps it with the page. Null when cancelled. */
		chooseImage(id: string): Promise<import("./blocks").ImageBlock | null>;
		/** Opens an https or mail link in the system. Anything else is refused. */
		openLink(url: string): Promise<void>;
	};

	projects: {
		list(query?: {
			clientId?: string;
			statusId?: string | null;
			unassigned?: boolean;
		}): Promise<ProjectSummary[]>;
		get(id: string): Promise<Project | null>;
		create(input: ProjectInput): Promise<Project>;
		update(id: string, patch: ProjectPatch): Promise<Project>;
		remove(id: string): Promise<Project>;
		restore(id: string): Promise<Project>;
		/** Sets the status to "Archived", adding that status the first time. */
		archive(id: string): Promise<Project>;
		/**
		 * Archive, delete and restore for a selection, each in one go. An id that
		 * is not a project refuses the whole call; a project already in that
		 * state is left out of what comes back.
		 */
		archiveMany(ids: string[]): Promise<Project[]>;
		removeMany(ids: string[]): Promise<Project[]>;
		restoreMany(ids: string[]): Promise<Project[]>;
		timeline(query: ProjectTimelineQuery): Promise<ProjectTimelineEntry[]>;

		/** Which folder this project's own files are in, and how much is in it. */
		storage(id: string): Promise<ProjectStorageInfo>;
		setStorage(id: string, choice: ProjectStorageChoice): Promise<Project>;
		/**
		 * Opens a folder picker in the main process and moves the files there.
		 * Null when the picker was cancelled, which writes nothing.
		 */
		chooseStorageFolder(id: string, move: boolean): Promise<ProjectStorageInfo | null>;
		useAppStorage(id: string, move: boolean): Promise<ProjectStorageInfo>;
		openStorageFolder(id: string): Promise<void>;
		/** A directory picker. Returns the path so a form can show it before saving. */
		chooseLocalFolder(): Promise<string | null>;
		openLocalFolder(id: string): Promise<void>;
		setCover(id: string, assetId: string | null): Promise<Project>;

		/** What a client still owes on a project (decision 116). A memory, not an invoice. */
		amountsDue: {
			list(projectId: string): Promise<AmountDue[]>;
			/** Unpaid ones across every project, soonest due first. */
			listOpen(query?: { overdueOnly?: boolean }): Promise<OpenAmountDue[]>;
			create(input: AmountDueInput): Promise<AmountDue>;
			update(id: string, patch: AmountDuePatch): Promise<AmountDue>;
			/** Today in Brussels when no day is given. */
			markPaid(id: string, paidOn?: string | null): Promise<AmountDue>;
			reopen(id: string): Promise<AmountDue>;
			remove(id: string): Promise<AmountDue>;
			/** Makes a plain Dutch draft to the client. Nothing is sent. */
			draftReminder(id: string, options: PaymentReminderOptions): Promise<MailOutboxMessage>;
		};

		links: {
			list(projectId: string): Promise<ProjectLink[]>;
			create(input: ProjectLinkInput): Promise<ProjectLink>;
			update(id: string, patch: ProjectLinkPatch): Promise<ProjectLink>;
			remove(id: string): Promise<ProjectLink>;
			reorder(projectId: string, orderedIds: string[]): Promise<ProjectLink[]>;
			/** The main process decides browser or file manager, from the target. */
			open(id: string): Promise<void>;
		};

		assets: {
			list(projectId: string): Promise<ProjectAsset[]>;
			/**
			 * A file picker. managed copies the files into the project's folder,
			 * linked points at them where they are. There is no method that takes a
			 * path from here: the renderer never names a file on disk.
			 */
			choose(projectId: string, storage: ProjectAssetStorage): Promise<ProjectAsset[]>;
			/** Copies an attachment of a received mail into the project, by the attachment's id. */
			addFromMail(projectId: string, attachmentId: string): Promise<ProjectAsset>;
			update(id: string, patch: ProjectAssetPatch): Promise<ProjectAsset>;
			remove(id: string): Promise<ProjectAsset>;
			restore(id: string): Promise<ProjectAsset>;
			reorder(projectId: string, orderedIds: string[]): Promise<ProjectAsset[]>;
			open(id: string): Promise<void>;
		};

		/**
		 * Commands have no MCP counterpart and are not going to get one. One runs
		 * in a real shell with the owner's privileges, so writing one and running
		 * one together are a remote shell. Decision 35.
		 */
		commands: {
			list(projectId: string): Promise<ProjectCommand[]>;
			create(input: ProjectCommandInput): Promise<ProjectCommand>;
			update(id: string, patch: ProjectCommandPatch): Promise<ProjectCommand>;
			remove(id: string): Promise<ProjectCommand>;
			reorder(projectId: string, orderedIds: string[]): Promise<ProjectCommand[]>;
		};

		runs: {
			list(projectId?: string): Promise<ProjectRun[]>;
			start(commandId: string): Promise<ProjectRun>;
			stop(commandId: string): Promise<ProjectRun | null>;
			clear(commandId: string): Promise<void>;
			/** Output arrives as it is printed. Returns an unsubscribe. */
			onChange(listener: (run: ProjectRun) => void): () => void;
		};
	};

	reference: {
		listSets(): Promise<ReferenceSetWithItems[]>;
		getSet(key: ReferenceSetKey): Promise<ReferenceSetWithItems | null>;
		createItem(input: ReferenceItemInput): Promise<ReferenceItem>;
		updateItem(id: string, patch: ReferenceItemPatch): Promise<ReferenceItem>;
		/** Hide, never delete. Records already point at it. See decision 16. */
		hideItem(id: string): Promise<ReferenceItem>;
		unhideItem(id: string): Promise<ReferenceItem>;
		/** How many live records reference this item. Drives the warning in the UI. */
		usage(id: string): Promise<ReferenceUsage>;
		reorder(setId: string, orderedIds: string[]): Promise<ReferenceItem[]>;
		resetSet(key: ReferenceSetKey, userItems: ResetUserItems): Promise<ResetResult>;
		resetAll(userItems: ResetUserItems): Promise<ResetResult>;
	};

	settings: {
		get(): Promise<AppSettings>;
		/** Where the signature image lives, or null when none is set. */
		getSignaturePath(): Promise<string | null>;
		/**
		 * The image as a data URL, for display. Returned as data rather than a path
		 * because the renderer's CSP allows `data:` and not `file:`, and widening it
		 * would let a renderer bug read arbitrary local images.
		 */
		getSignatureImage(): Promise<string | null>;
		/** Opens a file picker in the main process and copies the image in. */
		chooseSignature(): Promise<string | null>;
		clearSignature(): Promise<void>;
		/** The folder new documents are written to. */
		getDocumentsFolder(): Promise<DocumentsFolder>;
		/** Opens a folder picker in the main process. Null when it is cancelled. */
		chooseDocumentsFolder(): Promise<DocumentsFolder | null>;
		/** Back to the folder inside the data folder. Nothing is moved. */
		resetDocumentsFolder(): Promise<DocumentsFolder>;
		getTheme(): Promise<ThemeSetting>;
		/** Also sets nativeTheme.themeSource, or the title bar disagrees with the window. */
		setTheme(theme: ThemeSetting): Promise<ThemeSetting>;
		/**
		 * Says this window shows the theme it was last sent. The main process
		 * waits for it before changing the caption buttons, so they do not flip
		 * ahead of the page.
		 */
		themeApplied(): Promise<void>;
		/** Fires in every window, so a change made in settings reaches the app. */
		onThemeChange(listener: (theme: ThemeSetting) => void): () => void;
		/** How the projects screen is drawn. A preference, not a record. */
		getProjectsView(): Promise<ProjectsView>;
		setProjectsView(patch: Partial<ProjectsView>): Promise<ProjectsView>;
		getOwner(): Promise<OwnerProfile>;
		/**
		 * The scalar fields only. The two contact lists are edited one entry at a
		 * time, below, so a stale form cannot drop an address added elsewhere.
		 */
		setOwner(patch: OwnerProfilePatch): Promise<OwnerProfile>;
		/** Each of these returns the whole profile, because a primary moves. */
		addOwnerEmail(input: OwnerEmailInput): Promise<OwnerProfile>;
		updateOwnerEmail(id: string, patch: OwnerEmailPatch): Promise<OwnerProfile>;
		removeOwnerEmail(id: string): Promise<OwnerProfile>;
		addOwnerPhone(input: OwnerPhoneInput): Promise<OwnerProfile>;
		updateOwnerPhone(id: string, patch: OwnerPhonePatch): Promise<OwnerProfile>;
		removeOwnerPhone(id: string): Promise<OwnerProfile>;
		/** Where invoicing happens. Invoice reminders link here; Juno never bills. */
		getAccountingTool(): Promise<AccountingTool>;
		setAccountingTool(patch: Partial<AccountingTool>): Promise<AccountingTool>;
		/** Which VAT returns Juno reminds about. Setting it makes or takes back the reminder. */
		getVatReturns(): Promise<VatSettings>;
		setVatReturns(patch: Partial<VatSettings>): Promise<VatSettings>;
	};

	/**
	 * Updates, against the public GitHub releases. There is no method that
	 * installs without asking and none that reads the feed URL: the renderer
	 * says check, install or auto-install, and is told what happened.
	 */
	/**
	 * Toasts, the tray icon, the taskbar badge and the global shortcut (Windows).
	 * Whether closing the window keeps Juno running is `agent.server`.
	 */
	desktop: {
		get(): Promise<DesktopView>;
		/** Saves the switches given and brings the tray, badge and shortcut in line. Throws for a shortcut that cannot be one. */
		update(patch: DesktopPatch): Promise<DesktopView>;
	};

	updates: {
		status(): Promise<UpdateStatus>;
		/**
		 * A person pressed the button. Rate-limited to three a minute in the
		 * service, and it throws with how long to wait when that is exceeded.
		 */
		check(): Promise<UpdateStatus>;
		/** Downloads if needed, then restarts into the new version. */
		install(): Promise<UpdateStatus>;
		setAutoInstall(value: boolean): Promise<UpdateStatus>;
		/** Every version's notes shipped with this build, newest first. */
		releaseNotes(): Promise<ReleaseNote[]>;
		/** Fires while a download runs, which is the only slow part of this. */
		onChange(listener: (status: UpdateStatus) => void): () => void;
	};

	lock: {
		state(): Promise<LockState>;
		getSettings(): Promise<LockSettings>;
		setSettings(patch: Partial<LockSettings>): Promise<LockSettings>;
		/** Sets or replaces the secret. Requires the current one once configured. */
		configure(input: {
			method: "passphrase" | "pin";
			secret: string;
			currentSecret?: string;
		}): Promise<LockState>;
		disable(currentSecret: string): Promise<LockState>;
		lock(): Promise<LockState>;
		/** The only way in. There is no MCP equivalent, by design. */
		unlock(secret: string): Promise<import("./types").UnlockResult>;
		/** Fires when the main process locks on its own: idle, sleep, minimise. */
		onChange(listener: (state: LockState) => void): () => void;
	};

	backup: {
		create(): Promise<BackupInfo>;
		list(): Promise<BackupInfo[]>;
		/** Replaces the live database. The app restarts afterwards. */
		restore(path: string): Promise<void>;
		revealFolder(): Promise<void>;
	};

	search: {
		global(term: string, limit?: number): Promise<SearchHit[]>;
		/** The same search, narrowed to some kinds of record. */
		query(input: SearchQuery): Promise<SearchHit[]>;
	};

	suggestions: {
		/** What can be offered under this message now. Writes nothing. */
		forMessage(messageId: string): Promise<MessageSuggestion[]>;
		/** Not now: not offered under this message again. */
		dismiss(messageId: string, kind: SuggestionKind): Promise<void>;
		/** Add to calendar. Makes the event and records the answer. */
		accept(messageId: string, kind: SuggestionKind): Promise<SuggestionOutcome>;
		/** The switches behind each kind of suggestion, for the settings screen. */
		sources: {
			get(): Promise<SuggestionSources>;
			set(patch: Partial<SuggestionSources>): Promise<SuggestionSources>;
		};
	};

	recent: {
		/** Newest first, at most twenty. A record that no longer exists is left out. */
		list(): Promise<RecentItem[]>;
		/** Notes that a record was just opened. */
		touch(kind: RecentKind, recordId: string): Promise<void>;
		clear(): Promise<void>;
	};

	agent: {
		server: {
			/** Whether an agent can reach Juno, and at what address. */
			status(): Promise<McpServerStatus>;
			/** The switch. Off stops the listener; the clients already let in are kept. */
			setEnabled(enabled: boolean): Promise<McpServerStatus>;
			/** Start with the computer and keep running with no window. */
			setBackground(background: boolean): Promise<McpServerStatus>;
			/** A port of the person's choosing, or null for the default. */
			setPort(port: number | null): Promise<McpServerStatus>;
		};
		/**
		 * Claude Desktop cannot be given an address, so it gets an extension that
		 * carries a bridge. Makes a token for it, writes the extension and opens
		 * it. A person's action, like every way in: there is no tool for it.
		 */
		claudeDesktop: {
			connect(): Promise<ClaudeDesktopSetup>;
		};
		/** Every tool, for the screen that lists the surface. No handlers cross. */
		tools(): Promise<ToolSummary[]>;
		/**
		 * How far an agent may go, per kind of thing. Send, sign, file and delete
		 * refuse "allow". There is no MCP tool for either call: an agent does not
		 * widen its own permissions.
		 */
		permissions: {
			get(): Promise<AgentPermissionsView>;
			set(patch: Partial<AgentPermissions>): Promise<AgentPermissionsView>;
		};
		/** What every connected agent is told when it connects. Also owner only. */
		instructions: {
			get(): Promise<AgentInstructionsView>;
			set(instructions: AgentInstructions): Promise<AgentInstructionsView>;
		};
		/**
		 * Who was let in. Letting a client in, and taking it out again, are a
		 * person's decisions: there is no MCP tool for any of this.
		 */
		connections: {
			list(): Promise<AgentConnection[]>;
			revoke(id: string): Promise<void>;
			/** For a client that cannot do the handshake. The token is readable once, here. */
			createToken(name: string): Promise<AgentTokenCreated>;
			/** Fires when a client is let in, taken out or starts the handshake. */
			onChange(listener: () => void): () => void;
		};
		/** A client asking in, waiting for the code its browser page shows. */
		pairing: {
			list(): Promise<PairingRequest[]>;
			answer(id: string, code: string): Promise<PairingAnswer>;
			deny(id: string): Promise<void>;
		};
		actions: {
			list(query?: AgentActionListQuery): Promise<AgentAction[]>;
			get(id: string): Promise<AgentAction | null>;
			/** The request an agent made to send this draft: pending, or closed once you sent it yourself. */
			forDraft(draftId: string): Promise<AgentAction | null>;
			pendingCount(): Promise<number>;
			/**
			 * Runs what an agent asked for. There is no MCP equivalent and there
			 * will not be: the thing being gated is what would call it.
			 */
			approve(id: string, options?: AgentApproveOptions): Promise<AgentAction>;
			/**
			 * What each choice beside Approve covers, in words. A request that can
			 * never be granted comes back with one option and the reason.
			 */
			grantOptions(id: string, choice?: Pick<AgentApproveOptions, "ceiling" | "minutes">): Promise<AgentGrantOptions>;
			reject(id: string): Promise<AgentAction>;
			/** Clears an answered request from the list. The audit row stays. */
			remove(id: string): Promise<AgentAction>;
			/** The records a request names, by name, and its other values as labels. Reads only. */
			describe(ids: string[]): Promise<AgentActionView[]>;
			/** Fires when a request appears or is answered. */
			onChange(listener: (action: AgentAction) => void): () => void;
		};
		/**
		 * The grants that are live: one yes covering more than one request
		 * (decision 96). Held in memory, so the list is empty after a restart.
		 * There is no MCP equivalent of any of these and there will not be.
		 */
		grants: {
			list(): Promise<AgentGrant[]>;
			/** Ends one now. Throws when it has already ended. */
			end(id: string): Promise<AgentGrant>;
			/** Fires when a grant is made, used or ended. Read the list again. */
			onChange(listener: () => void): () => void;
		};
		audit: {
			list(query?: AuditListQuery): Promise<AuditEvent[]>;
			/** The record each row touched, by name. */
			describe(ids: string[]): Promise<AgentAuditView[]>;
			/** Deletes entries past their retention now, and says how many. Never offered to an agent. */
			purge(): Promise<number>;
		};
	};

	automations: {
		list(): Promise<Automation[]>;
		get(id: string): Promise<Automation | null>;
		create(input: AutomationInput): Promise<Automation>;
		update(id: string, patch: AutomationPatch): Promise<Automation>;
		remove(id: string): Promise<Automation>;
		/** Runs it now. A step needing approval stops the run and waits. */
		run(id: string): Promise<AutomationRun>;
		runs(automationId?: string, limit?: number): Promise<AutomationRun[]>;
		cancelRun(runId: string): Promise<AutomationRun>;
		onRunChange(listener: (run: AutomationRun) => void): () => void;
	};

	briefing: {
		today(): Promise<Briefing>;
		/** The four counts and the sentence the Overview opens with. */
		overview(): Promise<OverviewSummary>;
		client(clientId: string): Promise<Briefing>;
		/** `YYYY-MM`. */
		month(month: string): Promise<Briefing>;
	};

	/** Handing files to the accountant. Juno sends the file and nothing more. */
	accountant: {
		getSettings(): Promise<AccountantSettings>;
		setSettings(patch: AccountantSettingsPatch): Promise<AccountantSettings>;
		/** One mail per file, queued at once: the press is the confirmation. */
		send(sources: AccountantSources): Promise<AccountantSendResult>;
		listHandoffs(documentId: string): Promise<AccountantHandoff[]>;
		/** Asks for a folder and writes a ZIP with an index.csv into it. Null when cancelled. */
		exportPeriod(query: AccountantExportQuery): Promise<AccountantExportResult | null>;
	};

	documents: {
		list(query?: DocumentListFilter): Promise<DocumentRecord[]>;
		/** Keeps it under a client, a project, both or neither. A project brings its client. */
		link(id: string, input: { clientId: string | null; projectId: string | null }): Promise<DocumentRecord>;
		get(id: string): Promise<DocumentRecord | null>;
		/** Opens the file picker and hands back the chosen PDFs as bytes. Empty when cancelled. */
		pickPdfs(): Promise<PickedPdf[]>;
		/** Opens the file picker for any kind of file and hands the chosen files back as bytes. Empty when cancelled. */
		pickFiles(): Promise<PickedFile[]>;
		/**
		 * Which existing documents an incoming file looks like, each with its reason
		 * (the same bytes, the same words, the same name in the place it is going
		 * to), before anything is written.
		 */
		analyseImport(input: AnalyseImportInput): Promise<ImportAnalysis>;
		/** What an incoming file says differently from a kept version, word by word. */
		compareText(input: CompareTextInput): Promise<TextComparison>;
		/** A new document from the file, under a client or a project. Refuses a title the place already has. */
		importFile(input: ImportFileInput): Promise<DocumentRecord>;
		/** Adds the file to a document as a version, placed by the file's own date. */
		addVersion(input: AddVersionInput): Promise<DocumentVersion>;
		/** The same from text or base64 rather than a file. */
		addVersionFromContent(input: AddContentVersionInput): Promise<DocumentVersion>;
		/** The `{{name}}` places of the newest version, which has to be a .docx. */
		listPlaceholders(documentId: string): Promise<DocumentPlaceholders>;
		/** Fills those places and keeps the result as the next version. */
		fill(documentId: string, values: Record<string, string>): Promise<FillDocumentResult>;
		/** A mail attachment kept as a document, or with `versionOf` as the next version of one. */
		importFromMail(input: ImportFromMailInput): Promise<ImportFromMailResult>;
		/** Every attachment of a conversation with the document it already is, and where a one-step save puts the rest. */
		threadAttachments(threadId: string): Promise<ThreadAttachments>;
		/** Saves a conversation's attachments to its project or client, or the place given, each checked like a drop. */
		saveThreadAttachments(input: SaveThreadAttachmentsInput): Promise<SaveThreadAttachmentsResult>;
		/** Keeps one received message as a PDF, where its conversation is filed or in the place given. */
		keepMessage(input: KeepMessageInput): Promise<KeepMessageResult>;
		/** The documents kept under no client and no project, newest first, for the Overview to give a place. */
		listUnfiled(): Promise<DocumentRecord[]>;
		/** Under another client or project. A project with a client brings its client. */
		move(id: string, input: DocumentMoveInput): Promise<DocumentRecord>;
		/** Several at once, all or none. Returns the ones it moved, without their bodies. */
		moveMany(ids: string[], input: DocumentMoveInput): Promise<Omit<DocumentRecord, "bodyHtml">[]>;
		/** Changes the title only. */
		rename(id: string, title: string): Promise<DocumentRecord>;
		/** A new document from the newest version, in the same place, named "<title> (copy)". A page is copied with its pictures. */
		duplicate(id: string): Promise<DocumentRecord>;
		/**
		 * Ctrl C, Ctrl X and Ctrl V on a Documents tab and in Files. The main
		 * process reads the system clipboard; the window only says where to paste.
		 */
		clipboard: {
			copy(ids: string[], mode: "copy" | "cut"): Promise<ClipboardCopyResult>;
			paste(place: DocumentPlace): Promise<PasteResult>;
			/**
			 * Puts the picture a preview shows on the system clipboard as a
			 * picture, read in the main process from the same source the preview
			 * was made from, never a path (decision 83). Interface only.
			 */
			copyPicture(source: FilePreviewSource): Promise<void>;
		};
		/** A new document from the newest version, under another client or project. */
		copyTo(id: string, target: DocumentMoveInput): Promise<DocumentRecord>;
		/** Keeps a PDF of the newest version as the next version. `via: "juno"` means the layout may differ. */
		convertPdf(id: string): Promise<ConvertPdfResult>;
		/** What to draw for a file. Never a path; pictures and Word files come as `app://preview/` addresses. */
		preview(source: FilePreviewSource, options?: FilePreviewOptions): Promise<FilePreview>;
		/**
		 * Opens the newest version in the operating system's app for it: a working
		 * copy whose saved edits come back as versions, or read only when it is signed.
		 */
		open(id: string): Promise<{ readOnly: boolean }>;
		/**
		 * Starts the platform's drag of these documents' newest files, for a row
		 * dragged out of Juno. Hands back the names the dragged copies carry.
		 */
		startDrag(ids: string[]): Promise<string[]>;
		/** Fires when documents changed without this window asking, such as an edit saved in another app. */
		onChanged(listener: (change: DocumentsChanged) => void): () => void;
		/** Newest first. */
		versions(documentId: string): Promise<DocumentVersion[]>;
		/** Opens one version in its app. Anything but the newest opens read only. */
		openVersion(versionId: string): Promise<{ readOnly: boolean }>;
		/** Opens the signing details of a stamped or signed version. */
		openCertificate(versionId: string): Promise<void>;
		/** The document's PDF, for the placement page. Never a path. */
		readPdf(id: string): Promise<Uint8Array>;
		/** One version's PDF, for the viewer. Never a path. */
		readVersion(versionId: string): Promise<Uint8Array>;
		/** Saves a copy where the person chooses. The path saved to, or null when cancelled. */
		downloadVersion(versionId: string): Promise<string | null>;
		/**
		 * A native yes or no when the version is not the newest, worded for what
		 * `use` will really do. True straight away for the newest.
		 */
		confirmVersionUse(versionId: string, use: VersionUse): Promise<boolean>;
		/** Asks in a native dialog, then deletes the version. False when cancelled. */
		deleteVersion(versionId: string): Promise<boolean>;
		/** What has happened to the document, newest first. */
		timeline(documentId: string): Promise<DocumentTimelineEntry[]>;
		setStatus(id: string, statusId: string | null): Promise<DocumentRecord>;
		remove(id: string): Promise<DocumentRecord>;
		restore(id: string): Promise<DocumentRecord>;
		/** The full printable HTML, for showing in a sandboxed frame. */
		previewHtml(id: string): Promise<string>;
		/** Writes the PDF and returns the document with its path filled in. */
		renderPdf(id: string): Promise<DocumentRecord>;
		sign(input: SignDocumentInput): Promise<DocumentSignature>;
		signatures(documentId: string): Promise<DocumentSignature[]>;
		/** Opens the PDF in whatever the OS uses for one. */
		openPdf(id: string): Promise<{ readOnly: boolean }>;
	};

	signingCertificate: {
		/** Null when none is imported. Never returns the key or the file. */
		get(): Promise<SigningCertificateInfo | null>;
		/**
		 * Opens a picker for a .p12 or .pfx and checks the passphrase opens it. Null
		 * when cancelled. The passphrase is not kept, only asked for again at signing.
		 */
		choose(passphrase: string): Promise<SigningCertificateInfo | null>;
		remove(): Promise<void>;
	};

	reminders: {
		list(query?: ReminderListQuery): Promise<Reminder[]>;
		get(id: string): Promise<Reminder | null>;
		create(input: ReminderInput): Promise<Reminder>;
		update(id: string, patch: ReminderPatch): Promise<Reminder>;
		/**
		 * A one-off finishes. A recurring one rolls forward to its next occurrence.
		 * `dueOn` is the occurrence the caller showed: when the reminder has moved
		 * past it, or is already done, nothing changes.
		 */
		complete(id: string, note?: string | null, dueOn?: IsoDate): Promise<Reminder>;
		snooze(id: string, until: IsoDate): Promise<Reminder>;
		reopen(id: string): Promise<Reminder>;
		remove(id: string): Promise<Reminder>;
		restore(id: string): Promise<Reminder>;
		history(id: string): Promise<ReminderCompletion[]>;
		/** Computed from the records, never stored. */
		suggestions(): Promise<ReminderSuggestion[]>;
		/** Turns a suggestion into a real reminder. */
		accept(suggestion: ReminderSuggestion): Promise<Reminder>;
		/** Opens a reminder's action link in the real browser. */
		openAction(id: string): Promise<void>;
	};

	/**
	 * A company's icon beside its mail and its client (decision 119). Off until
	 * the owner switches it on. It takes addresses and ids, never a URL: which
	 * site is asked is worked out in the main process.
	 */
	logos: {
		settings(): Promise<SenderLogoSettings>;
		setEnabled(enabled: boolean): Promise<SenderLogoSettings>;
		/** Removes the saved icons. */
		clear(): Promise<SenderLogoSettings>;
		/** The saved logo's address per mail address. Missing ones are fetched and announced. */
		forAddresses(addresses: string[]): Promise<Record<string, string>>;
		forClients(ids: string[]): Promise<Record<string, string>>;
		onChange(listener: () => void): () => void;
	};

	calendar: {
		/** Every occurrence between two dates, with reminders and deadlines when asked. */
		list(query: CalendarRangeQuery): Promise<CalendarItem[]>;
		get(id: string): Promise<CalendarEvent | null>;
		create(input: CalendarEventInput): Promise<CalendarEvent>;
		/**
		 * A series needs a scope: this occurrence, this and following, or all.
		 * Returns the event that now holds the edited occurrences, which for
		 * "following" is a new series.
		 */
		update(id: string, patch: CalendarEventPatch, target?: CalendarEditTarget): Promise<CalendarEvent>;
		/** The same scopes. "all" soft-deletes; the others change the series. */
		remove(id: string, target?: CalendarEditTarget): Promise<CalendarEvent>;
		restore(id: string): Promise<CalendarEvent>;
		/** The guests of an event. For a series, of the whole series. */
		attendees: {
			list(eventId: string): Promise<EventAttendee[]>;
			/** Makes the list exactly this. Mails nothing. */
			set(eventId: string, guests: EventAttendeeInput[]): Promise<EventAttendee[]>;
		};
		/** Queues one mail for the guests who have not been sent the current version. */
		invite(eventId: string, accountId?: string): Promise<CalendarInvitationResult>;
		/** Queues a cancellation for the guests who were invited, for a removed event too. */
		cancelInvitation(eventId: string, accountId?: string): Promise<CalendarInvitationResult>;
		/** Asks where to save, writes the file. Null when the person cancels. */
		exportIcs(query: CalendarRangeQuery): Promise<string | null>;
		/** Asks for a file, reads it in. Null when the person cancels. */
		importIcs(): Promise<CalendarImportResult | null>;
		/** Calendars synced both ways over CalDAV (decision 118). No method returns a password. */
		accounts: {
			list(): Promise<CalendarAccount[]>;
			/** Signs in and lists the calendars there, saving nothing. */
			find(input: CalendarAccountInput): Promise<CalendarDiscovery>;
			/** Saves the account with the ticked calendars and syncs it. */
			connect(input: CalendarAccountInput, ticked: string[]): Promise<CalendarAccount>;
			sync(id: string): Promise<CalendarAccount>;
			setSynced(calendarId: string, synced: boolean): Promise<CalendarAccount>;
			changePassword(id: string, password: string): Promise<CalendarAccount>;
			/** Forgets the password. `keepEvents` leaves the events in Juno as its own. */
			remove(id: string, keepEvents: boolean): Promise<void>;
			/** The line an event showed about a lost edit has been read. */
			seenNotice(eventId: string): Promise<void>;
			/** A sync finished. Returns an unsubscribe. */
			onChange(listener: () => void): () => void;
		};
		/**
		 * Calendars read from an address and kept up to date. The address goes in
		 * and never comes back out: a row shows its host only.
		 */
		subscriptions: {
			list(): Promise<CalendarSubscription[]>;
			get(id: string): Promise<CalendarSubscription | null>;
			/** Fetches the address once and says what it holds. Saves nothing. */
			preview(url: string): Promise<CalendarSubscriptionPreview>;
			/** Fetches it, and saves nothing when that fails. */
			create(input: CalendarSubscriptionInput): Promise<CalendarSubscription>;
			update(id: string, patch: CalendarSubscriptionPatch): Promise<CalendarSubscription>;
			/** Fetches it again. A failure is written on the row, not thrown. */
			refresh(id: string): Promise<CalendarSubscription>;
			remove(id: string): Promise<CalendarSubscription>;
		};
	};

	geocoding: {
		/**
		 * Matches from Juno's own data: a client's stored address, or a location
		 * typed on a past event. No network, so this is safe to call on every
		 * keystroke.
		 */
		suggestLocal(query: string): Promise<LocationSuggestion[]>;
		/**
		 * One request to OpenStreetMap's address search, sent only when the person
		 * asks for it. Never called automatically.
		 */
		lookupAddress(query: string): Promise<AddressCandidate[]>;
	};

	mail: {
		accounts: {
			/**
			 * Server settings for an address, so adding an account is a password
			 * rather than six fields. Nothing is saved and nothing is fetched.
			 */
			guess(email: string, provider?: MailProviderId | null): Promise<MailAutoconfig>;
			/**
			 * Asks DNS who handles mail for the domain, which names the provider
			 * when the domain does not. A network request, so it is a separate
			 * call a person asks for. Null means the host is not one Juno knows.
			 */
			lookUp(email: string): Promise<MailAutoconfig | null>;
			list(): Promise<MailAccount[]>;
			get(id: string): Promise<MailAccount | null>;
			/** The password goes in here and is never readable again. */
			create(input: MailAccountInput): Promise<MailAccount>;
			update(id: string, patch: MailAccountPatch): Promise<MailAccount>;
			/** Also forgets the password. Messages stay until a purge. */
			remove(id: string): Promise<MailAccount>;
			/** Removed accounts that still hold mail here, with what they hold. */
			removed(): Promise<RemovedMailAccount[]>;
			/**
			 * Deletes every message, attachment and composed message stored for a
			 * removed account, for good. `confirmEmail` has to be the account's
			 * address. Nothing changes on the server.
			 */
			purge(id: string, confirmEmail: string): Promise<MailPurgeResult>;
			/**
			 * Tries the settings without saving. Leave the password out to test an
			 * existing account with its stored one.
			 */
			test(input: {
				id?: string;
				imapHost?: string;
				imapPort?: number;
				imapSecurity?: MailSecurity;
				username?: string;
				password?: string;
			}): Promise<MailConnectionTest>;
			/** The outgoing side, the same way. Nothing is sent. */
			testSmtp(input: {
				id?: string;
				smtpHost?: string | null;
				smtpPort?: number;
				smtpSecurity?: MailSecurity;
				smtpUsername?: string | null;
				username?: string;
				password?: string;
			}): Promise<MailConnectionTest>;
			/**
			 * Tries receiving and sending with the settings and the password or
			 * Microsoft sign-in given, and adds the account only when both work.
			 */
			connect(input: MailAccountInput): Promise<MailConnectResult>;
			/**
			 * Opens the page where a provider makes app passwords, in the browser.
			 * Takes the provider, never a URL: the main process looks the page up.
			 */
			openProviderPage(provider: MailProviderId): Promise<void>;
			/**
			 * Opens Microsoft sign-in in the browser and waits for the person to
			 * finish there. Returns an id for the sign-in, never a token. There is
			 * no agent tool for this.
			 */
			signInWithMicrosoft(email: string): Promise<MailSignInResult>;
			/** Stops a sign-in that is waiting on the browser. */
			cancelSignIn(): Promise<void>;
			/** Signs a Microsoft account in again after Microsoft stopped renewing it. */
			signInAgain(id: string): Promise<MailAccount>;
			/** Tries the new password both ways and stores it only when both accept it. */
			changePassword(id: string, password: string): Promise<MailPasswordChange>;
			/** Opens a picker in the main process. Null when it was cancelled. Shown in Juno only. */
			choosePicture(id: string): Promise<MailAccount | null>;
			removePicture(id: string): Promise<MailAccount>;
			/** The provider's own page for changing its password, in the browser. */
			openPasswordPage(provider: MailProviderId): Promise<void>;
		};
		folders: {
			list(accountId: string): Promise<MailFolder[]>;
			setSyncEnabled(id: string, enabled: boolean): Promise<MailFolder>;
			/** Makes the folder on the server, then lists it here. */
			create(input: { accountId: string; name: string; parentId?: string | null }): Promise<MailFolder>;
			rename(id: string, name: string): Promise<MailFolder>;
			/** Removes it from the server with everything in it. Confirmed first. */
			remove(id: string): Promise<MailFolder>;
		};
		/** Who a message can go to, and which clients an address belongs to. */
		recipients: {
			suggest(term: string, limit?: number): Promise<MailRecipientSuggestion[]>;
			clientsFor(addresses: string[]): Promise<MailMessageClient[]>;
		};
		sync: {
			/** One account, or every enabled one. Resolves when the run is over. */
			run(accountId?: string): Promise<MailSyncStatus[]>;
			status(): Promise<MailSyncStatus[]>;
			/** Progress, pushed by the main process while a sync runs. */
			onChange(listener: (status: MailSyncStatus) => void): () => void;
		};
		threads: {
			list(query?: MailThreadListQuery): Promise<MailThreadSummary[]>;
			/** The id of every thread the same filters match, in list order, with no rows built. */
			listIds(query?: MailThreadIdsQuery): Promise<string[]>;
			get(id: string): Promise<MailThread | null>;
			linkClient(id: string, clientId: string): Promise<MailThreadSummary>;
			unlinkClient(id: string): Promise<MailThreadSummary>;
			/** Files the conversation under a project, or takes it off one with null. Leaves its client alone. */
			linkProject(id: string, projectId: string | null): Promise<MailThreadSummary>;
			/** How many rows Drafts lists: the server's drafts and every message not sent yet. */
			countDrafts(accountId?: string): Promise<number>;
			countForClient(clientId: string): Promise<number>;
			/** Puts the conversation away until a time (decision 117). Nothing on the server changes. */
			snooze(id: string, until: string): Promise<MailSnooze>;
			/** Brings a snoozed conversation back now. */
			wake(id: string): Promise<MailSnooze>;
			/** Takes the "returned" mark off a conversation that has been opened. */
			seenReturn(id: string): Promise<void>;
		};
		/** The sent messages Juno is waiting on an answer to. */
		watches: {
			list(): Promise<MailWatch[]>;
			stop(id: string): Promise<MailWatch>;
		};
		/** Something was snoozed, came back or is no longer waited on. */
		onFollowupsChange(listener: () => void): () => void;
		/**
		 * Filing mail. Each of these changes the mailbox on the server first and
		 * the local rows second, so nothing here is undone by the next sync.
		 * Deleting for good is exactly that, on the server too, and the window
		 * confirms it with a count before calling.
		 */
		file: {
			archive(threadIds: string[]): Promise<MailFileResult>;
			trash(threadIds: string[]): Promise<MailFileResult>;
			junk(threadIds: string[]): Promise<MailFileResult>;
			moveToFolder(threadIds: string[], folderId: string): Promise<MailFileResult>;
			deleteForever(threadIds: string[]): Promise<number>;
			/** The same filing for single messages, which is what the reader's buttons do. */
			archiveMessages(messageIds: string[]): Promise<MailFileResult>;
			trashMessages(messageIds: string[]): Promise<MailFileResult>;
			junkMessages(messageIds: string[]): Promise<MailFileResult>;
			moveMessagesToFolder(messageIds: string[], folderId: string): Promise<MailFileResult>;
			deleteMessagesForever(messageIds: string[]): Promise<number>;
			setSeen(messageIds: string[], seen: boolean): Promise<number>;
			setThreadsSeen(threadIds: string[], seen: boolean): Promise<number>;
			setFlagged(messageIds: string[], flagged: boolean): Promise<number>;
			/** A whole folder read, or unread. Returns how many messages changed. */
			setFolderSeen(folderId: string, seen: boolean): Promise<number>;
			/** Everything in a folder, expunged on the server too. Confirmed first. */
			emptyFolder(folderId: string): Promise<number>;
		};
		messages: {
			get(id: string): Promise<MailMessage | null>;
			/** Beside the frame: text, blocked-image count and links. See MAIL_FRAME_ORIGIN. */
			body(id: string): Promise<MailMessageBody | null>;
		};
		attachments: {
			/** Opens it in the default app. Only plain document, image and media types. */
			open(id: string): Promise<void>;
			/** Copies it wherever the person chooses. Null when they cancel. */
			save(id: string): Promise<string | null>;
		};
		/** Opens a link from a message in the real browser, after a protocol check. */
		openLink(url: string): Promise<void>;
		/** Intros and outros, the lines added at the start and the end of a message. */
		blocks: {
			/** Intros first, then outros, each in the order that decides which wins. */
			list(kind?: ComposeBlockKind): Promise<ComposeBlock[]>;
			get(id: string): Promise<ComposeBlock>;
			create(input: ComposeBlockInput): Promise<ComposeBlock>;
			update(id: string, patch: ComposeBlockPatch): Promise<ComposeBlock>;
			remove(id: string): Promise<ComposeBlock>;
			/** Every block of the kind, once, in the new order. */
			reorder(kind: ComposeBlockKind, ids: string[]): Promise<ComposeBlock[]>;
			/** The intro and outro a new message gets, with variables filled in. */
			resolve(context: ComposeBlockContext): Promise<ComposeBlockResolution>;
			/** One block filled in for a message, whatever its rule says. */
			render(id: string, context: ComposeBlockContext): Promise<ComposeBlockRendered>;
			/** What each variable would be for a message like this, so the composer can flag a chip with nothing to put in. */
			values(context: ComposeBlockContext): Promise<Record<ComposeBlockVariable, string>>;
		};
		/** How a mail is laid out as it is typed: what Enter does in the composer. */
		writing: {
			get(): Promise<MailWritingSettings>;
			update(patch: Partial<MailWritingSettings>): Promise<MailWritingSettings>;
			/** The words added to the spell checker's dictionary, sorted. */
			words(): Promise<string[]>;
			/** Teaches the spell checker one word. Answers with the whole list. */
			addWord(word: string): Promise<string[]>;
			/** Takes an added word back out. Answers with the whole list. */
			removeWord(word: string): Promise<string[]>;
		};
		/**
		 * Rules per mailbox, checked top to bottom against new mail in the inbox
		 * after each sync (decision 64). They file on their own, so only the owner
		 * writes one here; an agent has to ask through the approval gate.
		 */
		rules: {
			/** The rules of one mailbox, in the order they are checked. */
			list(accountId: string): Promise<MailRule[]>;
			get(id: string): Promise<MailRule>;
			create(input: MailRuleInput): Promise<MailRule>;
			update(id: string, patch: MailRulePatch): Promise<MailRule>;
			remove(id: string): Promise<MailRule>;
			/** Every rule of the mailbox, once, in the new order. */
			reorder(accountId: string, ids: string[]): Promise<MailRule[]>;
			/** The rule in plain words, as an approval would show it. */
			describe(id: string): Promise<string>;
			/** What rules did to messages, newest first. */
			runs(query: MailRuleRunQuery): Promise<MailRuleRun[]>;
		};
		/**
		 * Styled mail (decision 85): what a new one starts from. A styled mail
		 * itself is a draft, read, saved and sent through `outbox`.
		 */
		styled: {
			/** The Start from list: styled mails, newest first, then the saved designs. One bounded page. */
			list(query?: StyledSourceQuery): Promise<StyledSourcePage>;
			/** One source's subject and the canvas a copy of it starts with. */
			get(kind: StyledSourceKind, id: string): Promise<StyledSourceDetail>;
			/** One source as the message it is, for its card. */
			preview(kind: StyledSourceKind, id: string): Promise<StyledSourcePreview>;
			/** A new styled draft, as a copy of a source or empty. Nothing is sent. */
			create(input: StyledDraftInput): Promise<MailOutboxMessage>;
			/** Takes a saved design out of the list. Nothing is deleted. */
			hideDesign(id: string): Promise<MailTemplate>;
		};
		/** The canvas editor's reads. Nothing here stores anything. */
		templates: {
			/** Reads hand-edited HTML back into a canvas. Stores nothing. */
			parseBody(html: string): Promise<MailLayout>;
			/**
			 * A Google font by name, with its files inline, so the canvas can show
			 * it. Juno builds the address itself and never fetches one it is given.
			 */
			loadGoogleFont(request: GoogleFontRequest): Promise<GoogleFontLoad>;
			/**
			 * Downloads a picture at a web address, for the editor and previews to
			 * draw. Only after the person confirmed the source; it refuses anything
			 * that is not a public https picture (services/mail-pictures.ts).
			 */
			loadPicture(address: string): Promise<PictureLoad>;
			/** One block as its HTML and CSS. Answers with the changed canvas; stores nothing. */
			convertBlock(input: MailBlockConversion): Promise<MailLayout>;
			/** A canvas in hand as the message it would be sent as. Stores nothing. */
			preview(input: MailLayoutPreviewInput): Promise<MailLayoutPreview>;
		};
		outbox: {
			list(query?: MailOutboxListQuery): Promise<MailOutboxMessage[]>;
			get(id: string): Promise<MailOutboxMessage | null>;
			counts(accountId?: string): Promise<MailOutboxCounts>;
			createDraft(input: MailDraftInput): Promise<MailOutboxMessage>;
			updateDraft(id: string, patch: MailDraftPatch): Promise<MailOutboxMessage>;
			/** The addresses, subject and quote an answer starts from. */
			replySeed(messageId: string, mode: MailReplyMode): Promise<MailReplySeed>;
			/** The same for a message Juno sent that has not synced back yet. Takes the outbox row's id. */
			replySeedOutgoing(outboxId: string, mode: MailReplyMode): Promise<MailReplySeed>;
			/** The person's press. Queues the message; the sender picks it up at once, or at sendAfter when that is later. */
			send(id: string, sendAfter?: string | null): Promise<MailOutboxMessage>;
			/** Lets a message that is waiting for its time go now. */
			sendNow(id: string): Promise<MailOutboxMessage>;
			/** Takes a message that has not gone out back to a draft, so it can be edited. */
			returnToDraft(id: string): Promise<MailOutboxMessage>;
			retry(id: string): Promise<MailOutboxMessage>;
			remove(id: string): Promise<MailOutboxMessage>;
			/** The person's press on Send with several drafts selected. Each is queued or refused on its own. */
			sendMany(ids: string[]): Promise<MailOutboxManyResult>;
			/** Deletes several messages that have not gone out, each on its own. */
			removeMany(ids: string[]): Promise<MailOutboxManyResult>;
			/**
			 * Files attached from this machine, of any kind. Sent and not kept,
			 * unless keep is set for a PDF, which then becomes a document once the
			 * message has gone.
			 */
			files: {
				/** The operating system's picker. Null when it is cancelled. */
				choose(outboxId: string): Promise<MailOutboxMessage | null>;
				/** A dropped file, as bytes. Never a path. */
				add(outboxId: string, input: { fileName: string; data: Uint8Array; fileDate?: string }): Promise<MailOutboxMessage>;
				/** A file of a project, by its id. Copied onto the draft; never kept again. */
				addFromProject(outboxId: string, assetId: string): Promise<MailOutboxMessage>;
				/**
				 * Puts the files of the message being forwarded on a draft, all or
				 * none: every attachment but its inline pictures, or what Juno kept
				 * of a message it sent. The id is the seed's `originalId`.
				 */
				addOriginals(outboxId: string, originalId: string): Promise<MailOutboxMessage>;
				remove(fileId: string): Promise<MailOutboxMessage>;
				setKeep(fileId: string, keep: boolean): Promise<MailOutboxMessage>;
			};
			/** State changes, pushed by the sender as it works. */
			onChange(listener: (message: MailOutboxMessage) => void): () => void;
			/**
			 * A draft an agent just wrote. The window opens it in the editor, like
			 * one a person started. It has not been sent and nothing can send it
			 * but the person pressing Send there.
			 */
			onAgentDraft(listener: (message: MailOutboxMessage) => void): () => void;
		};
	};
}

declare global {
	interface Window {
		juno: JunoApi;
	}
}
