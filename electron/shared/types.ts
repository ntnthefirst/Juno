/**
 * The shapes that cross the preload bridge, shared by the main process and the
 * renderer. Both sides import from here so a change breaks the typecheck rather
 * than showing up at runtime.
 *
 * Rules that apply to everything in this file:
 * - Timestamps are UTC ISO-8601 strings. Never a Date object: a Date survives
 *   structured clone but not the JSON serialisation the MCP adapter uses, so the
 *   two callers would see different things (see .claude/rules/verify.md).
 * - Money is integer cents, never a float and never a decimal string.
 * - Calendar dates with no time are `YYYY-MM-DD`, not a UTC instant.
 * - Nothing here ever carries a credential.
 */

import type { DataTree } from "./data-tree";
import type { DrawingPreview, ModelPreview } from "./model-preview";
import type { VatSettings } from "./vat";

export type Iso = string;
export type IsoDate = string;
export type Cents = number;

/** Every row Juno stores carries these. See decision 4. */
export interface Standard {
	id: string;
	ownerId: string;
	createdAt: Iso;
	updatedAt: Iso;
	deletedAt: Iso | null;
}

/* --------------------------------------------------------- client timeline */

/**
 * Something the user wrote down about a client, usually because it left no
 * other trace. A phone call is the case this exists for.
 */
export interface ClientNote extends Standard {
	clientId: string;
	/** When it happened, which is not when it was typed in. */
	happenedAt: Iso;
	kind: ClientNoteKind;
	title: string;
	body: string | null;
}

export type ClientNoteKind = "note" | "call" | "meeting";

export interface ClientNoteInput {
	clientId: string;
	title: string;
	/** Defaults to now. */
	happenedAt?: Iso;
	kind?: ClientNoteKind;
	body?: string | null;
}

export interface ClientNotePatch {
	happenedAt?: Iso;
	kind?: ClientNoteKind;
	title?: string;
	body?: string | null;
}

export type ClientTimelineKind = "note" | "mail" | "document" | "event" | "reminder" | "project" | "status";

/**
 * One line in a client's history, whichever table it came from.
 *
 * `at` is always an instant and is what the stream sorts on. `on` is set
 * instead when the underlying record is a date with no time: a deadline, a
 * reminder, an all-day appointment. The interface shows `on` when it is there
 * and never converts it, because midnight UTC is the day before in Brussels for
 * half the year and a deadline that moves is the bug that appears twice a year.
 */
export interface ClientTimelineEntry {
	/** Unique across sources: the kind and the row id, so a list key is safe. */
	id: string;
	kind: ClientTimelineKind;
	at: Iso;
	on: IsoDate | null;
	title: string;
	/** One line under the title, already in words. */
	detail: string | null;
	/** The row this came from, so the interface can open it. */
	entityId: string;
	/**
	 * A note's own kind, or a reminder's category, or null. It picks an icon
	 * and nothing else, so a value nothing recognises is safe to ignore.
	 */
	variant: string | null;
	/**
	 * Set only on a "status" entry: both ends of the change, resolved to a
	 * label and a tone at read time, hidden or not (.claude/rules/data.md
	 * section 9). Null is "no status", which is a status a client can move to
	 * or from. `title` already spells the change out in words, for anything
	 * that reads the timeline as plain text; this is what lets the interface
	 * colour just the two names.
	 */
	statusChange?: {
		from: ClientTimelineStatusName | null;
		to: ClientTimelineStatusName | null;
	};
}

export interface ClientTimelineStatusName {
	label: string;
	/** A token name from brand/tokens.css, never a hex value. See StatusBadge. */
	tone: string | null;
}

export interface ClientTimelineQuery {
	clientId: string;
	/** Left out means every kind. */
	kinds?: ClientTimelineKind[];
	limit?: number;
	/** Only entries older than this, for the next page. */
	before?: Iso;
}

/* ------------------------------------------------------------------ clients */

export interface Client extends Standard {
	name: string;
	sortName: string;
	statusId: string | null;
	website: string | null;
	vatNumber: string | null;
	/** Free text, Markdown. Rendered the way a calendar event's notes are. */
	notes: string | null;
	/** A value of `CLIENT_LANGUAGES`. */
	language: string;
}

/** What a list row needs, resolved, so the renderer does not join by hand. */
export interface ClientSummary {
	id: string;
	name: string;
	status: ReferenceItem | null;
	/** The primary address's city, if there is one. */
	city: string | null;
	/** The primary email, if there is one. */
	email: string | null;
	projectCount: number;
	openProjectCount: number;
	/** The newest change to the client, its projects, documents or notes. UTC ISO-8601. */
	lastActivityAt: Iso;
}

export type ClientInput = Partial<Omit<Client, keyof Standard | "sortName">> & { name: string };

/**
 * What the new-client window sends: the client, plus the contact details typed
 * beside it. Each detail becomes the client's primary row of its kind.
 */
export type ClientIntakeInput = ClientInput & {
	email?: string | null;
	phone?: string | null;
	/** One line, stored as the first address line. */
	address?: string | null;
	/**
	 * Several of each kind, for a caller that has them all at hand (the agent).
	 * Each entry is what the matching child record normally takes, without the
	 * client id. Giving `emails` together with `email` (or the same for phone and
	 * address) is refused, because it is unclear which one is meant to be first.
	 */
	emails?: Array<Omit<ClientEmailInput, "clientId">>;
	phones?: Array<Omit<ClientPhoneInput, "clientId">>;
	addresses?: Array<Omit<ClientAddressInput, "clientId">>;
	links?: Array<Omit<ClientLinkInput, "clientId">>;
	contacts?: Array<Omit<ContactInput, "clientId">>;
};

export type ClientPatch = Partial<Omit<Client, keyof Standard | "sortName">>;

/**
 * A client can carry several of each of these. `label` is free text rather
 * than a fixed list ("Facturatie", "Kantoor Leuven", "Magazijn"), because the
 * set of labels a business actually needs is not one Juno can predict. The
 * first one added for a client becomes primary automatically; after that,
 * `isPrimary` is only ever set explicitly.
 */
export interface ClientEmail extends Standard {
	clientId: string;
	email: string;
	label: string | null;
	isPrimary: boolean;
}

export type ClientEmailInput = Partial<Omit<ClientEmail, keyof Standard>> & {
	clientId: string;
	email: string;
};

export type ClientEmailPatch = Partial<Omit<ClientEmail, keyof Standard | "clientId">>;

export interface ClientPhone extends Standard {
	clientId: string;
	phone: string;
	label: string | null;
	isPrimary: boolean;
}

export type ClientPhoneInput = Partial<Omit<ClientPhone, keyof Standard>> & {
	clientId: string;
	phone: string;
};

export type ClientPhonePatch = Partial<Omit<ClientPhone, keyof Standard | "clientId">>;

export interface ClientLink extends Standard {
	clientId: string;
	/** website, linkedin, instagram, facebook, x, youtube, github or other. */
	kind: string;
	label: string | null;
	/** An absolute http or https address. */
	url: string;
}

export type ClientLinkInput = Partial<Omit<ClientLink, keyof Standard>> & {
	clientId: string;
	url: string;
};

export type ClientLinkPatch = Partial<Omit<ClientLink, keyof Standard | "clientId">>;

export interface ClientAddress extends Standard {
	clientId: string;
	/** "Kantoor Leuven", "Magazijn". Most clients only need one, so this is optional. */
	label: string | null;
	addressLine1: string;
	addressLine2: string | null;
	postalCode: string | null;
	city: string | null;
	country: string | null;
	isPrimary: boolean;
}

export type ClientAddressInput = Partial<Omit<ClientAddress, keyof Standard>> & {
	clientId: string;
	addressLine1: string;
};

export type ClientAddressPatch = Partial<Omit<ClientAddress, keyof Standard | "clientId">>;

/* ----------------------------------------------------------------- contacts */

export interface Contact extends Standard {
	clientId: string;
	name: string;
	role: string | null;
	email: string | null;
	phone: string | null;
	isPrimary: boolean;
	notes: string | null;
}

export type ContactInput = Partial<Omit<Contact, keyof Standard>> & {
	clientId: string;
	name: string;
};

export type ContactPatch = Partial<Omit<Contact, keyof Standard | "clientId">>;

/* ------------------------------------------------------------ whole client */

export type ClientDetailKind = "emails" | "phones" | "addresses" | "links" | "contacts";

/** A client with everything that hangs off it, in one read. */
export interface ClientProfile {
	client: Client;
	emails: ClientEmail[];
	phones: ClientPhone[];
	addresses: ClientAddress[];
	links: ClientLink[];
	contacts: Contact[];
	projects: {
		total: number;
		open: number;
		/** Open ones first, and at most twenty. */
		items: { id: string; name: string; status: string | null; dueOn: IsoDate | null; open: boolean }[];
	};
	counts: { documents: number; threads: number };
}

/**
 * Adds and edits across a client's details, saved together or not at all.
 * An edit names its row with `id` and carries only the fields that change.
 */
export interface ClientDetailChanges {
	clientId: string;
	add?: {
		emails?: Omit<ClientEmailInput, "clientId">[];
		phones?: Omit<ClientPhoneInput, "clientId">[];
		addresses?: Omit<ClientAddressInput, "clientId">[];
		links?: Omit<ClientLinkInput, "clientId">[];
		contacts?: Omit<ContactInput, "clientId">[];
	};
	update?: {
		emails?: (ClientEmailPatch & { id: string })[];
		phones?: (ClientPhonePatch & { id: string })[];
		addresses?: (ClientAddressPatch & { id: string })[];
		links?: (ClientLinkPatch & { id: string })[];
		contacts?: (ContactPatch & { id: string })[];
	};
}

/** Rows to take off a client, by id, across its details. */
export interface ClientDetailRemovals {
	clientId: string;
	emailIds?: string[];
	phoneIds?: string[];
	addressIds?: string[];
	linkIds?: string[];
	contactIds?: string[];
}

/* ----------------------------------------------------------------- projects */

/** app keeps the files under userData, custom keeps them in `storagePath`. */
export type ProjectStorageMode = "app" | "custom";

export interface Project extends Standard {
	/** Null for work that is not for anyone: Juno's own repository, a side project. */
	clientId: string | null;
	name: string;
	statusId: string | null;
	description: string | null;
	startsOn: IsoDate | null;
	dueOn: IsoDate | null;
	agreedValueCents: Cents | null;
	/** Whole minutes the work is expected to take. Null when nobody estimated it. */
	estimatedMinutes: number | null;
	notes: string | null;
	/** The checkout on this machine. Juno reads it and never writes to it. */
	localPath: string | null;
	storageMode: ProjectStorageMode;
	/** The folder chosen when `storageMode` is custom, absolute. */
	storagePath: string | null;
	coverAssetId: string | null;
}

export interface ProjectSummary {
	id: string;
	clientId: string | null;
	clientName: string | null;
	name: string;
	status: ReferenceItem | null;
	dueOn: IsoDate | null;
	agreedValueCents: Cents | null;
	description: string | null;
	localPath: string | null;
	/** So the screen can offer "what did I touch last" without reading each row. */
	updatedAt: string;
	/** The asset the card shows, already resolved to something that exists. */
	coverAssetId: string | null;
	/** The kinds of link this project has, so a card can show them without a second call. */
	linkKinds: ProjectLinkKind[];
	assetCount: number;
	commandCount: number;
}

/**
 * Storage and the cover are left out of both of these on purpose. Moving a
 * project's files copies them and then deletes the originals, and setting a
 * cover has to check the asset is still there, so neither is a field you set in
 * passing on a form that was really about a due date. They have their own
 * functions: projects.setStorage and projects.setCover.
 */
type ProjectWritable = Omit<Project, keyof Standard | "storageMode" | "storagePath" | "coverAssetId">;

export type ProjectInput = Partial<ProjectWritable> & { name: string };

export type ProjectPatch = Partial<ProjectWritable>;

export interface ProjectStorageChoice {
	mode: ProjectStorageMode;
	/** Required when the mode is custom, ignored otherwise. */
	path?: string | null;
	/** Carry the files that are already there across to the new folder. */
	move?: boolean;
}

/* ------------------------------------------------------------ time entries */

/**
 * Time spent on a project. A running timer has no end and no duration; both
 * are filled in when it stops. Only one runs at a time.
 */
export interface TimeEntry extends Standard {
	projectId: string;
	clientId: string | null;
	startedAt: Iso;
	endedAt: Iso | null;
	/** Whole minutes. Null while the timer runs. */
	durationMinutes: number | null;
	note: string | null;
}

export interface TimeEntryInput {
	projectId: string;
	/** UTC ISO-8601. Defaults to the duration before now. */
	startedAt?: Iso;
	durationMinutes: number;
	note?: string | null;
}

export interface TimeEntryPatch {
	startedAt?: Iso;
	durationMinutes?: number;
	note?: string | null;
}

export interface TimeTotals {
	/** Whole minutes of every finished entry. A running timer is not counted. */
	loggedMinutes: number;
	estimatedMinutes: number | null;
	entryCount: number;
}

/** The timer that is running, with the project's name so the title bar can say what it is for. */
export interface RunningTimer {
	entry: TimeEntry;
	projectName: string;
}

/* --------------------------------------------------------- project timeline */

export type ProjectTimelineKind =
	| "status"
	| "mail"
	| "quote"
	| "time"
	| "contract"
	| "created"
	| "folder";

export interface ProjectTimelineEntry {
	/** The kind and the row id, so a list key is safe. */
	id: string;
	kind: ProjectTimelineKind;
	at: Iso;
	title: string;
	/** One line under the title. */
	detail: string | null;
	/** The row this came from, so the interface can open it. Null for "created". */
	entityId: string | null;
}

export interface ProjectTimelineQuery {
	projectId: string;
	kinds?: ProjectTimelineKind[];
	limit?: number;
}

/* ----------------------------------------------------------- project links */

/**
 * What a link points at. The kind picks the icon and nothing else: opening one
 * is decided by whether the target parses as an https URL or a local path.
 */
export type ProjectLinkKind = "github" | "figma" | "website" | "design" | "docs" | "folder" | "other";

export interface ProjectLink extends Standard {
	projectId: string;
	kind: ProjectLinkKind;
	label: string;
	/** An https URL, or an absolute path to a folder or file on this machine. */
	target: string;
	notes: string | null;
	sortOrder: number;
}

export type ProjectLinkInput = Partial<Omit<ProjectLink, keyof Standard>> & {
	projectId: string;
	label: string;
	target: string;
};

export type ProjectLinkPatch = Partial<Omit<ProjectLink, keyof Standard | "projectId">>;

/* ------------------------------------------------------------ amounts due */

/** Where an amount stands today, in Brussels. Paid wins over overdue. */
export type AmountDueState = "open" | "overdue" | "paid";

/** How firm a payment reminder reads: the first, the second, and the last one. */
export type PaymentTone = "friendly" | "firm" | "final";

/**
 * What a client still owes on a project, as the owner noted it (decision 116).
 * A memory and a reminder, never an invoice (decision 9).
 */
export interface AmountDue extends Standard {
	projectId: string;
	/** What it is for, in the owner's words. A deposit, or a reference from their own tool. */
	label: string | null;
	amountCents: Cents;
	currency: string;
	dueOn: IsoDate;
	paidOn: IsoDate | null;
	/** An https address the owner pasted, put in a reminder as it is. */
	paymentLink: string | null;
	/** When a reminder draft was last made, not when anything was sent. */
	remindedAt: Iso | null;
	state: AmountDueState;
	/** Whole days past the due date. Zero when it is paid or not yet late. */
	daysLate: number;
}

/** An unpaid amount with the names that say whose it is. */
export interface OpenAmountDue extends AmountDue {
	projectName: string;
	clientId: string | null;
	clientName: string | null;
}

export interface AmountDueInput {
	projectId: string;
	label?: string | null;
	amountCents: Cents;
	/** Three letters. EUR when left out. */
	currency?: string;
	dueOn: IsoDate;
	paymentLink?: string | null;
}

export type AmountDuePatch = Partial<Omit<AmountDueInput, "projectId">>;

export interface PaymentReminderOptions {
	tone: PaymentTone;
	/** The mailbox it is written from. The first one that can send when left out. */
	accountId?: string | null;
}

/* ---------------------------------------------------------- project assets */

/**
 * managed: Juno copied the file into the project's folder and owns it, so
 * deleting the asset deletes the file. linked: the file stayed where it was,
 * which is what a ten-gigabyte export wants, and deleting the asset leaves it
 * alone.
 */
export type ProjectAssetStorage = "managed" | "linked";

/** Decides whether the file previews, and which placeholder it gets if not. */
export type ProjectAssetKind = "image" | "pdf" | "video" | "audio" | "archive" | "file";

export interface ProjectAsset extends Standard {
	projectId: string;
	fileName: string;
	storage: ProjectAssetStorage;
	/** Relative to the project folder when managed, absolute when linked. */
	path: string;
	byteSize: number | null;
	mimeType: string | null;
	kind: ProjectAssetKind;
	caption: string | null;
	sortOrder: number;
	/** Resolved absolute path, for showing where a file actually is. */
	absolutePath: string;
	/** False when the file behind the row is gone, which a linked file can be. */
	exists: boolean;
}

export type ProjectAssetPatch = {
	fileName?: string;
	caption?: string | null;
	sortOrder?: number;
};

/* -------------------------------------------------------- project commands */

/** An icon, not a mechanism. Both kinds run the same way. */
export type ProjectCommandKind = "shell" | "docker";

export interface ProjectCommand extends Standard {
	projectId: string;
	label: string;
	command: string;
	/** Null falls back to the project's local folder. */
	workingDir: string | null;
	kind: ProjectCommandKind;
	sortOrder: number;
}

export type ProjectCommandInput = Partial<Omit<ProjectCommand, keyof Standard>> & {
	projectId: string;
	label: string;
	command: string;
};

export type ProjectCommandPatch = Partial<Omit<ProjectCommand, keyof Standard | "projectId">>;

