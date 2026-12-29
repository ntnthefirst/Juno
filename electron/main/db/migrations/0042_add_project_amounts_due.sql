CREATE TABLE `project_amounts_due` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`project_id` text NOT NULL,
	`label` text,
	`amount_cents` integer NOT NULL,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`due_on` text NOT NULL,
	`paid_on` text,
	`payment_link` text,
	`reminded_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `project_amounts_due_project_idx` ON `project_amounts_due` (`project_id`,`due_on`);--> statement-breakpoint
CREATE INDEX `project_amounts_due_open_idx` ON `project_amounts_due` (`owner_id`,`deleted_at`,`paid_on`,`due_on`);