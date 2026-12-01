ALTER TABLE `delivery_requests` ADD `service_type` text;--> statement-breakpoint
ALTER TABLE `delivery_requests` ADD `creation_source` text DEFAULT 'Cliente' NOT NULL;