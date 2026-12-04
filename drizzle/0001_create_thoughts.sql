CREATE TABLE `thoughts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`kind` text DEFAULT 'inbox' NOT NULL,
	`body` text NOT NULL,
	`due_at` text,
	`done_at` text,
	`deleted` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`synced_at` text NOT NULL,
	CONSTRAINT "thoughts_kind_check" CHECK(kind in ('inbox', 'build', 'idea', 'tech', 'reminder', 'office', 'finance', 'work', 'trip'))
);
--> statement-breakpoint
CREATE INDEX `thoughts_owner_synced_at_idx` ON `thoughts` (`owner_id`,`synced_at`);