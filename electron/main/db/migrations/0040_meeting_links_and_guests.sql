CREATE TABLE `event_attendees` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`event_id` text NOT NULL,
	`email` text NOT NULL,
	`name` text,
	`status` text DEFAULT 'needs-action' NOT NULL,
	`responded_at` text,
	`invited_sequence` integer,
	FOREIGN KEY (`event_id`) REFERENCES `calendar_events`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `event_attendees_event_idx` ON `event_attendees` (`event_id`);--> statement-breakpoint
CREATE INDEX `event_attendees_owner_idx` ON `event_attendees` (`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `event_attendees_email_idx` ON `event_attendees` (`event_id`,lower("email")) WHERE deleted_at IS NULL;--> statement-breakpoint
ALTER TABLE `calendar_subscription_events` ADD `meeting_url` text;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `meeting_url` text;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `sequence` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `mail_outbox` ADD `calendar_method` text;--> statement-breakpoint
ALTER TABLE `mail_outbox` ADD `calendar_content` text;