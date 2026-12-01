ALTER TABLE `delivery_requests` ADD `sheet_sync_lock_token` text;--> statement-breakpoint
ALTER TABLE `delivery_requests` ADD `sheet_sync_lock_until` integer;