/**
 * A running command, held in memory rather than in the database. A process is
 * not a record: it does not survive a restart, and writing every line it prints
 * to SQLite would be a log file with extra steps.
 */
export interface ProjectRun {
	commandId: string;
	projectId: string;
	label: string;
	command: string;
	workingDir: string;
	state: "running" | "exited" | "failed";
	pid: number | null;
	startedAt: string;
	endedAt: string | null;
	exitCode: number | null;
	/** Why it could not start, or why it stopped badly. */
	error: string | null;
	/** The tail of what it printed. Bounded, oldest lines dropped first. */
	output: string[];
}

/** Where a project's own files are kept, and whether that folder is reachable. */
export interface ProjectStorageInfo {
	projectId: string;
	mode: ProjectStorageMode;
	/** The folder in use, absolute, whichever mode it is in. */
	path: string;
	/** Where the app would keep it, so the settings can offer a way back. */
	defaultPath: string;
	exists: boolean;
	/** Managed files only. A linked file is not Juno's to count. */
	fileCount: number;
	byteSize: number;
}

/** A project with what belongs to it, in one read. */
export interface ProjectProfile {
	project: Project;
	clientName: string | null;
	/** The status as it reads, or null for none. */
	status: string | null;
	links: ProjectLink[];
	storage: ProjectStorageInfo;
	/** What the client still owes or has paid on it, by due date. */
	amountsDue: AmountDue[];
	files: {
		total: number;
		/** At most twenty-five, in the project's own order. */
		items: {
			id: string;
			fileName: string;
			kind: ProjectAssetKind;
			mimeType: string | null;
			byteSize: number | null;
			caption: string | null;
			exists: boolean;
		}[];
	};
	counts: { documents: number; threads: number; commands: number };
}

/** How the projects screen is drawn. Kept in settings.json, not the database. */
export interface ProjectsView {
	layout: "grid" | "list" | "rows";
	/** Grid tile size. Ignored by the other two layouts. */
	size: "small" | "medium" | "large";
	/** Covers and thumbnails. Off gives a dense screen with no images at all. */
	previews: boolean;
	sort: "recent" | "name" | "due" | "client";
}

/* ------------------------------------------------------- reference data (16) */

/** The sets that ship. A set key is stable; its items are editable. */
export type ReferenceSetKey = "client_status" | "project_status" | "document_status" | "label";

export interface ReferenceSet extends Standard {
	key: ReferenceSetKey;
	label: string;
	description: string | null;
	allowsCustomItems: boolean;
}

export interface ReferenceItem extends Standard {
	setId: string;
	key: string;
	label: string;
	/** A token name from brand/tokens.css: ok, warn, risk, seal, accent. Never a hex. */
	tone: string | null;
	seedKey: string | null;
	isSystem: boolean;
	hiddenAt: Iso | null;
	customisedAt: Iso | null;
	sortOrder: number;
}

export interface ReferenceSetWithItems {
	set: ReferenceSet;
	items: ReferenceItem[];
}

export type ReferenceItemInput = {
	setId: string;
	label: string;
	key?: string;
	tone?: string | null;
	sortOrder?: number;
};

export type ReferenceItemPatch = Partial<Pick<ReferenceItem, "label" | "tone" | "sortOrder">>;

/** What a reset does with rows the user created themselves. */
export type ResetUserItems = "keep" | "remove";

export interface ResetResult {
	restored: number;
	unhidden: number;
	userItemsKept: number;
	userItemsRemoved: number;
}

/** Why an item cannot be removed outright. Hiding is always allowed. */
export interface ReferenceUsage {
	itemId: string;
	inUseBy: number;
}

/* ----------------------------------------------------------------- settings */

export type ThemeSetting = "system" | "light" | "dark";

/**
 * The tabs of the settings window, and what a deep link into it may name. The
 * main window uses this to send someone straight to mail accounts from the
 * screen that needs one.
 */
export type SettingsSection = "general" | "business" | "mail" | "documents" | "security" | "mcp";

/**
 * Somewhere inside a settings tab a screen can send you, beyond the tab: the
 * Add calendar page or a new rule on one mail account's page, which are on
 * Mail, Accounts, and the intros and outros, one of them or a new one of a
 * kind, which are on Mail, Intros and outros.
 */
export type SettingsTarget =
	| { kind: "add-calendar" }
	| { kind: "add-account" }
	| { kind: "new-rule"; accountId: string }
	| { kind: "blocks" }
	| { kind: "block"; blockId: string }
	| { kind: "new-block"; blockKind: ComposeBlockKind };

/** The four records that are made in a small window of their own (decision 60). */
export type NewRecordKind = "event" | "client" | "project" | "reminder";

/**
 * What a new-record window starts from. Every field is optional and checked on
 * both sides of the window boundary (shared/new-record.ts), because it travels
 * in the window's address. The window that edits a record (decision 109) is
 * the same one, given only the id: it reads the record itself.
 */
export interface NewRecordPrefill {
	clientId?: string;
	projectId?: string;
	/** YYYY-MM-DD. The day an event or a reminder falls on. */
	date?: string;
	/** Wall-clock, YYYY-MM-DDTHH:MM:SS, or YYYY-MM-DD for an all-day event. */
	startLocal?: string;
	endLocal?: string;
	allDay?: boolean;
	/** The id of the event, client or project being edited. */
	editId?: string;
	/** Editing a repeating event: the answer to which occurrences change. */
	scope?: CalendarScope;
	/** Editing a repeating event: the occurrence asked about, as its `occurrenceStartLocal`. */
	occurrence?: string;
}

/**
 * What `window.childClosed` carries: which kind of record the closed window
 * made or changed, if any.
 */
export interface ChildClosedInfo {
	created: NewRecordKind | null;
	changed: NewRecordKind | null;
}

/**
 * One of the owner's email addresses. Several are normal, at most one is
 * primary, and an address nobody reads is still worth recording: the one on an
 * old domain, the one a client insists on using, the one that only forwards.
 * The primary is what a generated document prints.
 */
export interface OwnerEmail {
	id: string;
	email: string;
	/** What it is for, in the owner's own words. "Invoices", "old domain". */
	label: string | null;
	isPrimary: boolean;
}

/** One of the owner's phone numbers. Same rules as OwnerEmail. */
export interface OwnerPhone {
	id: string;
	phone: string;
	label: string | null;
	isPrimary: boolean;
}

export interface OwnerProfile {
	businessName: string;
	firstName: string;
	lastName: string;
	vatNumber: string;
	/**
	 * The establishment unit number of the registered office, the Belgian
	 * vestigingsnummer that starts with a 2. Not the enterprise number, which is
	 * the VAT number without its country prefix.
	 */
	establishmentNumber: string;
	addressLine1: string;
	addressLine2: string;
	postalCode: string;
	city: string;
	country: string;
	iban: string;
	emails: OwnerEmail[];
	phones: OwnerPhone[];
}

/**
 * The scalar half of the profile. The two lists are edited one entry at a time,
 * so a patch that carried them would let a stale form wipe an address added
 * somewhere else.
 */
export type OwnerProfilePatch = Partial<Omit<OwnerProfile, "emails" | "phones">>;

export type OwnerEmailInput = {
	email: string;
	label?: string | null;
	isPrimary?: boolean;
};

export type OwnerEmailPatch = Partial<OwnerEmailInput>;

export type OwnerPhoneInput = {
	phone: string;
	label?: string | null;
	isPrimary?: boolean;
};

export type OwnerPhonePatch = Partial<OwnerPhoneInput>;

export interface AppSettings {
	theme: ThemeSetting;
	lock: LockSettings;
	owner: OwnerProfile;
	seedVersion: number;
	/**
	 * The version of the mail templates set this install has been through, 0 for
	 * never. It sits beside the reference data's version because it describes
	 * the installation, and it is what tells a first install from an upgrade.
	 */
	mailTemplateSeedVersion: number;
	/** The same for the intros and outros a first install is given. */
	mailBlockSeedVersion: number;
	/** The signature image stamped onto signed PDFs, or null when none is set. */
	signaturePath: string | null;
	/**
	 * A folder the person chose for new generated and imported documents, or null
	 * for the one inside the application's own data folder. Files already filed
	 * keep the path they were given, so changing this moves nothing.
	 */
	documentsFolder: string | null;
	/**
	 * Where invoicing actually happens. Juno never raises an invoice; an invoice
	 * reminder links here instead. See decision 9.
	 */
	accountingTool: AccountingTool;
	/** Where files are sent for the bookkeeping. Juno only hands files over (decision 9). */
	accountant: AccountantSettings;
	/** Which VAT returns Juno reminds about, decision 115. */
	vatReturns: VatSettings;
	/** The last day the daily summary was sent, so a restart does not repeat it. */
	lastNotifiedOn: IsoDate | null;
	/** What the person has been through once, so it is never shown twice. */
	/** How the projects screen is drawn. A preference, not a record. */
	projectsView: ProjectsView;
	/** Whether updates install themselves, and when the last check ran. */
	updates: UpdateSettings;
	/** Whether the agent server is on, and the port it was given if it was given one. */
	mcpServer: McpServerSettings;
	/** Toasts, the tray icon, the taskbar badge and the global shortcut. */
	desktop: DesktopSettings;
	/** How the composer lays out what is typed. */
	mailWriting: MailWritingSettings;
	/** Which kinds of suggestion the reader may make under a message. */
	suggestions: SuggestionSources;
	/** How far an agent may go on its own, per kind of thing it can do. */
	agentPermissions: AgentPermissions;
	/** The owner's standing instructions for every connected agent. */
	agentInstructions: AgentInstructions;
	/** A company's icon beside its mail, fetched from its website (decision 119). */
	senderLogos: boolean;
}

export type SuggestionKind = "event" | "project" | "reminder";

/** One thing offered under a message. The words are the whole of what a person is asked. */
export interface MessageSuggestion {
	kind: SuggestionKind;
	messageId: string;
	/** "Janssens mentions Friday at 10:00" */
	headline: string;
	/** "Add "Delivery, oak table" to the calendar?" */
	question: string;
}

/** What pressing the button on a suggestion did. */
export type SuggestionOutcome =
	| { kind: "event"; event: CalendarEvent }
	| { kind: "reminder"; reminder: Reminder }
	| { kind: "project"; thread: MailThreadSummary; projectId: string; projectName: string };

/**
 * One switch per place a suggestion can come from. Both are on by default,
 * because a suggestion costs nothing until a button is pressed, and either can
 * be turned off without touching the other.
 */
export interface SuggestionSources {
	/** A day and a time in a message, offered as a calendar event. */
	calendar: boolean;
	/** A project's name in a message, offered as a link to that project. */
	projects: boolean;
	/** A request by a day, or a promise to come back, offered as a reminder. */
	reminders: boolean;
}

/**
 * The five rows of the permissions page. Every tool belongs to exactly one
 * (services/agent-permissions.ts), and the level of that row decides whether
 * a call is refused, parked for a person, or run.
 */
export type AgentPermissionKind = "read" | "change" | "drafts" | "send" | "delete";

export type AgentLevel = "off" | "ask" | "allow";

export type AgentPermissions = Record<AgentPermissionKind, AgentLevel>;

/** What one row of the permissions page says about itself, so the page and the service cannot drift. */
export interface AgentPermissionRow {
	kind: AgentPermissionKind;
	label: string;
	description: string;
	/** Send, sign, file and delete: "Allow" is never available. */
	locked: boolean;
}

/** The permissions page: the rows as they are drawn, and where each is set. */
export interface AgentPermissionsView {
	rows: AgentPermissionRow[];
	levels: AgentPermissions;
}

/** The instructions page: what is written, and the areas that can be added. */
export interface AgentInstructionsView {
	instructions: AgentInstructions;
	areas: { id: string; label: string }[];
	maxLength: number;
}

/** Text for the agent about one area of the business, such as clients or documents. */
export interface AgentInstructionArea {
	area: string;
	text: string;
}

/** What the owner wants every connected agent to read before it starts. */
export interface AgentInstructions {
	everyone: string;
	mail: string;
	areas: AgentInstructionArea[];
}

/**
 * What Juno does at the edge of the desktop on Windows: toasts, the tray icon,
 * the taskbar badge and one global shortcut. Whether closing the window keeps
 * Juno running is `McpServerSettings.background`, shown on the same page.
 */
export interface DesktopSettings {
	/** Show Windows notifications at all. */
	toasts: boolean;
	/** Keep an icon in the notification area. It stays while Juno runs in the background, whatever this says. */
	tray: boolean;
	/** The number of agent requests waiting, drawn on the taskbar button. */
	badge: boolean;
	/** A shortcut that works from any program. Off until a person turns it on. */
	newNoteShortcut: { enabled: boolean; accelerator: string };
}

/**
 * What Enter does in the composer. Spaced leaves an empty line between
 * paragraphs and Close goes to the next line with no gap. Shift and Enter is
 * always the next line, with no gap.
 */
export type MailLineSpacing = "spaced" | "close";

/** A language the spell checker has a dictionary for. Both ship inside Juno. */
export type SpellLanguage = "nl" | "en";

/** How the owner likes a mail laid out and checked as it is typed. */
export interface MailWritingSettings {
	lineSpacing: MailLineSpacing;
	/** Underline words the dictionaries do not know, and offer corrections on a right click. */
	spellCheck: boolean;
	/** The languages a message may be written in. Never empty. */
	spellLanguages: SpellLanguage[];
	/** Check each message in the one language it is written in, rather than in all of them at once. */
	detectLanguage: boolean;
}

/** The word under the pointer when a field was right-clicked, if the spell checker does not know it. */
export interface SpellingAtPointer {
	/** Empty when the word is spelled right, or there was no word. */
	word: string;
	suggestions: string[];
}

/** The shortcut as the settings page shows it: taken, or why it is not. */
export interface ShortcutStatus {
	registered: boolean;
	/** Set when it is on but could not be taken, in words that say what to do. */
	problem: string | null;
}

/** Any of the switches, each on its own. */
export type DesktopPatch = Partial<Omit<DesktopSettings, "newNoteShortcut">> & {
	newNoteShortcut?: Partial<DesktopSettings["newNoteShortcut"]>;
};

/** What the page reads in one go. */
export interface DesktopView {
	settings: DesktopSettings;
	shortcut: ShortcutStatus;
	/** Whether closing the window keeps Juno running. */
	keepRunning: boolean;
	/** False off Windows, where none of this exists. */
	supported: boolean;
}

/** What the main process asks the main window to do for it. Only sent while Juno is unlocked. */
export type ShellRequest = { kind: "agent" } | { kind: "new-page" } | { kind: "walkthrough" };

export interface McpServerSettings {
	/** On by default: the point of it is that an agent can just be pointed at it. */
	enabled: boolean;
	/** Null means the default for this build. */
	port: number | null;
	/**
	 * Start with the computer and stay running with no window, so an agent can
	 * reach Juno without anyone opening it. On by default; it only means
	 * something while the server is on.
	 */
	background: boolean;
}

export interface AccountingTool {
	name: string;
	url: string;
}

/* --------------------------------------------------------------- accountant */

export type { VatScheme, VatSettings } from "./vat";

export interface AccountantSettings {
	/** The accountant's inbox address. Empty when nobody has been set. */
	email: string;
	/** What the person calls it, "Yuki" or "Octopus". May be empty. */
	label: string;
	/** The mail account files are sent from. Null for the first account. */
	accountId: string | null;
}

export type AccountantSettingsPatch = Partial<AccountantSettings>;

/** What to hand over. A document means its newest file. Any mix, at least one. */
export interface AccountantSources {
	documentIds?: string[];
	versionIds?: string[];
	attachmentIds?: string[];
}

/** One file that was queued, and the message carrying it. */
export interface AccountantQueued {
	fileName: string;
	outboxMessageId: string;
	handoffId: string;
	documentId: string | null;
	versionId: string | null;
	attachmentId: string | null;
}

export interface AccountantSendResult {
	address: string;
	label: string;
	queued: AccountantQueued[];
}

/** A file that was handed to the accountant. */
export interface AccountantHandoff {
	id: string;
	ownerId: string;
	createdAt: string;
	updatedAt: string;
	deletedAt: string | null;
	documentId: string | null;
	versionId: string | null;
	/** The received attachment it was, when it came straight from a mail. */
	mailAttachmentId: string | null;
	fileName: string;
	address: string;
	outboxMessageId: string;
	/** Null until the message has actually gone. */
	sentAt: string | null;
}

/** Two calendar days, YYYY-MM-DD, both included, read in Belgian time. */
export interface DayPeriod {
	from: string;
	to: string;
}

/** Which documents the window wants listed. */
export interface DocumentListFilter {
	clientId?: string;
	projectId?: string;
	/** Created in these days and never sent to the accountant. */
	notSentToAccountant?: DayPeriod;
}

export interface AccountantExportQuery extends DayPeriod {
	clientId?: string;
	projectId?: string;
}

export interface AccountantExportResult {
	path: string;
	/** Files put in the ZIP. */
	files: number;
	/** Documents listed in index.csv with no file, by title. */
	missing: string[];
}

export interface HoursExportQuery extends DayPeriod {
	clientId?: string;
	projectId?: string;
}

/* ------------------------------------------------------------------ updates */

/**
 * What a settings screen has to draw, and the only thing that decides which
 * button it offers. One field rather than a set of booleans, because
 * "downloading" and "ready" are not two independent facts.
 */
export type UpdateStage =
	/** Not a packaged build, so there is no version to compare and nothing to install. */
	| "unsupported"
	/** Nothing has been checked yet this launch. */
	| "idle"
	| "checking"
	/** Checked, and this is the newest release there is. */
	| "current"
	/** A newer release exists and has not been downloaded. */
	| "available"
	| "downloading"
	/** Downloaded and waiting. Installing is a restart away. */
	| "ready"
	/** Closing Juno so the installer can replace it. Nothing is cancellable from here. */
	| "installing"
	| "error";

/** One headed list inside a version's notes: New, Improvements or Fixes. */
export interface ReleaseNoteSection {
	title: string;
	/** Each a plain sentence about what the person notices. */
	items: string[];
}

