CREATE TABLE `workspace_alias` (
	`alias` text PRIMARY KEY NOT NULL,
	`root_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_alias_root_unique` ON `workspace_alias` (`root_id`);