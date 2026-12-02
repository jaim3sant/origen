ALTER TABLE `delivery_requests` ADD `return_reason` text;--> statement-breakpoint
ALTER TABLE `delivery_requests` ADD `return_destination` text;--> statement-breakpoint
ALTER TABLE `delivery_requests` ADD `return_address` text DEFAULT '' NOT NULL;