/** What changed in one version, as written in build/release-notes.md. */
export interface ReleaseNote {
	version: string;
	/** `YYYY-MM-DD`, or null for notes that came without a date. */
	releasedAt: string | null;
	/** One or two sentences. */
	summary: string;
	sections: ReleaseNoteSection[];
}

export interface UpdateStatus {
	stage: UpdateStage;
	/** The version running right now. */
	currentVersion: string;
	/** The newer version, once a check has found one. */
	newVersion: string | null;
	/** When that release was published, so the screen can say how old it is. */
	releasedAt: Iso | null;
	/** What the newer version changes, as the update feed reports it. Null when it came without notes. */
	newNotes: ReleaseNote | null;
	/** 0 to 100 while downloading, 0 otherwise. */
	percent: number;
	lastCheckedAt: Iso | null;
	/** When the next automatic check is due. Null when none is scheduled. */
	nextCheckAt: Iso | null;
	autoInstall: boolean;
	/** A person asked for the install, so the app restarts the moment the download lands. */
	installRequested: boolean;
	/** One sentence, set only while the stage is error. */
	error: string | null;
}

export interface UpdateSettings {
	/**
	 * On: a found update downloads in the background and installs when Juno
	 * next closes, so the following launch is the new version. Off: nothing is
	 * downloaded until someone presses Install here.
	 */
	autoInstall: boolean;
	/** Persisted so a restart does not start the interval over. */
	lastCheckedAt: Iso | null;
}

/* --------------------------------------------------------------------- lock */

export type LockMethod = "none" | "passphrase" | "pin";

export interface LockSettings {
	method: LockMethod;
	/** Minutes of inactivity before locking. 0 disables the idle timer. */
	idleMinutes: number;
	lockOnSleep: boolean;
	lockOnMinimise: boolean;
}

export interface LockState {
	/** Whether a secret is configured at all. */
	configured: boolean;
	locked: boolean;
	method: LockMethod;
	/** Set while rate-limited after failed attempts. */
	lockedOutUntil: Iso | null;
	failedAttempts: number;
}

export interface UnlockResult {
	ok: boolean;
	/** Present when the attempt failed. */
	reason?: "wrong-secret" | "rate-limited" | "not-configured";
	lockedOutUntil?: Iso | null;
	remainingAttempts?: number;
}

/* ------------------------------------------------------------------- backup */

/** Where new documents are written, and whether that is the folder Juno made itself. */
export interface DocumentsFolder {
	path: string;
	isDefault: boolean;
}

export interface BackupInfo {
	path: string;
	createdAt: Iso;
	sizeBytes: number;
}

/* -------------------------------------------------------------------- misc */

export type SearchKind = "client" | "project" | "contact" | "document" | "event" | "mail";

export interface SearchHit {
	kind: SearchKind;
	id: string;
	title: string;
	subtitle: string | null;
	/** `YYYY-MM-DD` for a hit that has a date, so a list can be read in order. */
	on?: IsoDate | null;
}

export type RecentKind = "client" | "project" | "document" | "thread";

/** A record opened lately, with the name and place the menu draws. */
export interface RecentItem {
	id: string;
	kind: RecentKind;
	recordId: string;
	name: string;
	/** The client a project or document belongs to. Null when there is none. */
	context: string | null;
	/** UTC ISO-8601. */
	openedAt: string;
}

/* Intros and outros: a line added at the start or end of a message. */

export type ComposeBlockKind = "intro" | "outro";

/**
 * When a block is added on its own. Manual never is. The others are independent
 * tests, and when two blocks of one kind pass, the one higher in the list wins.
 */
export type ComposeBlockRule = "manual" | "client" | "new_contact" | "reply" | "project";

/** A value a block can carry. Stored in the text as {{name}}. */
export type ComposeBlockVariable = "client_name" | "first_name" | "project" | "date" | "my_name";

export interface ComposeBlock {
	id: string;
	ownerId: string;
	createdAt: string;
	updatedAt: string;
	deletedAt: string | null;
	kind: ComposeBlockKind;
	name: string;
	/** Dutch text with {{variable}} tokens. Line breaks are kept. */
	body: string;
	rule: ComposeBlockRule;
	sortOrder: number;
}

export interface ComposeBlockInput {
	kind: ComposeBlockKind;
	name: string;
	body: string;
	rule?: ComposeBlockRule;
}

export interface ComposeBlockPatch {
	name?: string;
	body?: string;
	rule?: ComposeBlockRule;
}

/** What the composer knows when it asks which block a message gets. */
export interface ComposeBlockContext {
	/** The message answers another one. */
	reply?: boolean;
	to?: MailAddress[];
	clientId?: string | null;
	projectId?: string | null;
}

/** A block with its variables filled in. Variables with no value come out empty. */
export interface ComposeBlockRendered {
	block: ComposeBlock;
	text: string;
	/** Variables that had no value for this message. */
	missing: ComposeBlockVariable[];
}

export interface ComposeBlockResolution {
	intro: ComposeBlockRendered | null;
	outro: ComposeBlockRendered | null;
}

export interface SearchQuery {
	term: string;
	/** Which kinds to look in. Left out means all of them. */
	kinds?: SearchKind[];
	limit?: number;
}

export interface AppInfo {
	version: string;
	databasePath: string;
	isDev: boolean;
	platform: NodeJS.Platform;
}

/* ------------------------------------------------- templates: declared inputs */

/**
 * What kind of answer an input wants. This decides the control shown when a
 * template is used, and how the value is formatted before it reaches the body.
 */
export type TemplateInputKind =
	| "text"
	| "textarea"
	| "number"
	| "money"
	| "date"
	| "choice"
	/** An https URL to a picture. Rendered as an image, not as its address. */
	| "image"
	/** An https URL, rendered as a link. */
	| "url";

/** A record value an input can be filled from when the template is used. */
export type InputSource =
	| "client_name"
	| "contact_first_name"
	| "contact_name"
	| "contact_email"
	| "contact_phone"
	| "client_email"
	| "client_vat"
	| "client_website"
	| "project_name";

/**
 * A value a template asks for when it is used, because nothing in the records
 * can answer it: the scope of the work, an amount agreed on the phone, a
 * deadline. The key is the extras key, so an input keyed `scope` is written
 * `{{document.scope}}` in the body.
 */
export interface TemplateInput {
	key: string;
	label: string;
	kind: TemplateInputKind;
	required: boolean;
	/** One sentence under the field. */
	help?: string | null;
	/** Offered as the starting value. */
	defaultValue?: string | null;
	/** The choices, for `choice`. Ignored for every other kind. */
	options?: string[];
	/**
	 * Filled in from the linked client or project when the template is used.
	 * The person can still change it, and an agent still passes its own value.
	 */
	source?: InputSource | null;
}

/* ----------------------------------------------- mail templates: the canvas */

/**
 * A colour in a mail template is a hex string, not a token.
 *
 * Every other surface in Juno reads `brand/tokens.css`, and this one cannot: a
 * message is read in somebody else's mail client, which has never heard of a
 * CSS variable. The same reason mail-html.ts writes the house palette out as
 * values.
 *
 * `#rgb`, `#rrggbb`, or `#rrggbbaa` for a colour with an opacity of its own,
 * Figma's percentage beside the hex. The compiler writes an opacity as
 * `rgba()` after the flat colour, so a client that cannot read `rgba()`, which
 * is Outlook on Windows, paints the colour solid rather than not at all.
 */
export type MailColor = string;

/** Which sides a stroke is drawn on. All four, or any of them, the way Figma's stroke sides work. */
export interface MailSides {
	top: boolean;
	right: boolean;
	bottom: boolean;
	left: boolean;
}

/** Pixels on each side. Email measures in pixels, not millimetres. */
export interface MailSpacing {
	top: number;
	right: number;
	bottom: number;
	left: number;
}

export type MailDirection = "row" | "column";
export type MailJustify = "start" | "center" | "end" | "between" | "around";
export type MailAlign = "start" | "center" | "end" | "stretch";
export type MailTextAlign = "left" | "center" | "right" | "justify";
/** The nine weights a typeface can have, by the names designers use for them. */
export type MailWeight =
	| "thin"
	| "extralight"
	| "light"
	| "normal"
	| "medium"
	| "semibold"
	| "bold"
	| "extrabold"
	| "black";

/** Where a block sits across its section, when that is not what the section says. */
export type MailSelfAlign = "auto" | "start" | "center" | "end" | "stretch";

export type MailVerticalAlign = "top" | "middle" | "bottom";
export type MailTextDecoration = "none" | "underline" | "strike";
export type MailTextCase = "none" | "upper" | "lower" | "title";

/**
 * Every element the Containers group in the toolbar can add. Each lays out
 * what is in it the way a section always has: flow, gap, padding, alignment,
 * breakpoints. A version 1 section becomes a `section` container; a `div`
 * added from the toolbar stays a `div`. Every other tag is written as itself.
 */
export type MailContainerTag = "section" | "div" | "header" | "footer" | "main" | "article" | "aside" | "nav";

/** Every level a heading's own tag can be. */
export type MailHeadingTag = "h1" | "h2" | "h3" | "h4" | "h5" | "h6";

/**
 * Every tag the Text group can add, bar heading, which has its own list. `ul`
 * and `ol` are a list: `html` holds its `<li>` items, sanitised for those tags
 * and nothing else.
 */
export type MailTextTag = "p" | "blockquote" | "pre" | "address" | "span" | "ul" | "ol";

/**
 * How a section arranges what is in it. Two choices, and there is deliberately
 * no third: nothing in a mail template is positioned absolutely, so a block is
 * placed by the rules of the section holding it or it is not placed at all.
 *
 * This is flexbox and grid as the author means them, and it is compiled to
 * literal `display:flex` and `display:grid`. Outlook on Windows renders with
 * Word's engine, which supports neither, and stacks every section into one
 * column with the gaps and the alignment dropped. The editor says so on the
 * section inspector rather than leaving it to be discovered by a client.
 */
export type MailSectionLayout =
	| {
			kind: "flex";
			direction: MailDirection;
			justify: MailJustify;
			align: MailAlign;
			/** Pixels between children. */
			gap: number;
			wrap: boolean;
	  }
	| {
			kind: "grid";
			columns: number;
			gap: number;
			/** Down the cell: `align-items`. */
			align: MailAlign;
			/**
			 * Across the cell: `justify-items`. Stretch is the grid's own default and
			 * writes nothing, which is what a grid saved before this field had.
			 */
			justify: MailAlign;
	  };

/**
 * A fill: one flat colour, or a two-stop linear gradient.
 *
 * A gradient is compiled as `background-image:linear-gradient(...)` with its
 * first stop written out as a plain `background-color` underneath, because
 * Outlook on Windows drops the image and would otherwise paint nothing at
 * all. Every fill therefore has a flat colour a client can fall back to.
 */
export type MailFill = (
	| { kind: "solid"; color: MailColor }
	| { kind: "gradient"; angle: number; from: MailColor; to: MailColor }
) & {
	/** Figma's eye on a fill: kept in the panel, left out of the message. */
	hidden: boolean;
};

/** How a border is drawn. Three values, because those are the three every mail
 * client draws the same way. */
export type MailStrokeStyle = "solid" | "dashed" | "dotted";

/** The four corners, for when they are not all the same. */
export interface MailCorners {
	topLeft: number;
	topRight: number;
	bottomRight: number;
	bottomLeft: number;
}

/**
 * A drop shadow, an inner shadow, or a blur.
 *
 * The same three effects Figma calls them, minus a background blur: that is
 * `backdrop-filter`, which no mail client on the list renders, and an effect
 * nothing applies is an effect that lies about what the message will look
 * like. A shadow compiles to `box-shadow` and a blur to `filter`, both of
 * which a client that does not know them ignores without breaking the layout.
 */
export type MailEffect = (
	| {
			kind: "shadow";
			/** Inside the box rather than under it. Figma's inner shadow. */
			inset: boolean;
			x: number;
			y: number;
			blur: number;
			spread: number;
			color: MailColor;
			/** 0 to 1. A shadow is almost never opaque. */
			opacity: number;
	  }
	| { kind: "blur"; radius: number }
) & {
	/** Figma's eye on an effect. */
	hidden: boolean;
};

/**
 * What a click on an element does. One target, one of three shapes: `link`
 * opens an https address, `mail` starts a message to an address and `call`
 * dials a number. The compiler builds `https://...`, `mailto:...` or `tel:...`
 * from `target` and runs the result through `safeHref`, so nothing else can be
 * written, and an element with no usable target is sent without a link.
 */
export interface MailClickAction {
	id: string;
	trigger: "click";
	kind: "link" | "mail" | "call";
	/** The address after `https://`, the email address, or the phone number. */
	target: string;
	/** Figma's eye: kept in the panel, left out of the message. */
	hidden: boolean;
}

/**
 * What the pointer resting on an element changes, one change per row. It is
 * written as a `:hover` rule in the head of the message, which Apple Mail, iOS
 * and Outlook on the web apply and Gmail and Outlook on Windows do not, so it
 * is only ever a nicety on top of a design that already works without it.
 */
export interface MailHoverAction {
	id: string;
	trigger: "hover";
	change: "fill" | "color" | "underline" | "opacity";
	/** For `fill`. */
	fill?: MailFill;
	/** For `color`: the text colour. */
	color?: MailColor;
	/** For `underline`: whether the text is underlined while the pointer is over it. */
	underline?: boolean;
	/** For `opacity`: 0 to 1. */
	opacity?: number;
	hidden: boolean;
}

/**
 * An action on an element: a click that opens something, or a hover that
 * changes how it looks. Nothing else, because focus, scroll and timed triggers
 * need a script, and every mail client removes scripts (docs/editors.md).
 */
export type MailAction = MailClickAction | MailHoverAction;

/**
 * The box around anything: a section or a single block.
 *
 * This is the appearance panel, and it is deliberately the set of Figma
 * controls that survives being read in somebody else's mail client: a fill, a
 * stroke, corner radii, opacity and effects. There is nothing here that
 * places the box, because nothing in this model is placed.
 *
 * `customCss` is declarations only (`text-transform:uppercase`), applied after
 * everything above it so a hand-written value wins. Anything that positions is
 * stripped on the way in by `sanitiseDeclarations` in
 * services/mail-layout.ts, because a template whose author can write
 * `position:absolute` is a template that has the thing this model exists to
 * prevent.
 */
export interface MailBoxStyle {
	fill: MailFill | null;
	padding: MailSpacing;
	/**
	 * Room outside the box, in pixels, zero on every side. A side the element's
	 * own alignment already sets to `auto` (centring, or pushing to an end) keeps
	 * that and takes no number; a table cell takes none at all, since a `td`
	 * ignores one.
	 */
	margin: MailSpacing;
	borderWidth: number;
	borderColor: MailColor | null;
	borderStyle: MailStrokeStyle;
	/** The sides the stroke is drawn on. A section with only a bottom stroke is a divider. */
	borderSides: MailSides;
	/** Figma's eye on the stroke: kept in the panel, left out of the message. */
	strokeHidden: boolean;
	/** Used for all four corners unless `corners` says otherwise. */
	borderRadius: number;
	corners: MailCorners | null;
	/** 0 to 1. 1 is opaque, and is what everything starts at. */
	opacity: number;
	effects: MailEffect[];
	/**
	 * A fixed width in pixels, or null to hug the content or fill the room.
	 * Compiled with `max-width:100%`, so a fixed box still gives way on a phone
	 * rather than pushing the message sideways.
	 */
	width: number | null;
	/**
	 * The least height, in pixels, measured the way Figma measures a height,
	 * padding and stroke included. Content taller than it still makes it
	 * taller. An empty section with one is how a divider or a gap is drawn.
	 */
	minHeight: number | null;
	/** Figma's clip content: whatever reaches past the box is cut off at its edge. */
	clip: boolean;
	customCss: string | null;
}

export interface MailTextStyle {
	color: MailColor | null;
	/**
	 * A family name: one of the system families every mail client has, or the
	 * family of a font the canvas links (`MailLayout.fonts`). Null is the
	 * message's own typeface.
	 */
	fontFamily: string | null;
	/** Pixels. Null leaves the shell's own size alone. */
	fontSize: number | null;
	/** A multiplier, so 1.5 is 150%. */
	lineHeight: number | null;
	/** Pixels between letters. Negative tightens. Null leaves it alone. */
	letterSpacing: number | null;
	weight: MailWeight;
	italic: boolean;
	decoration: MailTextDecoration;
	transform: MailTextCase;
	align: MailTextAlign;
	/** Where the text sits inside a block that is taller than it. */
	verticalAlign: MailVerticalAlign;
}

/**
 * One thing in a section.
 *
 * `grow` is the flex grow factor, and it is the only sizing control there is:
 * a block takes its content's width, or a share of what is left. No width in
 * pixels, because a mail body is read at widths this editor cannot know.
 *
 * `field` is a declared input placed as a block rather than typed as a
 * placeholder. It compiles to `{{document.<inputKey>}}`, or to an `<img>`
 * around it when the input it names is an image, which is what makes a picture
 * something a template can ask for.
 *
 * `html` is the escape hatch, and it is where anything the code view could not
 * place ends up. It is sanitised, never evaluated.
 */
/** What every block has, whatever kind it is. */
export interface MailBlockCommon {
	id: string;
	/** The flex grow factor. 0 hugs the content, 1 or more takes a share of what is left. */
	grow: number;
	/** Where it sits across its section, overriding the section's own alignment. */
	alignSelf: MailSelfAlign;
	/** Figma's eye. A hidden block stays on the canvas and is left out of the message. */
	hidden: boolean;
	/** At most one on-click action and one hover action per kind of change. Empty by default. */
	actions: MailAction[];
}

