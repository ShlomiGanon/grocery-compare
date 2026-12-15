CREATE TABLE `chain_items` (
	`chain_id` text NOT NULL,
	`barcode` text NOT NULL,
	`name` text NOT NULL,
	`manufacturer` text,
	`unit_of_measure` text,
	`quantity` real,
	`is_weighted` integer NOT NULL,
	`internal_code` integer DEFAULT false NOT NULL,
	`first_seen` text NOT NULL,
	`last_seen` text NOT NULL,
	PRIMARY KEY(`chain_id`, `barcode`)
);
--> statement-breakpoint
CREATE INDEX `chain_items_barcode_idx` ON `chain_items` (`barcode`);--> statement-breakpoint
CREATE TABLE `chain_source` (
	`chain_id` text PRIMARY KEY NOT NULL,
	`served_from` text NOT NULL,
	`since` text NOT NULL,
	`reason` text,
	`pass_streak` integer DEFAULT 0 NOT NULL,
	`agreement_passed_at` text,
	`pinned` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE `fitness_results` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer,
	`chain_id` text NOT NULL,
	`store_id` text,
	`check` text NOT NULL,
	`value` real,
	`threshold` text,
	`passed` integer NOT NULL,
	`checked_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `ingest_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `fitness_results_chain_idx` ON `fitness_results` (`chain_id`,`checked_at`);--> statement-breakpoint
CREATE TABLE `ingest_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`chain_id` text NOT NULL,
	`mode` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`ok` integer,
	`stats` text
);
--> statement-breakpoint
CREATE INDEX `ingest_runs_chain_idx` ON `ingest_runs` (`chain_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `source_files` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`chain_id` text NOT NULL,
	`file_store_id` text,
	`kind` text NOT NULL,
	`file_name` text NOT NULL,
	`published_at` text NOT NULL,
	`fetched_at` text NOT NULL,
	`hash` text NOT NULL,
	`bytes` integer NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`stats` text,
	FOREIGN KEY (`run_id`) REFERENCES `ingest_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_files_name_uq` ON `source_files` (`chain_id`,`file_name`);--> statement-breakpoint
CREATE INDEX `source_files_store_idx` ON `source_files` (`chain_id`,`file_store_id`,`kind`,`published_at`);--> statement-breakpoint
CREATE TABLE `store_price_state` (
	`store_id` text PRIMARY KEY NOT NULL,
	`chain_id` text NOT NULL,
	`file_store_id` text NOT NULL,
	`full_file_id` integer NOT NULL,
	`full_hash` text NOT NULL,
	`full_published_at` text NOT NULL,
	`delta_published_at` text,
	`delta_gap_since` text,
	`served_from` text NOT NULL,
	`reason` text,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `store_prices` (
	`store_id` text NOT NULL,
	`barcode` text NOT NULL,
	`price` real NOT NULL,
	`price_updated_at` text,
	`promo_price` real,
	`promo_ends_at` text,
	`club_price` real,
	`club_id` text,
	`club_ends_at` text,
	`source_file_id` integer NOT NULL,
	PRIMARY KEY(`store_id`, `barcode`),
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `store_prices_barcode_idx` ON `store_prices` (`barcode`);