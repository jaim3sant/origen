CREATE TABLE `guide_deletion_audit` (
	`guide_code` text PRIMARY KEY NOT NULL,
	`retained_guide_code` text NOT NULL,
	`snapshot` text NOT NULL,
	`deleted_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `delivery_requests` ADD `creation_key` text;--> statement-breakpoint
ALTER TABLE `delivery_requests` ADD `creation_fingerprint` text;--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_requests_creation_key_unique` ON `delivery_requests` (`creation_key`);