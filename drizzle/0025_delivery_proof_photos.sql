PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_delivery_proofs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`guide_id` integer NOT NULL,
	`object_key` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`uploaded_at` integer NOT NULL,
	FOREIGN KEY (`guide_id`) REFERENCES `delivery_requests`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_delivery_proofs`("guide_id", "object_key", "mime_type", "size_bytes", "uploaded_at") SELECT "guide_id", "object_key", "mime_type", "size_bytes", "uploaded_at" FROM `delivery_proofs` ORDER BY "guide_id";--> statement-breakpoint
DROP TABLE `delivery_proofs`;--> statement-breakpoint
ALTER TABLE `__new_delivery_proofs` RENAME TO `delivery_proofs`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `delivery_proofs_guide_idx` ON `delivery_proofs` (`guide_id`);