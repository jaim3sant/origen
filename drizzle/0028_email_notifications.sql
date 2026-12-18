CREATE TABLE `email_log` (
	`key` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`guide_id` integer,
	`recipients` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`created_at` integer NOT NULL,
	`sent_at` integer
);
--> statement-breakpoint
ALTER TABLE `companies` ADD `notification_email` text DEFAULT '' NOT NULL;