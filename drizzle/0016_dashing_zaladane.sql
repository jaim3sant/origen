CREATE TABLE `client_registrations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`submission_key` text NOT NULL,
	`fingerprint` text NOT NULL,
	`ruc` text NOT NULL,
	`company` text NOT NULL,
	`data` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`origin_hash` text,
	`review_note` text DEFAULT '' NOT NULL,
	`approved_username` text,
	`created_at` integer NOT NULL,
	`reviewed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `client_registrations_submission_key_unique` ON `client_registrations` (`submission_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `client_registrations_pending_ruc_unique` ON `client_registrations` (`ruc`) WHERE "client_registrations"."status" = 'pending';--> statement-breakpoint
ALTER TABLE `client_accounts` ADD `registration_id` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `client_accounts_registration_id_unique` ON `client_accounts` (`registration_id`);