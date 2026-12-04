CREATE TABLE `deferrals` (
	`owner_id` text NOT NULL,
	`key` text NOT NULL,
	`count` integer NOT NULL,
	`until` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `key`)
);
--> statement-breakpoint
CREATE TABLE `links` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`a_id` text NOT NULL,
	`b_id` text NOT NULL,
	`status` text NOT NULL,
	`confidence` real NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "links_status_check" CHECK(status in ('proposed', 'accepted', 'rejected', 'unlikely'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `links_owner_pair_idx` ON `links` (`owner_id`,`a_id`,`b_id`);