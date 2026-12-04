CREATE TABLE `categories` (
	`owner_id` text NOT NULL,
	`slug` text NOT NULL,
	`label` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `slug`)
);
--> statement-breakpoint
-- No foreign keys reference thoughts, so the generated PRAGMA foreign_keys toggles
-- (not supported on D1) are dropped. Rebuild removes the old kind CHECK.
CREATE TABLE `__new_thoughts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`kind` text DEFAULT 'inbox' NOT NULL,
	`body` text NOT NULL,
	`due_at` text,
	`done_at` text,
	`deleted` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`synced_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_thoughts`("id", "owner_id", "kind", "body", "due_at", "done_at", "deleted", "created_at", "updated_at", "synced_at") SELECT "id", "owner_id", "kind", "body", "due_at", "done_at", "deleted", "created_at", "updated_at", "synced_at" FROM `thoughts`;--> statement-breakpoint
DROP TABLE `thoughts`;--> statement-breakpoint
ALTER TABLE `__new_thoughts` RENAME TO `thoughts`;--> statement-breakpoint
CREATE INDEX `thoughts_owner_synced_at_idx` ON `thoughts` (`owner_id`,`synced_at`);