export type MailBlock = MailBlockCommon &
	(
		| { kind: "text"; tag: MailTextTag; html: string; text: MailTextStyle; box: MailBoxStyle }
		| { kind: "heading"; tag: MailHeadingTag; content: string; text: MailTextStyle; box: MailBoxStyle }
		| {
				kind: "button";
				label: string;
				/** A button block is its own link. Every other element links through an on-click action. */
				href: string;
				background: MailColor;
				/** The label's colour. The rest of its type is `text`, whose own colour is not used. */
				color: MailColor;
				radius: number;
				text: MailTextStyle;
				box: MailBoxStyle;
		  }
		| {
				kind: "image";
				src: string;
				alt: string;
				/** Pixels, or null for the picture's own width. */
				width: number | null;
				align: MailTextAlign;
				box: MailBoxStyle;
		  }
		| { kind: "divider"; color: MailColor; thickness: number; box: MailBoxStyle }
		| { kind: "spacer"; height: number }
		| { kind: "field"; inputKey: string; text: MailTextStyle; box: MailBoxStyle }
		/**
		 * A block that is its own HTML and CSS, edited as code. What any block
		 * becomes with "Convert to HTML", and what the code view puts anything
		 * it could not place into. The CSS is declarations for the element
		 * itself, or for a div around the markup when it is more than one
		 * element.
		 */
		| { kind: "html"; html: string; css: string }
	);

/**
 * A container: what a section always was, generalised to every tag the
 * Containers group offers and to holding other containers and columns as well
 * as blocks. A version 1 section is a container with `tag: "section"`,
 * `grow: 0`, and its blocks as `children`.
 */
export interface MailContainer {
	id: string;
	kind: "container";
	tag: MailContainerTag;
	/** Left out of the message and kept on the canvas, like a hidden layer. */
	hidden: boolean;
	/** Shown in the layers. Never rendered into the message. */
	name: string;
	/**
	 * Where a container narrower than its parent sits across it: at the start,
	 * in the middle or at the end, written as auto margins. "auto" and
	 * "stretch" are the start. One that fills its parent has nowhere to go.
	 */
	alignSelf: MailSelfAlign;
	/** Flex grow inside its parent, like a block's. 0 at the top level. */
	grow: number;
	layout: MailSectionLayout;
	box: MailBoxStyle;
	actions: MailAction[];
	children: MailNode[];
}

/**
 * One cell of a columns table. Widths are a percentage of the table, or null
 * to share what none of the others claimed.
 */
export interface MailColumnsCell {
	id: string;
	/** Percent of the table's width, 1 to 100, or null to share what is left. */
	width: number | null;
	verticalAlign: MailVerticalAlign;
	box: MailBoxStyle;
	actions: MailAction[];
	children: MailNode[];
}

export interface MailColumnsRow {
	id: string;
	cells: MailColumnsCell[];
}

/**
 * Columns: a table laid out for mail, the one layout that stays side by side
 * in Outlook on Windows ("the Outlook problem", docs/editors.md).
 */
export interface MailColumns {
	id: string;
	kind: "columns";
	hidden: boolean;
	name: string;
	alignSelf: MailSelfAlign;
	grow: number;
	/** Pixels between cells, compiled as cell padding: `border-spacing` is unreliable in mail. */
	gap: number;
	box: MailBoxStyle;
	actions: MailAction[];
	rows: MailColumnsRow[];
}

/** Anything that can sit in the tree: a container, a columns table, or a leaf block. */
export type MailNode = MailContainer | MailColumns | MailBlock;

/**
 * What a breakpoint changes about one block. Only how it looks and where it
 * sits: what it says, where it links and what it shows are the same at every
 * width, so they are not here. A field left out is whatever the wider
 * breakpoints, and in the end the default, say.
 */
export interface MailBlockOverride {
	hidden?: boolean;
	grow?: number;
	alignSelf?: MailSelfAlign;
	box?: Partial<MailBoxStyle>;
	text?: Partial<MailTextStyle>;
	/** A button's fill and label colour, a divider's colour. */
	background?: MailColor;
	color?: MailColor;
	radius?: number;
	/** A picture's width and alignment. */
	width?: number | null;
	align?: MailTextAlign;
	thickness?: number;
	/** A spacer's height. */
	height?: number;
}

/** What a breakpoint changes about one container, columns table or cell. */
export interface MailSectionOverride {
	hidden?: boolean;
	alignSelf?: MailSelfAlign;
	/** A container's or a columns table's share of the room in its own parent. */
	grow?: number;
	layout?: MailSectionLayout;
	box?: Partial<MailBoxStyle>;
}

/**
 * A width at and below which the message looks different: Figma's
 * breakpoints, written as a media query.
 *
 * A breakpoint starts as a copy of the default and holds only what is changed
 * at it, keyed by the id of the section or block, so a change to the default
 * reaches every breakpoint that did not change the same thing. A narrower
 * breakpoint starts from the wider ones, because that is how the media
 * queries stack in a client.
 */
export interface MailBreakpoint {
	id: string;
	name: string;
	/** The widest screen, in pixels, this applies to. */
	maxWidth: number;
	/**
	 * Keyed by id, and the name stayed even though it now covers every
	 * container, columns table and cell, not only a top-level section: the
	 * stored shape a breakpoint already has, and every template that has one
	 * keeps working with no data move.
	 */
	sections: Record<string, MailSectionOverride>;
	blocks: Record<string, MailBlockOverride>;
}

/**
 * One node of a canvas in hand, to be turned into the HTML and CSS it compiles
 * to: a block, or a container or columns table with everything under it as one
 * code block.
 */
export interface MailBlockConversion {
	layout: MailLayout;
	/** The container or cell holding the node directly, or null for the frame's own top level. */
	parentId: string | null;
	nodeId: string;
	/** What the template asks for, which decides how an input block compiles. */
	inputs?: TemplateInput[];
}

/** A Google font asked for by name, for the editor's canvas to paint with. */
export interface GoogleFontRequest {
	family: string;
	weights: number[];
	italic: boolean;
}

/**
 * A Google font the canvas can use: the stylesheet the message links, and
 * the same faces with their files written inline. The inline copy is for the
 * editor only and is never sent.
 */
export interface GoogleFontLoad {
	family: string;
	href: string;
	css: string;
}

/**
 * A picture at a web address, downloaded by the main process after the person
 * confirmed the source, for the editor and the previews to draw. Never sent.
 */
export interface PictureLoad {
	address: string;
	/** The bytes, inline. PNG, JPEG, GIF or WebP only. */
	dataUrl: string;
}

/** What a client that will not load a linked font shows in its place. */
export type MailFontFallback = "sans" | "serif" | "mono";

/**
 * A typeface the message links rather than one every client already has.
 *
 * Linked in the head of the message as a stylesheet, which Apple Mail, iOS,
 * Outlook for Mac and most Android clients load and Gmail and Outlook on
 * Windows do not. So every font carries a fallback, and the text is written in
 * `'Family', <fallback stack>` everywhere it is used: the message still reads
 * as intended in a client that ignores the link.
 *
 * A Google font is named rather than linked, and the stylesheet address is
 * built from the name. That is also what lets the editor show it: Juno asks
 * Google for it once by name, and never fetches an address a person or an
 * agent typed (security.md section 2). A font from anywhere else is a link the
 * recipient's client loads and Juno does not, so the canvas shows the
 * fallback for it and says so.
 */
export interface MailFont {
	/** The family name, exactly as the stylesheet declares it. What a text block names. */
	family: string;
	source: "google" | "link";
	/** An https stylesheet, for a linked font. Null for Google, where it is built from the name. */
	href: string | null;
	/** The weights to ask Google for, 100 to 900. */
	weights: number[];
	/** Whether to ask Google for the italics too. */
	italic: boolean;
	fallback: MailFontFallback;
}

/**
 * The editable shape of a mail template. `bodyHtml` is compiled from this on
 * every save, so the renderer, the placeholder substitution and the outbox
 * below them never learn that a canvas exists.
 *
 * `width` is the width the message is designed at, the default breakpoint.
 * With `widthMode` "fill" the message takes the whole width of the mail
 * client, and `width` is only the size it is drawn at on the canvas; with
 * "fixed" it is also the widest the message gets, centred in the client.
 * `minHeight` is the canvas the author draws on, not a limit on the message.
 *
 * `version` is the shape of this object, not the template's version number.
 * Version 1 was one level, sections holding blocks; version 2 is a tree, and
 * `normaliseLayout` in services/mail-layout.ts reads a version 1 layout into
 * one, each section becoming a `section` container holding its blocks.
 */
export interface MailLayout {
	version: 2;
	width: number;
	widthMode: "fill" | "fixed";
	minHeight: number;
	fill: MailFill | null;
	/** The typefaces the message links. Every text block can name one of these. */
	fonts: MailFont[];
	customCss: string | null;
	/** The frame's children, top to bottom. Any node may sit at the top level. */
	children: MailNode[];
	/** Narrower widths the message changes at. The default is not in the list. */
	breakpoints: MailBreakpoint[];
}

/* ---------------------------------------------------------------- documents */

export interface DocumentRecord extends Standard {
	/** Null for a document kept under a project of the owner's own, or under nothing. */
	clientId: string | null;
	clientName: string | null;
	projectId: string | null;
	projectName: string | null;
	templateId: string | null;
	templateVersion: number | null;
	title: string;
	statusId: string | null;
	/** The rendered body, frozen at generation. Never re-rendered. */
	bodyHtml: string;
	issuedOn: IsoDate | null;
	pdfPath: string | null;
	/** Generated from a template that had not been reviewed. */
	isSpecimen: boolean;
	/**
	 * `imported` is a PDF that already existed and was brought in. It has no body
	 * to render and no template behind it, so anything that re-renders or
	 * re-generates has to check this before it tries.
	 */
	sourceKind: DocumentSourceKind;
	/** How many files this document has been. Always at least one once it has a PDF. */
	versionCount: number;
	/** The newest version, which is the one `pdfPath` points at. Null before the first file. */
	latestVersion: DocumentLatestVersion | null;
}

/** What a list needs to know about a document's newest file: its kind decides the tile, the preview and Sign. */
export interface DocumentLatestVersion {
	id: string;
	kind: DocumentVersionKind;
	fileDate: Iso;
	fileName: string | null;
	/** `application/pdf` for every version kept before any file could be a document. */
	mediaType: string;
	byteSize: number | null;
}

export type DocumentSourceKind = "generated" | "imported" | "page";

export interface ImportDocumentInput {
	/** An absolute path to a file that exists. Copied in, never referenced. Any type. */
	sourcePath: string;
	clientId?: string | null;
	title?: string;
	projectId?: string | null;
	issuedOn?: IsoDate;
}

/**
 * What a version is. Where it came from is `DocumentVersionSource`.
 * `edited` was saved in another app from a working copy (decision 75);
 * `converted` is a PDF Juno or Word made from the version before it (decision 77).
 */
export type DocumentVersionKind = "generated" | "imported" | "stamped" | "signed" | "edited" | "converted";
export type DocumentVersionSource =
	| "generate"
	| "picker"
	| "drop"
	| "mail"
	| "sign"
	| "agent"
	| "external"
	| "convert"
	| "duplicate";

/** One file a document has been. Newest first wherever a list of them is returned. */
export interface DocumentVersion extends Standard {
	documentId: string;
	kind: DocumentVersionKind;
	source: DocumentVersionSource;
	fileName: string | null;
	/** What kind of file it is. `application/pdf` for every version kept before any file could be a document. */
	mediaType: string;
	/** In bytes. Null for a version kept before sizes were recorded. */
	byteSize: number | null;
	/** Orders the versions: the file's own date for an import, the moment it was made otherwise. */
	fileDate: Iso;
	fileHash: string | null;
	signatureId: string | null;
	mailAttachmentId: string | null;
	/** 1 is the oldest. Counted, not stored, so a file slotted in between renumbers the rest. */
	number: number;
	isLatest: boolean;
	/** Filled for a stamped or signed version. */
	signerName: string | null;
	digital: DigitalSignatureInfo | null;
	/** A stamped or signed version has its signing details as a `.cert.pdf` of their own. */
	hasCertificate: boolean;
}

export type DocumentTimelineKind =
	| "created"
	| "generated"
	| "imported"
	| "stamped"
	| "signed"
	| "edited"
	| "converted"
	| "emailed";

/** One thing that happened to a document, newest first wherever a list of them is returned. */
export interface DocumentTimelineEntry {
	id: string;
	kind: DocumentTimelineKind;
	at: Iso;
	title: string;
	detail: string | null;
	/** The version this entry made, so the viewer can jump to it. Null for an email. */
	versionId: string | null;
	/** The conversation an email is in, once Juno has it, so the entry can open it. Null for everything else. */
	threadId: string | null;
}

/** What the confirmation asks about, so the wording can say what will really happen. */
export type VersionUse = "download" | "email" | "sign";

/**
 * A file the window hands over: bytes it read from a drop or a picker, or a
 * mail attachment named by id. Never a path. Any type (decision 75). See
 * .claude/rules/security.md section 2.
 */
export type ImportSource =
	| {
			kind: "bytes";
			/** Only ever a title. It never becomes a path. */
			fileName: string;
			data: Uint8Array;
			/** The file's own last-modified time, UTC ISO-8601. Orders the version. */
			fileDate?: Iso;
			/** A drop or a picker. Defaults to a drop. */
			via?: "drop" | "picker";
	  }
	| { kind: "attachment"; attachmentId: string };

/** A run of words two files share, or that the second adds or leaves out. */
export interface TextDiffPart {
	kind: "same" | "added" | "removed";
	/** The words, one space between each. */
	text: string;
	words: number;
}

/** A file being compared: one Juno keeps, or one coming in. */
export type CompareSource = ImportSource | { kind: "version"; versionId: string };

export interface CompareTextInput {
	/** The file Juno keeps: removed words are in it and not in `after`. */
	before: { kind: "version"; versionId: string };
	/** The file coming in, or another version: added words are in it and not in `before`. */
	after: CompareSource;
}

/**
 * What two files say differently, word by word. `unreadable` when one of them
 * has no words Juno can read (a picture, a scan), naming which.
 */
export type TextComparison =
	| { status: "compared"; parts: TextDiffPart[]; added: number; removed: number; same: number; truncated: boolean }
	| { status: "unreadable"; side: "before" | "after" | "both" };

/** A file read by the main process's picker, ready to be imported. */
export interface PickedPdf {
	fileName: string;
	data: Uint8Array;
	fileDate: Iso;
}

/** Any file read by the main process's picker, ready to be added as a document. */
export interface PickedFile extends PickedPdf {
	mediaType: string;
}

/** What Ctrl C or Ctrl X on documents did. `toSystem` is false when only Juno can paste them. */
export interface ClipboardCopyResult {
	count: number;
	mode: "copy" | "cut";
	toSystem: boolean;
}

/**
 * What Ctrl V found (decision 82): documents copied in Juno, already pasted;
 * files copied in Explorer, a picture or text, handed back as files for the
 * window to add the way Add files does; or nothing.
 */
export type PasteResult =
	| { kind: "documents"; mode: "copy" | "cut"; documents: DocumentRecord[] }
	| { kind: "files"; source: "files" | "image" | "text"; files: PickedFile[] }
	| { kind: "empty" };

/** A file an agent has the contents of, kept as a document. Text or base64 bytes, not both. */
/** A version from contents rather than from a file: give `text` or `dataBase64`, not both. */
export interface AddContentVersionInput {
	documentId: string;
	/** The name with its extension, which says what kind of file the version is. */
	fileName: string;
	text?: string;
	dataBase64?: string;
}

/** The `{{name}}` places of a document's newest Word file. */
export interface DocumentPlaceholders {
	documentId: string;
	versionId: string;
	placeholders: string[];
}

export interface FillDocumentResult {
	document: DocumentRecord;
	/** The new version the filled file was kept as. */
	version: DocumentVersion;
	filled: string[];
	/** Places the file has that no value was given for. They stay as they were. */
	unfilled: string[];
}

export interface SignatureSuggestionInput {
	documentId: string;
	note?: string;
	/** A hint for the owner, who places the stamp. */
	page?: number;
	position?: string;
}

export interface SignatureSuggestionResult {
	id: string;
	title: string;
	signed: false;
	message: string;
}

export interface CreateFileInput {
	fileName: string;
	text?: string;
	dataBase64?: string;
	clientId?: string | null;
	projectId?: string | null;
}

/**
 * Why an existing document is offered for an incoming file: the very same
 * bytes, the same words (a signed or re-saved copy, decision 39), or only the
 * same name in the place it is going to.
 */
export type ImportMatchReason = "bytes" | "text" | "name";

/** A document the incoming file looks like. */
export interface ImportMatch {
	documentId: string;
	title: string;
	clientId: string | null;
	clientName: string | null;
	projectId: string | null;
	/** 0 to 1, how much of the text is the same. 1 for the same bytes, 0 for a name only. */
	score: number;
	/** The same bytes are already one of this document's versions. */
	identical: boolean;
	reason: ImportMatchReason;
	/** The document's newest file, for showing beside the incoming one. Null for a document with no file yet. */
	latestVersion: DocumentLatestVersion | null;
}

export interface ImportAnalysis {
	fileName: string;
	/** What the title would be as a document of its own. */
	defaultTitle: string;
	/** `defaultTitle`, or the first free variation of it in the place it is going to. */
	availableTitle: string;
	/** The client the file probably belongs to: the one asked for, the mail's, or the best match's. */
	suggestedClientId: string | null;
	/** Best first. Empty when nothing looks like it. */
	matches: ImportMatch[];
	/** The file's date, which decides where it would sit among the versions. */
	fileDate: Iso;
	mediaType: string;
	byteSize: number;
}

/** Where a document is kept: a client, a project, both, or (for what older installs hold) neither (decisions 48 and 81). */
export interface DocumentPlace {
	clientId: string | null;
	projectId: string | null;
}

export interface AnalyseImportInput {
	source: ImportSource;
	clientId?: string | null;
	projectId?: string | null;
}

export interface ImportFileInput {
	source: ImportSource;
	clientId?: string | null;
	title?: string;
	projectId?: string | null;
	issuedOn?: IsoDate;
}

