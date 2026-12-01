ALTER TABLE `delivery_requests` ADD `sheet_sync_pending` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `delivery_requests` ADD `sheet_sync_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `delivery_requests` ADD `sheet_last_attempt_at` integer;