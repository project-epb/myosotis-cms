PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_api_token` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`user_id` text NOT NULL,
	`workspace_id` text,
	`cap` text NOT NULL,
	`page_id` text,
	`created_at` integer NOT NULL,
	`last_used_at` integer
);
--> statement-breakpoint
INSERT INTO `__new_api_token`("id", "name", "token_hash", "user_id", "workspace_id", "cap", "page_id", "created_at", "last_used_at") SELECT "id", "name", "token_hash", "user_id", "workspace_id", "cap", "page_id", "created_at", "last_used_at" FROM `api_token`;--> statement-breakpoint
DROP TABLE `api_token`;--> statement-breakpoint
ALTER TABLE `__new_api_token` RENAME TO `api_token`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `api_token_hash_unique` ON `api_token` (`token_hash`);