/**
 * A mail attachment kept as a document (decision 75). With `versionOf` it
 * becomes the next version of that document instead, which is the answer to
 * "new version or new document" after `documents.analyseImport`.
 */
export interface ImportFromMailInput {
	attachmentId: string;
	versionOf?: string | null;
	clientId?: string | null;
	projectId?: string | null;
	title?: string;
}

export interface ImportFromMailResult {
	document: DocumentRecord;
	version: DocumentVersion;
	/** True when it was added to an existing document rather than made into one. */
	addedAsVersion: boolean;
}

/** The document a mail attachment already is, by its bytes. */
export interface AttachmentDocument {
	documentId: string;
	title: string;
	clientId: string | null;
	projectId: string | null;
}

/**
 * Where a conversation's attachments go in one step: the project it is filed
 * under (which brings its client), or else its client. `linked` is false when
 * the conversation is filed under neither and this is only a suggestion, from
 * a project its words or its client point at.
 */
export interface ThreadDocumentPlace {
	clientId: string | null;
	clientName: string | null;
	projectId: string | null;
	projectName: string | null;
	/** The name the one-step save is labelled with: the project's, or the client's. */
	name: string;
	linked: boolean;
}

/** One attachment of a conversation, and the document it already is, if any. */
export interface ThreadAttachment {
	attachmentId: string;
	messageId: string;
	fileName: string;
	document: AttachmentDocument | null;
}

export interface ThreadAttachments {
	threadId: string;
	/** Null when the conversation is filed under nothing and nothing suggests a place. */
	place: ThreadDocumentPlace | null;
	attachments: ThreadAttachment[];
}

export interface SaveThreadAttachmentsInput {
	threadId: string;
	/** Some of the conversation's attachments. Left out, every one that is not already a document. */
	attachmentIds?: string[];
	/** Where they go. Both left out, the conversation's own project or client. */
	clientId?: string | null;
	projectId?: string | null;
	/** Also file the conversation under the project (or link it to the client) the files are saved to. */
	linkThread?: boolean;
}

/**
 * What became of one attachment. `saved` went straight in; `skipped` is the
 * same bytes as a version already kept, so nothing changed; `review` looks
 * like a document already kept (by its words or its name) and waits for the
 * person to compare the two, because nothing is filed as a version on a
 * guess (decision 39).
 */
export type SavedAttachment =
	| { attachmentId: string; fileName: string; status: "saved"; document: DocumentRecord }
	| { attachmentId: string; fileName: string; status: "skipped"; document: AttachmentDocument }
	| { attachmentId: string; fileName: string; status: "review"; match: ImportMatch }
	| { attachmentId: string; fileName: string; status: "failed"; message: string };

export interface SaveThreadAttachmentsResult {
	thread: MailThreadSummary;
	/** Where the files were saved. */
	place: DocumentPlace;
	outcomes: SavedAttachment[];
}

/** One received message to keep as a PDF document. */
export interface KeepMessageInput {
	messageId: string;
	/** Left out with projectId, it goes where the conversation is filed. Null for both is Files. */
	clientId?: string | null;
	projectId?: string | null;
	/** Defaults to the subject and the day it was sent. */
	title?: string;
	/** Also keep the message's attachments as documents of their own, in the same place. */
	includeAttachments?: boolean;
	/** Also file the conversation under the project (or link it to the client) the mail is kept under. */
	linkThread?: boolean;
}

export interface KeepMessageResult {
	/** The document the mail became, without its body. */
	document: Omit<DocumentRecord, "bodyHtml">;
	/** The conversation it came from, as it is filed now. */
	thread: MailThreadSummary;
	/** What became of each attachment, when they were asked for and the message has any. */
	attachments: SaveThreadAttachmentsResult | null;
	/** How many attachments the message has that were not asked for. They are not in the PDF. */
	attachmentsLeftOut: number;
	/** Pictures the message only pointed at, which are not in the PDF. */
	remoteImagesLeftOut: number;
}

export interface DocumentMoveInput {
	/** The place to keep it, by the owner rule (decision 48). A project with a client brings its client. */
	clientId?: string | null;
	projectId?: string | null;
}

/** How a PDF was made from a file (decision 77). `juno` means the layout may differ from the original. */
export type ConversionRoute = "word" | "powerpoint" | "juno";

export interface ConvertPdfResult {
	document: DocumentRecord;
	version: DocumentVersion;
	via: ConversionRoute;
}

/** Pushed to every window whenever documents changed outside the window's own call. */
export interface DocumentsChanged {
	documentIds: string[];
	/** Why, so a window can say it: an edit saved in another app, or anything else. */
	reason: "edited-outside" | "changed";
}

/* ------------------------------------------------------------- previews */

/**
 * What a preview is asked for: a document's newest file, one version, a mail
 * attachment or a project file, each by id, or bytes the window is about to
 * add. Never a path (decision 76).
 */
export type FilePreviewSource =
	| { kind: "document"; documentId: string }
	| { kind: "version"; versionId: string }
	| { kind: "attachment"; attachmentId: string }
	| { kind: "asset"; assetId: string }
	| { kind: "bytes"; fileName: string; data: Uint8Array; fileDate?: Iso };

/** How a preview is made. */
export interface FilePreviewOptions {
	/**
	 * False for a tile's picture: Word or PowerPoint is never started for one,
	 * and their PDF is used only when a preview already made it (decision 83).
	 */
	convert?: boolean;
	/**
	 * True for a preview's first question (decision 108): Word or PowerPoint is
	 * not started, and a file either can still lay out is marked `later`, so
	 * the window shows what there is and asks again. Everything else is drawn
	 * in full, which `convert: false` does not do.
	 */
	quick?: boolean;
}

/** What every preview says about the file, whatever it can show of it. */
export interface FilePreviewMeta {
	name: string;
	/** In bytes. */
	size: number;
	mediaType: string;
	/** Lower case, no dot. Empty when the name has none. */
	extension: string;
	/** The file's last change, UTC ISO-8601, when it is known. */
	modified: Iso | null;
}

export interface PreviewSheet {
	name: string;
	/** Every cell as the text it shows. Rows can be shorter than the widest one. */
	rows: string[][];
	/** True when rows past the limit were left out. */
	truncatedRows: boolean;
	/** True when columns past the limit were left out. */
	truncatedColumns: boolean;
	/** How many rows the sheet has in all, when known. */
	totalRows: number;
}

/** Which Apple app made an iWork file, by its extension. */
export type IworkApp = "pages" | "numbers" | "keynote";

/**
 * A part of what an iWork file says (decision 83), for the preview to draw in
 * order.
 * - `body`: a document's running text.
 * - `slides`: the words on a deck's slides.
 * - `notes`: a deck's presenter's notes.
 * - `tables`: the words in tables.
 * - `boxes`: text boxes, footnotes and anything else outside the running text.
 */
export interface IworkSection {
	role: "body" | "slides" | "notes" | "tables" | "boxes";
	text: string;
}

/**
 * What the window draws for a file (decision 76). Decided in the main process
 * from the file's type; the window never gets a path.
 *
 * - `pdf`: the bytes, for the PDF viewer. A Word file or a deck comes this
 *   way too when Word or PowerPoint made a PDF of it (decision 83), and `via`
 *   names which.
 * - `image`: a picture at an `app://preview/` address, for an `<img>` only.
 *   An SVG comes this way too, and `<img>` runs no script in it.
 * - `html`: a Word file made into sanitised HTML at an `app://preview/`
 *   address, for a frame with an empty `sandbox`.
 * - `text`: the text, cut at a limit.
 * - `table`: each sheet's cells as text, cut at limits.
 * - `thumbnail`: a picture of the file at an `app://preview/` address: the
 *   one an iWork file carries, or the one Windows makes.
 * - `none`: nothing to show beyond `meta`; `reason` says why in a sentence.
 * - `iwork`: a Pages, Numbers or Keynote file as the picture it carries of
 *   itself (`cover`, an `app://preview/` address, null when it has none)
 *   followed by its words, read from the file (decision 83).
 *
 * `later` is set on what a Word file or a deck shows when it was asked for
 * without starting its program and that program can still make its pages:
 * the window shows this at once and asks again for the PDF.
 */
export type FilePreview =
	| { kind: "pdf"; meta: FilePreviewMeta; data: Uint8Array; via?: "word" | "powerpoint" }
	| { kind: "image"; meta: FilePreviewMeta; url: string }
	| { kind: "html"; meta: FilePreviewMeta; url: string; later?: "word" | "powerpoint" }
	| { kind: "text"; meta: FilePreviewMeta; text: string; truncated: boolean }
	/** Markdown, drawn by the window with no raw HTML, no link to follow and no picture to fetch. */
	| { kind: "markdown"; meta: FilePreviewMeta; text: string; truncated: boolean }
	/** Audio or video on an `app://preview/` address, for the player Chromium has. */
	| { kind: "media"; meta: FilePreviewMeta; url: string; media: "audio" | "video" }
	| { kind: "table"; meta: FilePreviewMeta; sheets: PreviewSheet[]; truncatedSheets: boolean }
	/** The whole text of a JSON or XML file, which the window lays out as lines that fold, or shows as it is when it is not valid. */
	| { kind: "data"; meta: FilePreviewMeta; format: DataTree["format"]; text: string }
	/** A 3D model as triangles, for the window to draw and turn. */
	| { kind: "model"; meta: FilePreviewMeta; model: ModelPreview }
	/** A DXF drawing as lines and words by layer. */
	| { kind: "drawing"; meta: FilePreviewMeta; drawing: DrawingPreview }
	| { kind: "thumbnail"; meta: FilePreviewMeta; url: string; from: "iwork" | "system"; later?: "word" | "powerpoint" }
	| { kind: "none"; meta: FilePreviewMeta; reason: string; later?: "word" | "powerpoint" }
	| {
			kind: "iwork";
			meta: FilePreviewMeta;
			app: IworkApp;
			cover: string | null;
			sections: IworkSection[];
			truncated: boolean;
	  };

/** What an agent is given for a file: the same decision, with words and cells instead of addresses. */
export interface FilePreviewForAgent {
	meta: FilePreviewMeta;
	kind: FilePreview["kind"];
	/** The words in the file, cut at a limit. Null when it has none Juno can read. */
	text: string | null;
	truncated: boolean;
	sheets: PreviewSheet[] | null;
}

/** One file for its preview alone, or several for a shorter preview of each. */
export interface FilePreviewRequest {
	source?: FilePreviewSource | null;
	sources?: FilePreviewSource[];
}

/** A file to look at: one, with a page range for a PDF, or up to three with one picture each. */
export interface PictureRequest extends FilePreviewRequest {
	/** The first page of a PDF to draw, from 1. Default 1. */
	page?: number;
	/** How many pages of one PDF, at most three. Default 1. */
	pages?: number;
}

/** What the words of a picture answer say about one file. Its pictures follow, in `shown` order. */
export interface PictureViewFile {
	name: string | null;
	mediaType: string | null;
	size: number | null;
	kind: "image" | "pdf" | "page" | null;
	/** Pages in the PDF. Null for a picture. */
	totalPages: number | null;
	shown: { page: number | null; width: number; height: number; mimeType: string; bytes: number }[];
	/** Why this file has no picture, when it has none. */
	error?: string;
}

export interface PictureView {
	files: PictureViewFile[];
}

/** A file in a batch that could not be read, with the reason, so the others still come back. */
export interface FilePreviewFailure {
	source: FilePreviewSource;
	error: string;
}

export interface FilePreviewBatch {
	items: (FilePreviewForAgent | FilePreviewFailure)[];
}

export interface AddVersionInput {
	documentId: string;
	source: ImportSource;
}

/**
 * Where the stamp goes on the PDF. Fractions of the page, measured from the top
 * left, so the window and the file agree whatever size the page is drawn at.
 * The height is not stored: it follows from the width and the signature image.
 */
export interface StampPlacement {
	/** 1-based. */
	page: number;
	x: number;
	y: number;
	width: number;
}

/** What is known about the certificate, and nothing that could sign with it. */
export interface SigningCertificateInfo {
	subject: string;
	issuer: string;
	serialNumber: string;
	/** SHA-256 of the certificate, hex. */
	fingerprint: string;
	validFrom: Iso;
	validTo: Iso;
	importedAt: Iso;
}

/** The certificate a digital signature was made with, as recorded on the signature. */
export interface DigitalSignatureInfo {
	subject: string;
	issuer: string;
	fingerprint: string;
	validTo: Iso;
}

export interface DocumentSignature extends Standard {
	documentId: string;
	signerName: string;
	signerRole: string | null;
	signedAt: Iso;
	signatureImagePath: string | null;
	/** SHA-256 of the unsigned PDF, so later tampering is detectable. */
	documentHash: string;
	signedPdfPath: string | null;
	/** The signing details as their own PDF. Null for a signature that predates it. */
	certificatePdfPath: string | null;
	/** Null when the document was stamped only. */
	digital: DigitalSignatureInfo | null;
}

export interface SignDocumentInput {
	documentId: string;
	signerName: string;
	signerRole?: string | null;
	/** Leave out to sign without an image, which is still timestamped and hashed. */
	useSignatureImage?: boolean;
	/** False leaves the name and the date off the stamp. Needs the image. Defaults to true. */
	showDetails?: boolean;
	/** Left out, the stamp goes bottom left on the last page. */
	placement?: StampPlacement;
	/**
	 * Adds a cryptographic signature made with the imported certificate. The
	 * passphrase is used once and never stored, so a signature is always an act
	 * by whoever is at the keyboard. Empty for a certificate that has none.
	 */
	digital?: { passphrase: string } | null;
}

/* ---------------------------------------------------------------- reminders */

export type RecurrencePattern = "once" | "days" | "weeks" | "months" | "years" | "quarter_end";

export type ReminderCategory = "paperwork" | "invoice" | "payment" | "renewal" | "other";

/** Which pile a reminder is in today. Computed, never stored. */
export type ReminderBucket = "overdue" | "today" | "soon" | "later" | "snoozed" | "done";

export interface Reminder extends Standard {
	title: string;
	notes: string | null;
	dueOn: IsoDate;
	/** `HH:MM` on the machine's clock, or null when it is due on the day rather than at an hour. */
	dueTime: string | null;
	pattern: RecurrencePattern;
	interval: number;
	anchorDay: number | null;
	/** How many days before the due date it starts asking. */
	leadDays: number;
	category: ReminderCategory;
	clientId: string | null;
	clientName: string | null;
	projectId: string | null;
	projectName: string | null;
	documentId: string | null;
	snoozedUntil: IsoDate | null;
	completedAt: Iso | null;
	lastCompletedOn: IsoDate | null;
	/** Where to go to actually do it. Juno never does it. See decision 9. */
	actionUrl: string | null;
	actionLabel: string | null;
	isSystem: boolean;
	bucket: ReminderBucket;
	recurrenceLabel: string;
}

export interface ReminderInput {
	title: string;
	dueOn: IsoDate;
	/** `HH:MM`, or null for a reminder due on the day rather than at an hour. */
	dueTime?: string | null;
	notes?: string | null;
	pattern?: RecurrencePattern;
	interval?: number;
	anchorDay?: number | null;
	leadDays?: number;
	category?: ReminderCategory;
	clientId?: string | null;
	projectId?: string | null;
	documentId?: string | null;
	actionUrl?: string | null;
	actionLabel?: string | null;
}

export type ReminderPatch = Partial<ReminderInput>;

export interface ReminderListQuery {
	actionableOnly?: boolean;
	includeDone?: boolean;
	clientId?: string;
	category?: ReminderCategory;
}

/**
 * Worked out from the records rather than stored, so it disappears when the
 * situation that produced it changes. Accepting one writes a real reminder.
 */
export interface ReminderSuggestion {
	key: string;
	title: string;
	notes: string;
	category: ReminderCategory;
	dueOn: IsoDate;
	clientId: string | null;
	projectId: string | null;
	actionUrl: string | null;
	actionLabel: string | null;
}

export interface ReminderCompletion {
	id: string;
	reminderId: string;
	/** The date the occurrence was due, not the date it was ticked. */
	dueOn: IsoDate;
	completedAt: Iso;
	note: string | null;
}

/* --------------------------------------------------------------------- mail */

export type MailSecurity = "tls" | "starttls";

/**
 * How an account signs in. "password" covers app passwords too: the secret is
 * typed once and kept by the operating system. "microsoft" signs in through
 * Microsoft in the browser and keeps a refresh token instead.
 */
export type MailAuthKind = "password" | "microsoft";

/** The providers the Add account screen offers as tiles. `shared/mail-providers.ts` holds them. */
export type MailProviderId =
	| "gmail"
	| "outlook"
	| "m365"
	| "icloud"
	| "ovh"
	| "proximus"
	| "telenet"
	| "yahoo"
	| "combell";

/**
 * What the sign-in step asks for. "app-password" is a password the provider
 * makes for one application, with a guide to making it.
 */
export type MailSignIn = "password" | "app-password" | "microsoft";

/**
 * An account as the renderer sees it. There is no password field, and there
 * never will be: `hasCredential` is the whole of what the interface learns.
 */
export interface MailAccount extends Standard {
	label: string;
	email: string;
	imapHost: string;
	imapPort: number;
	imapSecurity: MailSecurity;
	username: string;
	horizonDays: number;
	syncIntervalMinutes: number;
	syncEnabled: boolean;
	lastSyncAt: Iso | null;
	lastSyncError: string | null;
	hasCredential: boolean;
	/** Null means the account cannot send. */
	smtpHost: string | null;
	smtpPort: number;
	smtpSecurity: MailSecurity;
	/** Overrides the login name for SMTP only. Null means the IMAP username. */
	smtpUsername: string | null;
	/** The display name on outgoing mail. Null means the owner's name. */
	fromName: string | null;
	/** Plain text added under a new message from this account. Null for none. */
	signature: string | null;
	/** An app:// address for the account's picture, shown in Juno only. Null for none. */
	pictureUrl: string | null;
	authKind: MailAuthKind;
	/** Microsoft refused to renew the sign-in, so the person has to sign in again. */
	needsSignIn: boolean;
}

