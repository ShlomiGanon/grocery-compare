CREATE TABLE `pack_sizes` (
	`barcode` text PRIMARY KEY NOT NULL,
	`size_value` real,
	`size_unit` text,
	`fetched_at` text NOT NULL
);
