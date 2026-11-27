CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `account_user_id_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE TABLE `api_token` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_token_hash_unique` ON `api_token` (`token_hash`);--> statement-breakpoint
CREATE TABLE `content` (
	`sha1` text PRIMARY KEY NOT NULL,
	`size` integer NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `file` (
	`id` text PRIMARY KEY NOT NULL,
	`r2_key` text NOT NULL,
	`sha256` text NOT NULL,
	`size` integer NOT NULL,
	`mime` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`orphan_since` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `file_sha256_unique` ON `file` (`sha256`);--> statement-breakpoint
CREATE TABLE `file_ref` (
	`content_sha1` text NOT NULL,
	`file_id` text NOT NULL,
	PRIMARY KEY(`content_sha1`, `file_id`)
);
--> statement-breakpoint
CREATE INDEX `file_ref_file_idx` ON `file_ref` (`file_id`);--> statement-breakpoint
CREATE TABLE `page` (
	`id` text PRIMARY KEY NOT NULL,
	`parent_id` text,
	`kind` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`slug` text,
	`published` integer DEFAULT false NOT NULL,
	`sort_key` text NOT NULL,
	`latest_rev_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE INDEX `page_parent_idx` ON `page` (`parent_id`,`sort_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `page_parent_slug_unique` ON `page` (`parent_id`,`slug`) WHERE slug is not null and deleted_at is null;--> statement-breakpoint
CREATE TABLE `page_link` (
	`from_page` text NOT NULL,
	`to_page` text NOT NULL,
	PRIMARY KEY(`from_page`, `to_page`)
);
--> statement-breakpoint
CREATE INDEX `page_link_to_idx` ON `page_link` (`to_page`);--> statement-breakpoint
CREATE TABLE `prop_value` (
	`page_id` text NOT NULL,
	`property_id` text NOT NULL,
	`value_json` text NOT NULL,
	`value_text` text,
	`value_num` real,
	PRIMARY KEY(`page_id`, `property_id`)
);
--> statement-breakpoint
CREATE TABLE `relation` (
	`from_page` text NOT NULL,
	`property_id` text NOT NULL,
	`to_page` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`from_page`, `property_id`, `to_page`)
);
--> statement-breakpoint
CREATE INDEX `relation_to_idx` ON `relation` (`to_page`);--> statement-breakpoint
CREATE TABLE `revision` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`parent_rev_id` text,
	`user_id` text NOT NULL,
	`comment` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `revision_page_idx` ON `revision` (`page_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `session_user_id_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `slot` (
	`rev_id` text NOT NULL,
	`role` text NOT NULL,
	`content_sha1` text NOT NULL,
	PRIMARY KEY(`rev_id`, `role`)
);
--> statement-breakpoint
CREATE INDEX `slot_content_idx` ON `slot` (`content_sha1`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);