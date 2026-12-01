CREATE TABLE `delivery_proofs` (
	`guide_id` integer PRIMARY KEY NOT NULL,
	`object_key` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`uploaded_at` integer NOT NULL,
	FOREIGN KEY (`guide_id`) REFERENCES `delivery_requests`(`id`) ON UPDATE no action ON DELETE cascade
);