/**
 * A removed account that still has mail stored here, and how much. Counts
 * cover every row Juno holds for the account, including messages the server
 * has since deleted, because a purge removes those too.
 */
export interface RemovedMailAccount {
	id: string;
	label: string;
	email: string;
	/** When the account was removed. */
	removedAt: Iso;
	messages: number;
	attachments: number;
	/** Messages composed here for this account: drafts, queued and sent. */
	outboxMessages: number;
	/** The sizes recorded for the attachments. Bodies live in the database, not on disk. */
	attachmentBytes: number;
}

/** What a purge removed. `leftOnDisk` counts files or folders that could not be deleted. */
export interface MailPurgeResult {
	messages: number;
	attachments: number;
	outboxMessages: number;
	leftOnDisk: number;
}

/**
 * Server settings guessed from an address. Filled into the form for a person to
 * look at, never saved on its own: `source` says how much to trust it, and the
 * connection test is what settles it.
 */
export interface MailAutoconfig {
	/**
	 * "known" came from the provider table, "mx" from the domain's mail host,
	 * "convention" is the imap./smtp. fallback and is the one worth checking.
	 */
	source: "known" | "mx" | "convention";
	domain: string;
	imapHost: string;
	imapPort: number;
	imapSecurity: MailSecurity;
	smtpHost: string;
	smtpPort: number;
	smtpSecurity: MailSecurity;
	username: string;
	/**
	 * The login for sending when it is not `username`, as with iCloud, which
	 * wants the name alone for IMAP and the whole address for SMTP.
	 */
	smtpUsername: string | null;
	/** What this provider needs that a password alone does not cover. */
	note: string | null;
	/** The provider in the catalogue, when the settings came from one. */
	provider: MailProviderId | null;
	/** What to call the provider, also for a host Juno knows without a tile. Null when unknown. */
	providerName: string | null;
	/** What the sign-in step asks for. */
	signIn: MailSignIn;
}

export interface MailAccountInput {
	label?: string;
	email: string;
	imapHost: string;
	imapPort?: number;
	imapSecurity?: MailSecurity;
	username?: string;
	/**
	 * Stored in the credential store on the way in. Never read back. Needed
	 * unless `signInId` is given.
	 */
	password?: string;
	/**
	 * A Microsoft sign-in that finished in the browser. The account keeps that
	 * sign-in instead of a password. Only the settings window can start one: no
	 * agent tool signs in or passes this.
	 */
	signInId?: string;
	horizonDays?: number;
	syncIntervalMinutes?: number;
	syncEnabled?: boolean;
	smtpHost?: string | null;
	smtpPort?: number;
	smtpSecurity?: MailSecurity;
	smtpUsername?: string | null;
	fromName?: string | null;
	/** Plain text, at most 2,000 characters. Null or empty removes it. */
	signature?: string | null;
}

export type MailAccountPatch = Partial<Omit<MailAccountInput, "signInId">>;

/** A new password, saved only when both directions accept it. */
export interface MailPasswordChange {
	ok: boolean;
	/** What went wrong and what to do about it, when ok is false. */
	message: string | null;
	account: MailAccount | null;
}

/** One direction of a connection test, as the Ready step shows it. */
export interface MailDirectionCheck {
	ok: boolean;
	/** The host that was asked. */
	host: string;
	/** What went wrong and what to do about it, when ok is false. */
	message: string | null;
}

/**
 * Both directions tried, and the account, which exists only when both
 * passed. A failed check saves nothing.
 */
export interface MailConnectResult {
	receiving: MailDirectionCheck;
	sending: MailDirectionCheck;
	account: MailAccount | null;
}

/** A Microsoft sign-in that finished in the browser and waits to become an account. */
export interface MailSignInResult {
	/** Refers to the sign-in kept in the main process. It is not a token. */
	signInId: string;
	/** The address Microsoft says was signed in to. */
	email: string;
}

export interface MailConnectionTest {
	ok: boolean;
	/** What went wrong, for a person, when ok is false. */
	message: string | null;
	folderCount: number;
}

export type MailSpecialUse = "inbox" | "sent" | "drafts" | "trash" | "junk" | "archive";

export interface MailFolder extends Standard {
	accountId: string;
	path: string;
	name: string;
	delimiter: string | null;
	specialUse: MailSpecialUse | null;
	syncEnabled: boolean;
	messageCount: number;
	unreadCount: number;
	lastSyncAt: Iso | null;
}

export interface MailAddress {
	name: string | null;
	address: string;
	clientName?: string;
}

/**
 * A recipient the composer can offer for what has been typed so far.
 *
 * `clients` is every client the address belongs to, not the best one: two
 * clients sharing a bookkeeper both concern a message to that address, and
 * choosing between them here would throw away something nobody can retype.
 */
export interface MailRecipientSuggestion {
	address: string;
	name: string | null;
	clients: { id: string; name: string }[];
	/** A client's own address, a contact's, or one that has written before. */
	source: "client" | "contact" | "message";
}

/** A client an outgoing message concerns, and the address that says so. */
export interface MailMessageClient {
	clientId: string;
	clientName: string;
	matchedAddress: string;
}

export interface MailThreadSummary {
	id: string;
	accountId: string;
	subject: string;
	clientId: string | null;
	clientName: string | null;
	linkSource: "auto" | "manual" | null;
	/** The job the conversation is filed under, set by a person or a reply from the project. */
	projectId: string | null;
	projectName: string | null;
	firstMessageAt: Iso;
	lastMessageAt: Iso;
	messageCount: number;
	unreadCount: number;
	hasAttachments: boolean;
	/** True when any message in the thread is flagged. */
	isFlagged: boolean;
	/** The people on the thread other than the account itself, deduplicated. */
	participants: MailAddress[];
	/** The newest message's first line, or a search snippet when searching. */
	snippet: string;
	/** The message this row stands for. Clicking the row opens exactly this one. */
	messageId: string;
	/** While it is snoozed, when it comes back. */
	snoozedUntil: Iso | null;
	/** When a snoozed conversation came back, until a newer message arrives. */
	returnedAt: Iso | null;
	/** True when it came back and has not been opened since. */
	returned: boolean;
}

/** A conversation that is put away until a time. */
export interface MailSnooze {
	id: string;
	threadId: string;
	snoozedUntil: Iso;
}

/** A sent message Juno is waiting on an answer to (decision 117). */
export interface MailWatch {
	id: string;
	accountId: string;
	threadId: string | null;
	recipient: string;
	subject: string;
	sentAt: Iso;
	deadline: Iso;
}

export interface MailAttachment {
	id: string;
	messageId: string;
	filename: string;
	mimeType: string;
	size: number;
	isInline: boolean;
}

/** A message in a thread. Headers always; the body only once fetched. */
export interface MailMessage {
	id: string;
	accountId: string;
	folderId: string;
	/** Where it lives. A conversation spans folders: Inbox for what came in, Sent for the answer, Trash for what was deleted. */
	folderName: string;
	folderUse: MailSpecialUse | null;
	threadId: string;
	uid: number;
	messageId: string | null;
	/** The Message-ID this one answers, which is what draws a conversation as branches. */
	inReplyTo: string | null;
	from: MailAddress | null;
	to: MailAddress[];
	cc: MailAddress[];
	replyTo: MailAddress[];
	subject: string;
	snippet: string;
	sentAt: Iso | null;
	internalDate: Iso;
	size: number | null;
	isSeen: boolean;
	isFlagged: boolean;
	isAnswered: boolean;
	hasAttachments: boolean;
	bodyFetched: boolean;
	bodyError: string | null;
	attachments: MailAttachment[];
}

/**
 * Where a message body is served from, as a document of its own with a CSP
 * that allows nothing but inline styles and data: images. The reader points a
 * fully sandboxed frame at `${MAIL_FRAME_ORIGIN}/message/<id>`, and adds
 * `?images=1` only when the person asked for the remote images of that one
 * message.
 */
export const MAIL_FRAME_ORIGIN = "app://mail";

/**
 * Where a project's images are served from, for thumbnails and previews.
 *
 * A third host on the same scheme, and therefore a third origin. The renderer's
 * policy allows it as an image source and as nothing else, so a file that turns
 * out not to be an image is a broken picture rather than a document with a
 * policy of its own. The handler resolves an asset id to a path itself: the
 * renderer never names a file, which is what keeps this from being the
 * arbitrary file reader that .claude/rules/security.md section 2 forbids.
 */
export const ASSET_ORIGIN = "app://asset";

/**
 * Where a file's preview is served from (decision 76): a Word file made into
 * sanitised HTML, a picture, an SVG, or the thumbnail a file carries. A fourth
 * host, so a fourth origin. Each address is `${PREVIEW_ORIGIN}/<token>`, an
 * opaque token the main process made for one preview, and each response
 * carries its own policy, so the window's is never stamped over it. HTML from
 * here is shown in a frame with an empty sandbox, and everything else by
 * `<img>` only.
 */
export const PREVIEW_ORIGIN = "app://preview";

/**
 * What the reader needs beside the frame: the plain text for a message with no
 * HTML, how many remote images were blocked so it can offer to load them, and
 * every link with its real target, since a click inside the frame goes nowhere.
 */
export interface MailMessageBody {
	messageId: string;
	text: string | null;
	/** The HTML body as the Markdown subset an agent can write back. Null when the message has no HTML body. */
	markdown: string | null;
	hasHtml: boolean;
	remoteImages: number;
	suspicious: boolean;
	links: { href: string; text: string }[];
}

/**
 * A body as an agent reads it in a batch: one text, cut at a limit, and said
 * to be cut when it is. `mail.messages.body` with one id gives all of it.
 */
export interface MailBodyBrief {
	messageId: string;
	/** The body as Markdown when the message has HTML, as its plain text otherwise. Null when it has not been fetched, or the message is gone. */
	body: string | null;
	format: "markdown" | "text";
	/** How long the whole body is, in characters. */
	length: number;
	/** True when `body` stops before the end. */
	truncated: boolean;
	remoteImages: number;
	suspicious: boolean;
	/** False for an id that names no message. */
	found: boolean;
}

export type MailMessageWithBody = MailMessage & { body: MailBodyBrief };

/** A conversation with its messages and their bodies, a page of it at a time. */
export interface MailThreadFull {
	summary: MailThreadSummary;
	/** In the order asked for: newest first unless `order` says oldest. */
	messages: MailMessageWithBody[];
	outgoing: MailThreadOutgoing[];
	/** How many messages the conversation has in all. */
	messageCount: number;
	order: "newest" | "oldest";
	/** The offset of the next page, or null when this was the last one. */
	nextOffset: number | null;
}

export interface MailThreadFullQuery {
	/** Messages in this page. Default 10, at most 25. */
	limit?: number;
	offset?: number;
	order?: "newest" | "oldest";
	/** Characters of each body. Default 8000, at most 40000. */
	maxBodyChars?: number;
}

/** One id for the whole body as the reader has it, or several for a brief of each. */
export interface MailBodiesRequest {
	id?: string;
	ids?: string[];
	maxChars?: number;
}

/**
 * A message Juno sent (or is sending) in this thread that has not come back
 * from the server's Sent folder yet. It is read from the outbox, and it drops
 * out of the thread the moment a synced message with the same Message-ID
 * exists, so no message is ever listed twice.
 */
export interface MailThreadOutgoing {
	/** The outbox row's id. Not a mail message id, so nothing else accepts it. */
	id: string;
	accountId: string;
	state: "draft" | "pending" | "queued" | "sending" | "sent" | "failed";
	from: MailAddress;
	to: MailAddress[];
	cc: MailAddress[];
	subject: string;
	bodyText: string;
	bodyHtml: string | null;
	messageId: string;
	inReplyTo: string | null;
	/** When it went out, or when it was queued while it has not gone yet. */
	date: Iso;
	attachments: MailOutboxAttachment[];
}

export interface MailThread {
	summary: MailThreadSummary;
	messages: MailMessage[];
	/**
	 * What was sent from Juno into this thread and is not among `messages` yet,
	 * oldest first. Empty once the Sent folder has been synced.
	 */
	outgoing: MailThreadOutgoing[];
	/** Waiting for an answer to something sent into it, or null. */
	watch: MailWatch | null;
}

export interface MailThreadListQuery {
	accountId?: string;
	folderId?: string;
	folderSpecialUse?: MailSpecialUse;
	clientId?: string;
	/** Only conversations filed under this project. */
	projectId?: string;
	/** Full-text over subject, body and sender. */
	search?: string;
	unreadOnly?: boolean;
	/** Only threads carrying a flagged message. */
	flaggedOnly?: boolean;
	/** Only threads carrying a real attachment. */
	withAttachments?: boolean;
	/** Only threads a given address took part in. Matched exactly, lowercased. */
	fromAddress?: string;
	/** Only threads whose last message is on or after this date, `YYYY-MM-DD`. */
	since?: string;
	/** Only threads whose last message is on or before this date, `YYYY-MM-DD`. */
	until?: string;
	limit?: number;
	/** The `lastMessageAt` of the last row seen, for the next page. */
	before?: Iso;
	/** Rows to skip, for the next page of a list without a search. A search is ranked, so it ignores this. */
	offset?: number;
	/** Only the conversations snoozed right now, the one coming back first at the top. */
	snoozed?: boolean;
}

/** A thread list's filters with no paging: select all names every match. */
export type MailThreadIdsQuery = Omit<MailThreadListQuery, "limit" | "offset" | "before">;

/**
 * What a move actually did.
 *
 * `remembered` is how many of them Juno can still point at. A server with
 * UIDPLUS says where each message landed, so the row follows it and shows up in
 * the destination immediately. A server without it says nothing, so the row is
 * forgotten and the message reappears when that folder is next synced. The
 * number is in the result rather than hidden, because it is the difference
 * between "it is in Archive" and "it is in Archive and Juno will see it again
 * after a sync", and the interface has to be able to say which happened.
 */
export interface MailFileResult {
	moved: number;
	/** The destination, by the name the folder list shows. */
	folderName: string;
	remembered: number;
	/**
	 * How to put it back: each folder the messages came from, with the ids they
	 * have now. Moving those ids to that folder is the undo. A message the
	 * server would not place, and the next sync has not found yet, is left out,
	 * because it has no row to move.
	 */
	undo: { folderId: string; messageIds: string[] }[];
}

export type MailSyncPhase = "idle" | "connecting" | "folders" | "headers" | "bodies" | "done" | "failed";

export interface MailSyncStatus {
	accountId: string;
	phase: MailSyncPhase;
	folderPath: string | null;
	/** Progress inside the current phase, when it is known. */
	done: number;
	total: number;
	startedAt: Iso | null;
	finishedAt: Iso | null;
	error: string | null;
	/** What the run produced so far. */
	newMessages: number;
	fetchedBodies: number;
	/**
	 * How much of the mailbox this run knows about and did not reach: headers
	 * inside the horizon it did not list, plus bodies not fetched yet. A run is
	 * bounded on purpose, so this is normal on a large mailbox rather than a
	 * failure, and it is what the next run picks up.
	 */
	pending: number;
}

/* ------------------------------------------------------------- mail: sending */

export type MailRegister = "u" | "je";

export interface MailTemplate extends Standard {
	key: string;
	name: string;
	description: string | null;
	language: string;
	register: MailRegister;
	subject: string;
	bodyHtml: string;
	isSystem: boolean;
	customisedAt: Iso | null;
	/**
	 * Set when a shipped template is removed. Hidden means it is not offered
	 * when composing, and still resolves on every draft that already points at
	 * it (.claude/rules/data.md section 9).
	 */
	hiddenAt: Iso | null;
	placeholders: string[];
	/** What the template asks for when it is used. Empty when it asks nothing. */
	inputs: TemplateInput[];
	/**
	 * The canvas the editor works on. Null means this template is HTML only,
	 * which is true of everything written before the canvas existed and stays
	 * true for a template somebody prefers to keep as HTML.
	 */
	layout: MailLayout | null;
}

export interface MailTemplateInput {
	name: string;
	subject: string;
	bodyHtml: string;
	key?: string;
	description?: string | null;
	register?: MailRegister;
	inputs?: TemplateInput[];
	/** Passing a layout compiles the body from it and ignores `bodyHtml`. */
	layout?: MailLayout | null;
}

/** A canvas in hand, to be shown the way it would be sent. Nothing is stored. */
export interface MailLayoutPreviewInput {
	layout: MailLayout;
}

/** A styled mail or a saved design as the message it is, for its card in the Start from list. */
export interface StyledSourcePreview {
	bodyHtml: string;
	bodyText: string;
}

/** The whole message a canvas compiles to, its text twin, and the compiled body alone, which the code view edits. */
export interface MailLayoutPreview {
	/** The body as laid out, without the document around it. */
	markup: string;
	bodyHtml: string;
	bodyText: string;
}

export type MailOutboxState = "draft" | "pending" | "queued" | "sending" | "sent" | "failed";

export interface MailOutboxAttachment {
	id: string;
	documentId: string;
	filename: string;
}

/**
 * A file attached from this machine or from a project's files, rather than
 * from Documents. Any kind. Sent and not kept, unless `keep` is set, and then
 * kept only once the message has gone, where `keepsAs` says.
 */
export interface MailOutboxFile {
	id: string;
	fileName: string;
	mimeType: string;
	byteSize: number;
	keep: boolean;
	/**
	 * Where a kept file goes: a PDF becomes a document, anything else a file of
	 * the message's project. Null when it cannot be kept: another kind on a
	 * message with no project, or a file that is a project file already.
	 */
	keepsAs: MailFileKeep | null;
	/** The project file it was attached from, when it did not come from this computer. */
	sourceAssetId: string | null;
	/** The document it became, once sent. */
	documentId: string | null;
	/** The project file it became, once sent. */
	keptAssetId: string | null;
	/** Why keeping it failed. The message went regardless. */
	keepError: string | null;
}

export type MailFileKeep = "document" | "project-file";

