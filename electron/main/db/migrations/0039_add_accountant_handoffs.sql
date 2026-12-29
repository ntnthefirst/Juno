CREATE TABLE `accountant_handoffs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`document_id` text,
	`version_id` text,
	`mail_attachment_id` text,
	`file_name` text NOT NULL,
	`address` text NOT NULL,
	`outbox_message_id` text NOT NULL,
	`sent_at` text,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`version_id`) REFERENCES `document_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `accountant_handoffs_document_idx` ON `accountant_handoffs` (`document_id`);--> statement-breakpoint
CREATE INDEX `accountant_handoffs_version_idx` ON `accountant_handoffs` (`version_id`);--> statement-breakpoint
CREATE INDEX `accountant_handoffs_attachment_idx` ON `accountant_handoffs` (`mail_attachment_id`);--> statement-breakpoint
CREATE INDEX `accountant_handoffs_outbox_idx` ON `accountant_handoffs` (`outbox_message_id`);--> statement-breakpoint
CREATE INDEX `accountant_handoffs_owner_idx` ON `accountant_handoffs` (`owner_id`);--> statement-breakpoint
CREATE INDEX `accountant_handoffs_deleted_idx` ON `accountant_handoffs` (`deleted_at`);