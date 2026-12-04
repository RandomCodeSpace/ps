CREATE TABLE `sources` (
	`owner_id` text NOT NULL,
	`thought_id` text NOT NULL,
	`url` text NOT NULL,
	`final_url` text,
	`title` text,
	`summary` text,
	`points` text DEFAULT '[]' NOT NULL,
	`quotes` text DEFAULT '[]' NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `thought_id`),
	CONSTRAINT "sources_status_check" CHECK(status in ('pending', 'ready', 'failed'))
);
