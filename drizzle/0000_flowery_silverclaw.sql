CREATE TABLE `delivery_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`guide_code` text,
	`company` text NOT NULL,
	`delivery_point` text NOT NULL,
	`boxes` integer NOT NULL,
	`scheduled_at` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'Solicitada' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_requests_guide_code_unique` ON `delivery_requests` (`guide_code`);