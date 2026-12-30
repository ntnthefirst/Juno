CREATE TABLE `mail_snoozes` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`account_id` text NOT NULL,
	`thread_id` text NOT NULL,
	`anchor_message_id` text NOT NULL,
	`anchor_at` text NOT NULL,
	`snoozed_until` text NOT NULL,
	`returned_at` text,
	`seen_at` text,
	FOREIGN KEY (`account_id`) REFERENCES `mail_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`thread_id`) REFERENCES `mail_threads`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `mail_snoozes_account_idx` ON `mail_snoozes` (`account_id`);--> statement-breakpoint
CREATE INDEX `mail_snoozes_thread_idx` ON `mail_snoozes` (`thread_id`);--> statement-breakpoint
CREATE INDEX `mail_snoozes_waiting_idx` ON `mail_snoozes` (`returned_at`,`snoozed_until`);--> statement-breakpoint
CREATE INDEX `mail_snoozes_deleted_idx` ON `mail_snoozes` (`deleted_at`);--> statement-breakpoint
CREATE TABLE `mail_watches` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`account_id` text NOT NULL,
	`outbox_id` text NOT NULL,
	`message_id` text NOT NULL,
	`thread_id` text,
	`recipient` text NOT NULL,
	`subject` text NOT NULL,
	`client_id` text,
	`project_id` text,
	`sent_at` text NOT NULL,
	`deadline` text NOT NULL,
	`state` text DEFAULT 'waiting' NOT NULL,
	`reminder_id` text,
	FOREIGN KEY (`account_id`) REFERENCES `mail_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outbox_id`) REFERENCES `mail_outbox`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`thread_id`) REFERENCES `mail_threads`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reminder_id`) REFERENCES `reminders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `mail_watches_account_idx` ON `mail_watches` (`account_id`);--> statement-breakpoint
CREATE INDEX `mail_watches_outbox_idx` ON `mail_watches` (`outbox_id`);--> statement-breakpoint
CREATE INDEX `mail_watches_thread_idx` ON `mail_watches` (`thread_id`);--> statement-breakpoint
CREATE INDEX `mail_watches_client_idx` ON `mail_watches` (`client_id`);--> statement-breakpoint
CREATE INDEX `mail_watches_project_idx` ON `mail_watches` (`project_id`);--> statement-breakpoint
CREATE INDEX `mail_watches_reminder_idx` ON `mail_watches` (`reminder_id`);--> statement-breakpoint
CREATE INDEX `mail_watches_state_idx` ON `mail_watches` (`state`,`deadline`);--> statement-breakpoint
CREATE INDEX `mail_watches_deleted_idx` ON `mail_watches` (`deleted_at`);--> statement-breakpoint
ALTER TABLE `mail_outbox` ADD `send_after` text;--> statement-breakpoint
ALTER TABLE `mail_outbox` ADD `reply_watch_days` integer;--> statement-breakpoint
ALTER TABLE `mail_outbox` ADD `reply_watch_until` text;