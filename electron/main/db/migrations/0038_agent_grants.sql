ALTER TABLE `agent_actions` ADD `connection_id` text;--> statement-breakpoint
ALTER TABLE `agent_actions` ADD `grant_id` text;--> statement-breakpoint
CREATE INDEX `agent_actions_grant_idx` ON `agent_actions` (`grant_id`);--> statement-breakpoint
ALTER TABLE `audit_events` ADD `grant_id` text;--> statement-breakpoint
CREATE INDEX `audit_events_grant_idx` ON `audit_events` (`grant_id`);