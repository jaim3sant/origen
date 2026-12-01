ALTER TABLE `client_accounts` ADD `status` text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE `client_accounts` ADD `session_revision` text DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE `client_accounts` ADD `password_algorithm` text DEFAULT 'pbkdf2' NOT NULL;--> statement-breakpoint
ALTER TABLE `client_accounts` ADD `password_identity` text;--> statement-breakpoint
ALTER TABLE `client_accounts` ADD `deleted_at` integer;