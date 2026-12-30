CREATE TABLE `calendar_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`server_url` text NOT NULL,
	`host` text NOT NULL,
	`username` text NOT NULL,
	`credential_key` text NOT NULL,
	`last_synced_at` text,
	`last_attempt_at` text,
	`last_error` text
);
--> statement-breakpoint
CREATE INDEX `calendar_accounts_owner_idx` ON `calendar_accounts` (`owner_id`,`deleted_at`);--> statement-breakpoint
CREATE TABLE `calendar_remote_calendars` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`account_id` text NOT NULL,
	`href` text NOT NULL,
	`name` text NOT NULL,
	`colour` text NOT NULL,
	`synced` integer DEFAULT true NOT NULL,
	`read_only` integer DEFAULT false NOT NULL,
	`sync_token` text,
	`ctag` text,
	FOREIGN KEY (`account_id`) REFERENCES `calendar_accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `calendar_remote_calendars_account_idx` ON `calendar_remote_calendars` (`account_id`);--> statement-breakpoint
CREATE INDEX `calendar_remote_calendars_owner_idx` ON `calendar_remote_calendars` (`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `calendar_remote_calendars_href_idx` ON `calendar_remote_calendars` (`account_id`,`href`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `calendar_remote_deletions` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`calendar_id` text NOT NULL,
	`event_id` text NOT NULL,
	`href` text NOT NULL,
	`etag` text,
	FOREIGN KEY (`calendar_id`) REFERENCES `calendar_remote_calendars`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `calendar_remote_deletions_calendar_idx` ON `calendar_remote_deletions` (`calendar_id`);--> statement-breakpoint
CREATE INDEX `calendar_remote_deletions_event_idx` ON `calendar_remote_deletions` (`event_id`);--> statement-breakpoint
CREATE INDEX `calendar_remote_deletions_owner_idx` ON `calendar_remote_deletions` (`owner_id`);--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `remote_calendar_id` text REFERENCES calendar_remote_calendars(id);--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `remote_href` text;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `remote_etag` text;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `remote_ics` text;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `remote_read_only` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `remote_pending` text;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `remote_notice` text;--> statement-breakpoint
CREATE INDEX `calendar_events_remote_idx` ON `calendar_events` (`remote_calendar_id`,`remote_href`);