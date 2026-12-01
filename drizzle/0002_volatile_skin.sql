ALTER TABLE `delivery_requests` ADD `tracking_token` text;--> statement-breakpoint
ALTER TABLE `delivery_requests` ADD `updated_at` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_requests_tracking_token_unique` ON `delivery_requests` (`tracking_token`);
