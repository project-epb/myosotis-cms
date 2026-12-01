DROP TABLE `workspace_alias`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_page_slug` (
	`workspace_id` text NOT NULL,
	`slug` text NOT NULL,
	`page_id` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`workspace_id`, `slug`)
);
--> statement-breakpoint
INSERT INTO `__new_page_slug`("workspace_id", "slug", "page_id", "position") SELECT "workspace_id", "slug", "page_id", "position" FROM `page_slug`;--> statement-breakpoint
DROP TABLE `page_slug`;--> statement-breakpoint
ALTER TABLE `__new_page_slug` RENAME TO `page_slug`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `page_slug_page_idx` ON `page_slug` (`page_id`);--> statement-breakpoint
CREATE TABLE `__new_api_token` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`user_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	`cap` text NOT NULL,
	`page_id` text,
	`created_at` integer NOT NULL,
	`last_used_at` integer
);
--> statement-breakpoint
INSERT INTO `__new_api_token`("id", "name", "token_hash", "user_id", "workspace_id", "cap", "page_id", "created_at", "last_used_at") SELECT "id", "name", "token_hash", "user_id", "workspace_id", "cap", "page_id", "created_at", "last_used_at" FROM `api_token`;--> statement-breakpoint
DROP TABLE `api_token`;--> statement-breakpoint
ALTER TABLE `__new_api_token` RENAME TO `api_token`;--> statement-breakpoint
CREATE UNIQUE INDEX `api_token_hash_unique` ON `api_token` (`token_hash`);--> statement-breakpoint
CREATE TABLE `__new_page` (
	`id` text PRIMARY KEY NOT NULL,
	`parent_id` text,
	`kind` text NOT NULL,
	`workspace_id` text NOT NULL,
	`created_by` text,
	`title` text DEFAULT '' NOT NULL,
	`slug` text,
	`member_access` integer DEFAULT 0 NOT NULL,
	`is_public` integer DEFAULT false NOT NULL,
	`sort_key` text NOT NULL,
	`latest_rev_id` text,
	`cover_file` text,
	`icon` text,
	`body_len` integer DEFAULT 0 NOT NULL,
	`fts_rowid` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
INSERT INTO `__new_page`("id", "parent_id", "kind", "workspace_id", "created_by", "title", "slug", "member_access", "is_public", "sort_key", "latest_rev_id", "cover_file", "icon", "body_len", "fts_rowid", "created_at", "updated_at", "deleted_at") SELECT "id", "parent_id", "kind", "workspace_id", "created_by", "title", "slug", "member_access", "is_public", "sort_key", "latest_rev_id", "cover_file", "icon", "body_len", "fts_rowid", "created_at", "updated_at", "deleted_at" FROM `page`;--> statement-breakpoint
DROP TABLE `page`;--> statement-breakpoint
ALTER TABLE `__new_page` RENAME TO `page`;--> statement-breakpoint
CREATE INDEX `page_parent_idx` ON `page` (`parent_id`,`sort_key`);--> statement-breakpoint
CREATE INDEX `page_workspace_idx` ON `page` (`workspace_id`,`sort_key`);--> statement-breakpoint
CREATE INDEX `page_live_sort_idx` ON `page` (`sort_key`) WHERE deleted_at is null;