export interface MailOutboxMessage extends Standard {
	accountId: string;
	state: MailOutboxState;
	to: MailAddress[];
	cc: MailAddress[];
	bcc: MailAddress[];
	subject: string;
	bodyText: string;
	bodyHtml: string | null;
	/**
	 * The body in the Markdown subset. Set when one message is read with get(),
	 * not on the lists, and never for a styled mail, whose body is its layout.
	 */
	bodyMarkdown?: string;
	/** True for a styled mail: one laid out on the canvas, whose body is compiled from its layout. */
	styled: boolean;
	/** The canvas of a styled mail. Set when one message is read with get(), not on the lists. */
	layout?: MailLayout | null;
	messageId: string;
	inReplyTo: string | null;
	replyToMessageId: string | null;
	threadId: string | null;
	clientId: string | null;
	clientName: string | null;
	/**
	 * Every client the recipients belong to, worked out from the addresses. The
	 * message is filed under `clientId`; this is the rest of them, and a message
	 * to two clients carries both rather than silently one.
	 */
	clients: MailMessageClient[];
	projectId: string | null;
	requestedBy: "user" | "agent";
	approvedAt: Iso | null;
	queuedAt: Iso | null;
	/** A queued message with a time goes then and not before, while Juno is open. */
	sendAfter: Iso | null;
	/** "Remind me if no reply": days after it goes, or a chosen moment. */
	replyWatchDays: number | null;
	replyWatchUntil: Iso | null;
	attempts: number;
	lastError: string | null;
	sentAt: Iso | null;
	appendedToSentAt: Iso | null;
	appendError: string | null;
	attachments: MailOutboxAttachment[];
	/** Files attached from this machine. */
	files: MailOutboxFile[];
}

export interface MailDraftInput {
	accountId: string;
	to: MailAddress[];
	cc?: MailAddress[];
	bcc?: MailAddress[];
	subject: string;
	/** Plain text. The HTML version is made from it unless bodyHtml is given. Not together with bodyMarkdown. */
	bodyText?: string;
	/** The body in the Markdown subset of services/mail-markdown.ts, for bold, italic, underline, lists and links. Instead of bodyText. */
	bodyMarkdown?: string;
	/** HTML from the window's editor. Left out for a plain message. */
	bodyHtml?: string | null;
	/**
	 * The canvas of a styled mail, instead of any body: the HTML is compiled
	 * from it and the text derived from that. Never together with a body, and
	 * never on a reply. Null is the same as leaving it out.
	 */
	layout?: MailLayout | null;
	/** The local message this answers. Sets the threading headers. */
	replyToMessageId?: string | null;
	clientId?: string | null;
	projectId?: string | null;
	/** Documents to attach. Each goes as its newest version, rendered at send time if it has none yet. */
	documentIds?: string[];
	/** Who wrote it. An agent's draft is opened in the editor for a person; it is never sent. */
	actor?: "user" | "agent";
	/** An agent's draft gets the account's signature unless this is false. The window signs its own. */
	signature?: boolean;
	/** Remind if nobody answers within this many days of sending. Null turns it off. */
	replyWatchDays?: number | null;
	/** Or by this moment. Not together with replyWatchDays. */
	replyWatchUntil?: Iso | null;
}

export type MailDraftPatch = Partial<MailDraftInput>;

/**
 * An answer written without choosing its addresses. The recipients, subject,
 * threading and quoted original come from the message being answered, the same
 * as pressing Reply in the window; only the new text is the caller's.
 */
export interface MailReplyInput {
	messageId: string;
	mode?: MailReplyMode;
	/** Plain text, the new part only. The quoted original is added under it. */
	bodyText?: string;
	/** The new part in the Markdown subset. Instead of bodyText. */
	bodyMarkdown?: string;
	/** Replaces the worked-out recipients. Required for a forward. */
	to?: MailAddress[];
	cc?: MailAddress[];
	bcc?: MailAddress[];
	/** Default true. False leaves the original out of the body. */
	includeQuote?: boolean;
	documentIds?: string[];
	actor?: "user" | "agent";
	/** As on a draft: false leaves the account's signature off an agent's answer. */
	signature?: boolean;
	replyWatchDays?: number | null;
}

/** A received message passed on to somebody else, with the files it came with. */
export interface MailForwardInput {
	messageId: string;
	/** Who it goes to. A forward has no worked-out recipient. */
	to: MailAddress[];
	cc?: MailAddress[];
	bcc?: MailAddress[];
	/** Plain text, the new part only. The original is quoted under it. */
	bodyText?: string;
	/** The new part in the Markdown subset. Instead of bodyText. */
	bodyMarkdown?: string;
	/** Default true: every attachment of the original that is not an inline picture. */
	includeAttachments?: boolean;
	/** Only these attachments of the original, inline ones included when named. */
	attachmentIds?: string[];
	actor?: "user" | "agent";
	/** As on a draft: false leaves the account's signature off an agent's forward. */
	signature?: boolean;
}

/** What a reply starts from: the addresses and subject, worked out from the original. */
/** Reply to the sender, reply to everyone, or forward it to somebody new. */
export type MailReplyMode = "reply" | "reply_all" | "forward";

export interface MailReplySeed {
	accountId: string;
	to: MailAddress[];
	cc: MailAddress[];
	subject: string;
	/** The original, quoted, for under the reply. */
	quotedText: string;
	/** The same quote as markup: a blockquote, which is what the editor shows instead of arrows. */
	quotedHtml: string;
	/** Null for a forward: it starts a conversation rather than continuing one. */
	replyToMessageId: string | null;
	clientId: string | null;
	/** The project the conversation is filed under, which the answer is filed under too. */
	projectId: string | null;
	/**
	 * The message the files below belong to, for the composer to hand to
	 * `mail.outbox.files.addOriginals`. Null when there is nothing to carry.
	 */
	originalId: string | null;
	/**
	 * What a forward can carry from the original: every attachment but its
	 * inline pictures. Empty for an answer, which carries no files.
	 */
	originalFiles: MailOriginalFile[];
	/**
	 * Documents that were attached to the original, for passing on something
	 * Juno sent that has not come back from the Sent folder. Empty otherwise.
	 */
	documentIds: string[];
}

/** One file of the message being forwarded, as the composer lists it before the draft has it. */
export interface MailOriginalFile {
	id: string;
	name: string;
	mimeType: string;
	/** Bytes. */
	size: number;
}

export interface MailOutboxListQuery {
	accountId?: string;
	states?: MailOutboxState[];
	/** Only the messages filed under this client, applied before the limit. */
	clientId?: string;
	limit?: number;
	/**
	 * False for rows without their bodies, each with a snippet of the text in
	 * their place. Each adapter says which it wants; left out, the bodies are there.
	 */
	withBody?: boolean;
}

/** A composed message as a list names it: everything but the body, and the start of its text. */
export type MailOutboxListRow = Omit<MailOutboxMessage, "bodyText" | "bodyHtml"> & {
	/** The first 200 characters of the plain text. */
	snippet: string;
};

export interface MailOutboxCounts {
	pending: number;
	queued: number;
	failed: number;
	drafts: number;
}

/** Where a styled mail starts from: a draft, one that was sent, or a saved design (an older mail template). */
export type StyledSourceKind = "draft" | "sent" | "design";

/** One entry of the Start from list. Small on purpose: the layout and the preview are read one at a time. */
export interface StyledSource {
	kind: StyledSourceKind;
	/** A mail_outbox id for a draft or a sent mail, a mail_templates id for a design. */
	id: string;
	/** The subject, or a design's name. */
	name: string;
	/** Who it went to or is addressed to. Null for a design, and for a draft with nobody in To yet. */
	firstRecipient: MailAddress | null;
	/** When it went out. Null unless it was sent. */
	sentAt: Iso | null;
	updatedAt: Iso;
}

export interface StyledSourceQuery {
	limit?: number;
	/** `nextCursor` of the page before. */
	cursor?: string | null;
}

export interface StyledSourcePage {
	items: StyledSource[];
	/** Null when this was the last page. */
	nextCursor: string | null;
}

/** One source read in full: what a copy of it starts with. */
export interface StyledSourceDetail {
	kind: StyledSourceKind;
	id: string;
	subject: string;
	/**
	 * The canvas a copy gets. For a design that declared inputs, each input is
	 * already written out as its starting value or its label.
	 */
	layout: MailLayout;
}

/** A new styled mail: a draft with a copy of a source's layout, or an empty canvas. */
export interface StyledDraftInput {
	accountId: string;
	/** What to copy. Null or left out starts from an empty canvas. */
	from?: { kind: StyledSourceKind; id: string } | null;
	to?: MailAddress[];
	cc?: MailAddress[];
	bcc?: MailAddress[];
	/** Replaces the subject the source had. */
	subject?: string;
	clientId?: string | null;
	projectId?: string | null;
	actor?: "user" | "agent";
}

/**
 * What a send or a delete of several messages did. Each is done or refused
 * on its own, so one draft with no recipient does not hold back the rest.
 */
export interface MailOutboxManyResult {
	done: MailOutboxMessage[];
	refused: { id: string; subject: string; reason: string }[];
}

/* ----------------------------------------------------------------- calendar */

/**
 * A wall-clock reading with no zone: `YYYY-MM-DDTHH:MM:SS` for a timed event,
 * `YYYY-MM-DD` for an all-day one. The zone is carried beside it.
 */
export type LocalDateTime = string;

/** Which occurrences an edit or a removal of a recurring event reaches. */
export type CalendarScope = "this" | "following" | "all";

export interface CalendarException {
	id: string;
	eventId: string;
	/** The start the rule produced, in the master's zone. RECURRENCE-ID in a file. */
	occurrenceStartLocal: LocalDateTime;
	cancelled: boolean;
	title: string | null;
	notes: string | null;
	location: string | null;
	startLocal: LocalDateTime | null;
	endLocal: LocalDateTime | null;
}

/** A single event, or the master of a series, with its exceptions. */
export interface CalendarEvent extends Standard {
	title: string;
	notes: string | null;
	location: string | null;
	/** The https link to the meeting. */
	meetingUrl: string | null;
	/** The iCalendar SEQUENCE: a guest invited at a lower one is behind. */
	sequence: number;
	allDay: boolean;
	startLocal: LocalDateTime;
	/** Exclusive. A one-day all-day event ends on the next date. */
	endLocal: LocalDateTime;
	/** IANA zone name. */
	timezone: string;
	/** RFC 5545 rule without the RRULE: prefix, null for a single event. */
	rrule: string | null;
	recurrenceLabel: string;
	startUtc: Iso;
	endUtc: Iso;
	/** When the last occurrence ends, or null for a series with no end. */
	seriesEndUtc: Iso | null;
	icalUid: string;
	clientId: string | null;
	clientName: string | null;
	projectId: string | null;
	projectName: string | null;
	exceptions: CalendarException[];
	/** The connected calendar it lives in, or null for one kept in Juno only. */
	remoteCalendarId: string | null;
	/** It came from a server holding something Juno cannot keep, so it cannot be changed here. */
	readOnly: boolean;
	/** What the last sync had to say about it, such as a change that was not kept. */
	remoteNotice: string | null;
}

export interface CalendarEventInput {
	title: string;
	startLocal: LocalDateTime;
	/** Left out: an hour after the start, or one day for an all-day event. */
	endLocal?: LocalDateTime;
	allDay?: boolean;
	/** Left out: the machine's zone. */
	timezone?: string;
	rrule?: string | null;
	notes?: string | null;
	location?: string | null;
	/** An https address. A bare domain is given https. */
	meetingUrl?: string | null;
	clientId?: string | null;
	projectId?: string | null;
	/** A connected calendar's id, or null to keep it in Juno only. */
	remoteCalendarId?: string | null;
}

export type CalendarEventPatch = Partial<CalendarEventInput>;

/** Where an edit or a removal of a recurring event applies. */
export interface CalendarEditTarget {
	scope: CalendarScope;
	/** Required for this and following: the occurrence the person is looking at. */
	occurrenceStartLocal?: LocalDateTime;
}

/** One occurrence of an event, as a range query returns it. */
export interface CalendarOccurrence {
	kind: "event";
	eventId: string;
	/** The key of this occurrence within its series. Equal to startLocal for a single event. */
	occurrenceStartLocal: LocalDateTime;
	title: string;
	notes: string | null;
	location: string | null;
	meetingUrl: string | null;
	allDay: boolean;
	timezone: string;
	startLocal: LocalDateTime;
	endLocal: LocalDateTime;
	startUtc: Iso;
	endUtc: Iso;
	isRecurring: boolean;
	/** True when this occurrence was moved or edited on its own. */
	isException: boolean;
	rrule: string | null;
	recurrenceLabel: string;
	clientId: string | null;
	clientName: string | null;
	projectId: string | null;
	projectName: string | null;
	/** The connected calendar it lives in, with its name and colour, or null. */
	remoteCalendarId: string | null;
	calendarName: string | null;
	calendarColour: CalendarColour | null;
	readOnly: boolean;
	remoteNotice: string | null;
}

/** A reminder shown on the grid. It can be completed, snoozed, edited and deleted from there. */
export interface CalendarReminderItem {
	kind: "reminder";
	reminderId: string;
	title: string;
	notes: string | null;
	dueOn: IsoDate;
	bucket: ReminderBucket;
	category: ReminderCategory;
	recurrenceLabel: string;
	clientId: string | null;
	clientName: string | null;
	projectId: string | null;
	projectName: string | null;
}

/** A project deadline shown on the grid. Its date is edited or cleared from there. */
export interface CalendarDeadlineItem {
	kind: "deadline";
	projectId: string;
	projectName: string;
	/** Null for a project that is not for a client. See ProjectSummary. */
	clientId: string | null;
	clientName: string | null;
	dueOn: IsoDate;
}

/**
 * One occurrence of an event from a calendar subscription. Read only: it
 * cannot be moved, resized, edited or deleted, because the calendar it comes
 * from is someone else's and the next fetch would put it back.
 */
export interface CalendarSubscriptionItem {
	kind: "subscription";
	subscriptionId: string;
	subscriptionName: string;
	colour: CalendarColour;
	/** The stored feed event, not a Juno event. calendar.get does not know it. */
	eventId: string;
	occurrenceStartLocal: LocalDateTime;
	title: string;
	notes: string | null;
	location: string | null;
	meetingUrl: string | null;
	allDay: boolean;
	timezone: string;
	startLocal: LocalDateTime;
	endLocal: LocalDateTime;
	startUtc: Iso;
	endUtc: Iso;
	isRecurring: boolean;
	recurrenceLabel: string;
}

/* -------------------------------------------- connected calendar accounts */

/** One calendar of a connected account. */
export interface CalendarRemoteCalendar {
	id: string;
	name: string;
	colour: CalendarColour;
	/** Whether Juno syncs it. */
	synced: boolean;
	/** The server does not let this login change it. */
	readOnly: boolean;
}

/** A CalDAV account (decision 118). The password is never part of it. */
export interface CalendarAccount extends Standard {
	host: string;
	username: string;
	lastSyncedAt: Iso | null;
	lastAttemptAt: Iso | null;
	/** Why the last sync failed, in plain words, or null. */
	lastError: string | null;
	calendars: CalendarRemoteCalendar[];
}

export interface CalendarAccountInput {
	/** An https address, such as https://caldav.icloud.com. */
	server: string;
	username: string;
	/** An app password. Travels one way. */
	password: string;
}

/** A calendar as discovery found it, before anything is saved. */
export interface CalendarDiscovered {
	href: string;
	name: string;
	readOnly: boolean;
}

export interface CalendarDiscovery {
	host: string;
	calendars: CalendarDiscovered[];
}

/** Sender logos (decision 119). */
export interface SenderLogoSettings {
	enabled: boolean;
	/** How many icons are saved on this machine. */
	saved: number;
}

export type CalendarItem = CalendarOccurrence | CalendarReminderItem | CalendarDeadlineItem | CalendarSubscriptionItem;

export type AttendeeStatus = "needs-action" | "accepted" | "declined" | "tentative";

/** A guest of an event. For a series, of the whole series. */
export interface EventAttendee extends Standard {
	eventId: string;
	email: string;
	name: string | null;
	status: AttendeeStatus;
	respondedAt: Iso | null;
	/** The event's SEQUENCE as last mailed to them. Null until invited. */
	invitedSequence: number | null;
}

export interface EventAttendeeInput {
	email: string;
	name?: string | null;
}

/** One mail put in the outbox for an event's guests. */
export interface CalendarInvitationResult {
	eventId: string;
	method: "REQUEST" | "CANCEL";
	outboxMessageId: string;
	sentTo: string[];
}

export interface CalendarRangeQuery {
	/** First calendar date of the range, inclusive. */
	from: IsoDate;
	/** Last calendar date of the range, inclusive. */
	to: IsoDate;
	/** The zone the dates are read in. Left out: the machine's zone. */
	timezone?: string;
	includeReminders?: boolean;
	includeDeadlines?: boolean;
	/**
	 * Overlay the events of the calendar subscriptions that are shown. Left out
	 * by a query for one client or one project, since a feed belongs to neither.
	 */
	includeSubscriptions?: boolean;
	clientId?: string;
	projectId?: string;
}

/**
 * The colours a subscription can be drawn in, as token names. The renderer
 * turns each into the pair of tokens a chip uses; nothing stores a hex value.
 */
export type CalendarColour =
	| "accent"
	| "seal"
	| "tone-1-ink"
	| "tone-2-ink"
	| "tone-3-ink"
	| "tone-4-ink"
	| "tone-5-ink"
	| "tone-6-ink"
	| "tone-7-ink"
	| "tone-8-ink";

/** How often Juno fetches a subscription again, in minutes. */
export type CalendarRefreshMinutes = 15 | 60 | 1440;

/**
 * A calendar Juno reads from an address and keeps up to date. The address is
 * never part of this: it is kept by the credential store, like a password,
 * and only its host is shown.
 */
