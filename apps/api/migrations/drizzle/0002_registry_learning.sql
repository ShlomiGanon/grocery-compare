CREATE TABLE `file_store_map` (
	`chain_id` text NOT NULL,
	`file_store_id` text NOT NULL,
	`store_id` text NOT NULL,
	`source` text NOT NULL,
	`matched_at` text NOT NULL,
	PRIMARY KEY(`chain_id`, `file_store_id`, `store_id`)
);
--> statement-breakpoint
CREATE INDEX `file_store_map_store_idx` ON `file_store_map` (`store_id`);--> statement-breakpoint
CREATE TABLE `registry_learn_state` (
	`chain_id` text PRIMARY KEY NOT NULL,
	`learned_through` text NOT NULL,
	`products` integer DEFAULT 0 NOT NULL,
	`aliases` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL
);
