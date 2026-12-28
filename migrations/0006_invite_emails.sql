CREATE TABLE `invite_email` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `invite_email_workspace` ON `invite_email` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `invite_email_user` ON `invite_email` (`user_id`,`created_at`);