export interface CalendarSubscription extends Standard {
	name: string;
	/** Where the address points, `calendar.google.com`. */
	host: string;
	colour: CalendarColour;
	refreshMinutes: CalendarRefreshMinutes;
	/** Drawn on the calendar. Hidden ones keep their events and keep being fetched. */
	shown: boolean;
	lastFetchedAt: Iso | null;
	lastAttemptAt: Iso | null;
	/** Why the last fetch failed, in plain words. The events from the last good fetch stay. */
	lastError: string | null;
	eventCount: number;
	mailAccountId: string | null;
	/** The account's address, while the account exists. */
	mailAccountEmail: string | null;
}

export interface CalendarSubscriptionInput {
	/** https, or webcal which is read as https. */
	url: string;
	name: string;
	/** Left out: the accent. */
	colour?: CalendarColour;
	/** Left out: every hour. */
	refreshMinutes?: CalendarRefreshMinutes;
	/** The mail account it comes with, when it is added from one. */
	mailAccountId?: string | null;
}

export interface CalendarSubscriptionPatch {
	name?: string;
	colour?: CalendarColour;
	refreshMinutes?: CalendarRefreshMinutes;
	shown?: boolean;
	/** A new address replaces the stored one and is fetched straight away. */
	url?: string;
}

/** What an address holds, read once without saving anything. */
export interface CalendarSubscriptionPreview {
	host: string;
	/** The name the feed gives itself, or null when it gives none. */
	name: string | null;
	eventCount: number;
	/** The next occurrence from now, within a year, or null when there is none. */
	next: { title: string; startUtc: Iso; allDay: boolean; startLocal: LocalDateTime } | null;
	warnings: string[];
}

export interface CalendarImportResult {
	created: number;
	updated: number;
	skipped: number;
	warnings: string[];
}

/**
 * A location match drawn from Juno's own data: a client's stored address, or a
 * location typed on a past event. No network involved, so this is safe to ask
 * for on every keystroke.
 */
export interface LocationSuggestion {
	source: "client" | "recent";
	/** What the list shows: a client's name, or the location text itself. */
	label: string;
	/** The full text that fills the field when this suggestion is picked. */
	address: string;
}

/** One match from an explicit, user-triggered lookup against OpenStreetMap. */
export interface AddressCandidate {
	label: string;
	lat: number;
	lon: number;
}

/* -------------------------------------------------------------------- agent */

/**
 * The confirmation gate, as the renderer sees it.
 *
 * A side-effectful tool call from an agent does not run. It parks as a pending
 * action carrying the arguments it would use, and a person approves or rejects
 * it in the app. See .claude/rules/mcp.md section 4.
 */
/**
 * `closed` is a request a person answered by doing the thing themselves:
 * they opened the draft the agent asked to send and pressed Send. Nothing ran
 * on the agent's behalf, and it can no longer be approved.
 */
export type AgentActionState = "pending" | "approved" | "rejected" | "expired" | "executed" | "failed" | "closed";

/** Where the request came from. Never "user": a person's own click is not a request. */
export type AgentActionSource = "mcp" | "assistant" | "automation";

export interface AgentAction extends Standard {
	toolName: string;
	/** The arguments as given. Shown in full before anybody approves. */
	args: Record<string, unknown>;
	/** One line describing what will happen, built when the action was made. */
	summary: string;
	/** The whole of what is being approved, when the arguments do not say it: a mail's text. */
	preview: string | null;
	state: AgentActionState;
	source: AgentActionSource;
	automationRunId: string | null;
	expiresAt: Iso;
	decidedAt: Iso | null;
	executedAt: Iso | null;
	/** What the service returned once it ran, JSON. */
	result: unknown;
	error: string | null;
	/** The connection (client) that made the request. Null for a request made before connections were recorded. */
	connectionId: string | null;
	/** The grant it ran under, when one person's yes covered it (decision 96). */
	grantId: string | null;
}

/**
 * How far one yes reaches (decision 96). "one" is today's behaviour and makes
 * no grant. "batch" covers this tool for the same subject, now and for the
 * grant's lifetime. "conversation" covers any grantable tool in the same row.
 */
export type AgentGrantScope = "one" | "batch" | "conversation";

/** What a grant is limited to. The narrowest thing the request itself carries. */
export type AgentGrantLimit =
	| { kind: "clients"; clientIds: string[]; names: string[] }
	| { kind: "recipients"; addresses: string[] }
	| { kind: "account"; accountIds: string[]; names: string[] };

/** What the person chose on Approve. A ceiling and a time are optional and bounded by the service. */
export interface AgentApproveOptions {
	scope?: AgentGrantScope;
	/** How many actions the grant covers, this one included. */
	ceiling?: number;
	/** How long it lasts, in minutes. */
	minutes?: number;
}

/** One choice beside Approve, with the words the request shows for it. */
export interface AgentGrantOption {
	scope: AgentGrantScope;
	/** "This one only", "This and the rest of the batch", "Anything like it in this conversation". */
	label: string;
	/** The line under the label, or null for "this one only". */
	detail: string | null;
	/** The pieces of that line the window draws as controls: "sends", and "to clients of Noir koffiebar". Null for "this one only". */
	unit: string | null;
	subject: string | null;
	/** What Approve does under this choice, in a sentence, shown before it is given. */
	sentence: string;
}

/** The choices for one request. A kind that can never be granted offers only the first, with the reason. */
export interface AgentGrantOptions {
	actionId: string;
	options: AgentGrantOption[];
	/** Why only one option is offered, or null when the others are. */
	reason: string | null;
	/** What the options use unless the person changes them. */
	defaultCeiling: number;
	defaultMinutes: number;
	maxCeiling: number;
	maxMinutes: number;
}

/** A live grant, for the Agent tab. Never stored: it ends when Juno does. */
export interface AgentGrant {
	id: string;
	/** The permission row it covers. */
	row: AgentPermissionKind;
	scope: Exclude<AgentGrantScope, "one">;
	/** The one tool a batch covers, or null for a whole row. */
	toolName: string | null;
	limit: AgentGrantLimit;
	/** "Up to 20 sends to clients of Noir koffiebar for 30 minutes". */
	limitText: string;
	used: number;
	ceiling: number;
	createdAt: Iso;
	expiresAt: Iso;
	/** "Ends if Juno locks or quits, or the agent disconnects". */
	endsIf: string;
	/** What the client called itself, or null when it is gone. */
	clientName: string | null;
	connectionId: string;
	/** The requests done under it, oldest first, for "See what it did". */
	actionIds: string[];
}

/** The kinds of record an agent's request can point at, which the window can name and open. */
export type AgentEntityKind =
	| "client"
	| "contact"
	| "project"
	| "mailAccount"
	| "mailFolder"
	| "mailThread"
	| "mailMessage"
	| "mailDraft"
	| "mailTemplate"
	| "document"
	| "reminder"
	| "event"
	| "automation";

/** A record named in a request, by what it is called rather than by its id. */
export interface AgentEntityRef {
	/** What it is to this request, in words: "Client", "Draft", "Conversation". */
	role: string;
	kind: AgentEntityKind;
	id: string;
	/** Null when the record is gone. */
	label: string | null;
	/** A second line: the project's client, a draft's recipients, a reminder's date. */
	detail: string | null;
	/** True when the record no longer exists or was deleted. */
	gone: boolean;
}

/** One argument of a request, read as a label and a value instead of JSON. */
export interface AgentField {
	label: string;
	value: string;
	/** Several lines or a long run of text, shown as a block. */
	long: boolean;
}

/** What a request is, in words: the records it names and the values it carries. */
export interface AgentActionView {
	actionId: string;
	/** The tool's title, "Cancel an outbox message", with no ids in it. */
	title: string;
	entities: AgentEntityRef[];
	fields: AgentField[];
	/**
	 * It sends, signs, files or deletes, so it is read in full on the Agent
	 * screen before anyone approves it, never answered from a short list.
	 */
	review: boolean;
}

/** The same for a row of the log, which keeps no arguments and so names only what it touched. */
export interface AgentAuditView {
	eventId: string;
	title: string;
	entity: AgentEntityRef | null;
}

export interface AgentActionListQuery {
	states?: AgentActionState[];
	limit?: number;
}

export type AuditActor = "user" | "agent" | "automation";
/** "read" is a call that looked and changed nothing; every other result is a write or a decision. */
export type AuditResult = "ok" | "read" | "failed" | "pending" | "rejected" | "expired" | "closed";

export interface AuditEvent extends Standard {
	actor: AuditActor;
	toolName: string;
	/** SHA-256 of the canonical arguments, shortened. No argument value is copied. */
	argsDigest: string;
	summary: string;
	result: AuditResult;
	entityType: string | null;
	entityId: string | null;
	actionId: string | null;
	/** The grant the call ran under, when one person's yes covered it. */
	grantId: string | null;
	error: string | null;
}

export interface AuditListQuery {
	actor?: AuditActor;
	toolName?: string;
	/** Only events at or after this instant. */
	since?: Iso;
	limit?: number;
}

/** What a tool is, for the screen that lists the surface an agent can drive. */
export interface ToolSummary {
	name: string;
	title: string;
	description: string;
	readOnly: boolean;
	/** True when a person has to approve each call before it runs. */
	requiresConfirmation: boolean;
	/** The permission row the tool belongs to, which is what Settings > MCP > Permissions sets. */
	row: AgentPermissionKind;
	/** How often an agent or an automation ran it, from the log. */
	calls: number;
}

/* -------------------------------------------------------------- automations */

export type AutomationTrigger =
	| { kind: "manual" }
	| { kind: "daily"; time: string }
	/** `weekday` is 1 for Monday through 7 for Sunday, as ISO-8601 numbers them. */
	| { kind: "weekly"; weekday: number; time: string };

export interface AutomationStep {
	tool: string;
	args: Record<string, unknown>;
}

export interface Automation extends Standard {
	name: string;
	description: string | null;
	trigger: AutomationTrigger;
	steps: AutomationStep[];
	enabled: boolean;
	lastRunAt: Iso | null;
	lastRunOn: IsoDate | null;
	/** Filled by the service: how the last run ended. */
	lastStatus: AutomationRunStatus | null;
}

export interface AutomationInput {
	name: string;
	description?: string | null;
	trigger?: AutomationTrigger;
	steps: AutomationStep[];
	enabled?: boolean;
}

export type AutomationPatch = Partial<AutomationInput>;

export type AutomationRunStatus = "running" | "done" | "waiting" | "failed" | "cancelled";

export interface AutomationRunLogEntry {
	step: number;
	tool: string;
	/** ran, waiting, failed or skipped. */
	outcome: "ran" | "waiting" | "failed" | "skipped";
	at: Iso;
	/** The pending action this step is waiting on. */
	actionId?: string;
	/** Short, readable. The whole result is not copied into the log. */
	detail?: string;
}

export interface AutomationRun extends Standard {
	automationId: string;
	automationName: string;
	startedBy: "manual" | "schedule" | "agent";
	startedAt: Iso;
	finishedAt: Iso | null;
	status: AutomationRunStatus;
	log: AutomationRunLogEntry[];
	stoppedAtStep: number | null;
	error: string | null;
}

/* ---------------------------------------------------------------- briefings */

/** One thing worth knowing, with enough to click through to it. */
export interface BriefingItem {
	kind: "reminder" | "event" | "deadline" | "mail" | "document" | "outbox" | "action";
	id: string;
	title: string;
	detail: string | null;
	/** `YYYY-MM-DD` for anything with a date, null for a count or a state. */
	on: IsoDate | null;
	/** Set when this wants attention rather than simply being true. */
	urgent: boolean;
}

export interface BriefingSection {
	key: string;
	title: string;
	items: BriefingItem[];
	/** Shown when the section is empty, so an empty day still reads as an answer. */
	emptyText: string;
}

/**
 * What the Overview screen opens with. Every number is counted here, so the
 * window and an agent read the same ones.
 */
export interface OverviewSummary {
	clients: number;
	projects: number;
	documents: number;
	unreadMail: number;
	overdueReminders: number;
	/** Requests an agent made that are waiting for a person to answer. */
	waitingRequests: number;
	/** One sentence: what is overdue and waiting, or that nothing is. */
	headline: string;
}

export interface Briefing {
	/** The day or range the briefing is about. */
	title: string;
	from: IsoDate;
	to: IsoDate;
	/** One sentence a person or an agent can read on its own. */
	headline: string;
	sections: BriefingSection[];
}

/* ----------------------------------------------------------- the MCP server */

/**
 * The agent server: a listener on this machine's loopback address that an MCP
 * client reaches with a URL.
 */
export interface McpServerStatus {
	/** The switch. Off means nothing listens, whatever else is true. */
	enabled: boolean;
	/** Listening right now. False when it is off, or when it could not start. */
	running: boolean;
	/** The port it listens on, or will try to when it is switched on. */
	port: number;
	/** The port Juno uses when nobody picked one. */
	defaultPort: number;
	/** Whether Juno starts with the computer and keeps running with no window open. */
	background: boolean;
	/** What a client is pointed at. */
	url: string;
	/** Why it is not running, when it is enabled and is not. */
	error: string | null;
	toolCount: number;
}

/**
 * A client that was allowed in, and what it is called. The credential itself
 * never leaves the main process: only a hash of it is stored, and the one time
 * a token is shown is when it is made.
 */
export interface AgentConnection {
	id: string;
	/** What the client called itself. Not verified, which is why a person confirms it. */
	name: string;
	/** "signed-in" went through the code handshake, "token" was made here by hand. */
	kind: "signed-in" | "token";
	createdAt: Iso;
	lastUsedAt: Iso | null;
}

/** A client asking to be let in, waiting for a person to type the code. */
export interface PairingRequest {
	id: string;
	/** What the client called itself. Anyone can claim any name. */
	clientName: string;
	/** Where the browser is sent afterwards, shown so a strange destination is visible. */
	redirectHost: string;
	createdAt: Iso;
	expiresAt: Iso;
	attemptsLeft: number;
}

/** What typing a code did. A wrong code is an answer, not an error. */
export type PairingAnswer =
	| { accepted: true; clientName: string }
	| { accepted: false; reason: "wrong-code" | "too-many-attempts" | "expired" | "unknown"; attemptsLeft: number };

/** A token made by hand, shown once. */
export interface AgentTokenCreated {
	connection: AgentConnection;
	token: string;
}

/** What connecting Claude Desktop did. The token is readable this once. */
export interface ClaudeDesktopSetup {
	connection: AgentConnection;
	token: string;
	/** The extension Juno wrote, for a person to open by hand when Claude did not. */
	path: string;
	/** Whether the system handed the file to a program, which is Claude when it is installed. */
	opened: boolean;
	url: string;
}

/* ------------------------------------------------------------------- pages */

/** A page is a document of kind `page`: the record, and the blocks it is written in. */
export interface PageDetail {
	document: DocumentRecord;
	blocks: import("./blocks").Block[];
}

export interface PageTextReplaced {
	page: PageDetail;
	/** How many places were changed. */
	replaced: number;
}

export interface PageInput {
	title?: string;
	clientId?: string | null;
	projectId?: string | null;
	blocks?: unknown;
}

export interface PagePatch {
	title?: string;
	clientId?: string | null;
	projectId?: string | null;
	blocks?: unknown;
}

/* --------------------------------------------------------------- mail rules */

/** What a text condition looks at. The sender and recipients are addresses, never display names. */
export type MailRuleTextField = "sender" | "recipient" | "subject";

export type MailRuleTextTest = "contains" | "is" | "starts_with" | "ends_with" | "not_contains";

/**
 * One test on a new message. Plain data: nothing in here is a pattern or a
 * program, so the text a person (or a sender) supplies is only ever compared,
 * never interpreted.
 */
export type MailRuleCondition =
	| { kind: "text"; field: MailRuleTextField; test: MailRuleTextTest; value: string }
	| { kind: "sender_is_client"; value: boolean }
	| { kind: "has_attachments"; value: boolean };

/** What a matching rule does. A rule may move a message at most once. */
export type MailRuleAction =
	| { kind: "move"; folderId: string }
	| { kind: "trash" }
	| { kind: "archive" }
	| { kind: "mark_read" }
	| { kind: "flag" }
	| { kind: "link_client" };

export type MailRuleActionKind = MailRuleAction["kind"];

/** all: every condition has to hold. any: one is enough. */
export type MailRuleMatch = "all" | "any";

export interface MailRule extends Standard {
	accountId: string;
	name: string;
	enabled: boolean;
	match: MailRuleMatch;
	conditions: MailRuleCondition[];
	actions: MailRuleAction[];
	/** True: a message this rule matched is not offered to the rules below it. */
	stopOnMatch: boolean;
	/** Rules are checked from the lowest number up. */
	sortOrder: number;
}

export interface MailRuleInput {
	accountId: string;
	name: string;
	enabled?: boolean;
	match?: MailRuleMatch;
	conditions: MailRuleCondition[];
	actions: MailRuleAction[];
	stopOnMatch?: boolean;
}

export interface MailRulePatch {
	name?: string;
	enabled?: boolean;
	match?: MailRuleMatch;
	conditions?: MailRuleCondition[];
	actions?: MailRuleAction[];
	stopOnMatch?: boolean;
}

/** done: it happened. skipped: there was nothing to do. failed: it was tried and the error says why. */
export type MailRuleResult = "done" | "skipped" | "failed";

/**
 * One thing a rule did (or tried to do) to one message. The subject and sender
 * are copies taken at the time, cut short, because the message may be gone and
 * both are text the sender chose.
 */
export interface MailRuleRun extends Standard {
	accountId: string;
	ruleId: string;
	/** The rule's name when it ran, so a renamed or removed rule still reads. */
	ruleName: string;
	messageId: string;
	subject: string;
	fromAddress: string | null;
	action: MailRuleActionKind;
	/** Where it went, for a move: the folder's name when it ran. */
	detail: string | null;
	result: MailRuleResult;
	error: string | null;
}

export interface MailRuleRunQuery {
	accountId: string;
	ruleId?: string;
	limit?: number;
}

/** What one pass over the new mail of an account did. */
export interface MailRulePass {
	checked: number;
	matched: number;
	done: number;
	skipped: number;
	failed: number;
}
