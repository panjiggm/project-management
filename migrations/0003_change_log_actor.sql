ALTER TABLE `change_log` ADD `actor_id` text;--> statement-breakpoint
CREATE INDEX `change_log_created` ON `change_log` (`created_at`);