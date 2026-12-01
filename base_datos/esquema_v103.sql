-- Esquema de aplicación v103, reconstruido de migraciones. SIN datos de producción.
-- No incluye el historial interno real de migraciones ni secuencias reales de producción.
BEGIN TRANSACTION;
CREATE TABLE `client_accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`username_key` text NOT NULL,
	`company` text NOT NULL,
	`password_hash` text NOT NULL,
	`password_salt` text NOT NULL,
	`password_iterations` integer NOT NULL,
	`created_at` integer NOT NULL
, `status` text DEFAULT 'active' NOT NULL, `session_revision` text DEFAULT '1' NOT NULL, `password_algorithm` text DEFAULT 'pbkdf2' NOT NULL, `password_identity` text, `deleted_at` integer, `registration_id` integer);
CREATE TABLE `client_registrations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`submission_key` text NOT NULL,
	`fingerprint` text NOT NULL,
	`ruc` text NOT NULL,
	`company` text NOT NULL,
	`data` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`origin_hash` text,
	`review_note` text DEFAULT '' NOT NULL,
	`approved_username` text,
	`created_at` integer NOT NULL,
	`reviewed_at` integer
);
CREATE TABLE `companies` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE TABLE `company_colors` (
	`company_key` text PRIMARY KEY NOT NULL,
	`color` text NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE TABLE `delivery_proofs` (
	`guide_id` integer PRIMARY KEY NOT NULL,
	`object_key` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`uploaded_at` integer NOT NULL,
	FOREIGN KEY (`guide_id`) REFERENCES `delivery_requests`(`id`) ON UPDATE no action ON DELETE cascade
);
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
, `tracking_token` text, `updated_at` integer NOT NULL DEFAULT 0, `delivered_at` integer, `delivery_address` text DEFAULT '' NOT NULL, `sheet_sync_pending` integer DEFAULT true NOT NULL, `sheet_sync_attempts` integer DEFAULT 0 NOT NULL, `sheet_last_attempt_at` integer, `sheet_sync_operations` text DEFAULT '[]' NOT NULL, `sheet_sync_lock_token` text, `sheet_sync_lock_until` integer, `service_type` text, `creation_source` text DEFAULT 'Cliente' NOT NULL, `boxes_delivered` integer, `sheet_sync_observability` text DEFAULT '[]' NOT NULL, `creation_key` text, `creation_fingerprint` text);
CREATE TABLE `driver_access_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`legacy_enabled` integer DEFAULT true NOT NULL
);
CREATE TABLE `driver_accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`username` text NOT NULL,
	`username_key` text NOT NULL,
	`password_hash` text NOT NULL,
	`password_salt` text NOT NULL,
	`password_iterations` integer NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`session_revision` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE TABLE `guide_creation_receipts` (
	`creation_key` text PRIMARY KEY NOT NULL,
	`guide_id` integer NOT NULL
);
CREATE TABLE `guide_deletion_audit` (
	`guide_code` text PRIMARY KEY NOT NULL,
	`retained_guide_code` text NOT NULL,
	`snapshot` text NOT NULL,
	`deleted_at` integer NOT NULL
);
CREATE TABLE `routing_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` text NOT NULL,
	`data` text NOT NULL
);
CREATE UNIQUE INDEX `delivery_requests_guide_code_unique` ON `delivery_requests` (`guide_code`);
CREATE UNIQUE INDEX `companies_name_unique` ON `companies` (`name`);
CREATE UNIQUE INDEX `delivery_requests_tracking_token_unique` ON `delivery_requests` (`tracking_token`);
CREATE UNIQUE INDEX `delivery_requests_creation_key_unique` ON `delivery_requests` (`creation_key`);
CREATE UNIQUE INDEX `client_accounts_username_key_unique` ON `client_accounts` (`username_key`);
CREATE UNIQUE INDEX `client_registrations_submission_key_unique` ON `client_registrations` (`submission_key`);
CREATE UNIQUE INDEX `client_registrations_pending_ruc_unique` ON `client_registrations` (`ruc`) WHERE "client_registrations"."status" = 'pending';
CREATE UNIQUE INDEX `client_accounts_registration_id_unique` ON `client_accounts` (`registration_id`);
CREATE UNIQUE INDEX `driver_accounts_username_key_unique` ON `driver_accounts` (`username_key`);
DELETE FROM "sqlite_sequence";
COMMIT;
