CREATE TABLE `file_workspace` (
	`file_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	PRIMARY KEY(`file_id`, `workspace_id`)
);
--> statement-breakpoint
CREATE INDEX `file_workspace_ws_idx` ON `file_workspace` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `page_access` (
	`page_id` text NOT NULL,
	`user_id` text NOT NULL,
	`level` integer NOT NULL,
	PRIMARY KEY(`page_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `page_access_user_idx` ON `page_access` (`user_id`,`level`);--> statement-breakpoint
CREATE TABLE `page_grant` (
	`page_id` text NOT NULL,
	`user_id` text NOT NULL,
	`level` integer NOT NULL,
	PRIMARY KEY(`page_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `page_grant_user_idx` ON `page_grant` (`user_id`);--> statement-breakpoint
CREATE TABLE `workspace` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`icon` text,
	`alias` text,
	`site` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_alias_unique` ON `workspace` (`alias`);--> statement-breakpoint
CREATE TABLE `workspace_member` (
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`workspace_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `workspace_member_user_idx` ON `workspace_member` (`user_id`);--> statement-breakpoint
ALTER TABLE `api_token` ADD `user_id` text;--> statement-breakpoint
ALTER TABLE `api_token` ADD `workspace_id` text;--> statement-breakpoint
ALTER TABLE `api_token` ADD `cap` text;--> statement-breakpoint
ALTER TABLE `api_token` ADD `page_id` text;--> statement-breakpoint
ALTER TABLE `page` ADD `workspace_id` text;--> statement-breakpoint
ALTER TABLE `page` ADD `created_by` text;--> statement-breakpoint
ALTER TABLE `page` ADD `member_access` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `page` ADD `is_public` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `page_slug` ADD `workspace_id` text;--> statement-breakpoint
-- Everything so far becomes one default workspace owned by the first account (spec: 2026-12-01-workspaces).
-- Its alias and site settings come from the oldest aliased top-level page (whose site home defaulted to
-- itself, so that becomes explicit), else from any top-level page with sys.site.
INSERT INTO `workspace` (id, name, icon, alias, site, created_at)
SELECT '01M8RKZ3E3E8PYEWN95A1C41W9',
  coalesce((SELECT json_extract(value, '$') FROM `setting` WHERE key = 'name'), 'SILI cms'),
  NULL,
  (SELECT alias FROM `workspace_alias` ORDER BY created_at LIMIT 1),
  coalesce(
    (SELECT json_set(coalesce(v.value_json, '{}'), '$.home', coalesce(json_extract(v.value_json, '$.home'), a.root_id))
      FROM (SELECT root_id FROM `workspace_alias` ORDER BY created_at LIMIT 1) a
      LEFT JOIN `prop_value` v ON v.page_id = a.root_id AND v.property_id = 'sys.site'),
    (SELECT v.value_json FROM `prop_value` v JOIN `page` p ON p.id = v.page_id WHERE v.property_id = 'sys.site' AND p.parent_id IS NULL ORDER BY p.sort_key LIMIT 1),
    '{}'),
  cast(unixepoch('subsecond') * 1000 as integer)
WHERE EXISTS (SELECT 1 FROM `user`);
--> statement-breakpoint
INSERT INTO `workspace_member` (workspace_id, user_id, role, created_at)
SELECT '01M8RKZ3E3E8PYEWN95A1C41W9', id, 'owner', cast(unixepoch('subsecond') * 1000 as integer) FROM `user` ORDER BY created_at LIMIT 1;
--> statement-breakpoint
-- Effective visibility maps to (member default access, public): private 0/no, workspace 1/no, workspace_edit 2/no, public 2/yes.
UPDATE `page` SET
  workspace_id = '01M8RKZ3E3E8PYEWN95A1C41W9',
  created_by = (SELECT id FROM `user` ORDER BY created_at LIMIT 1),
  member_access = CASE visibility WHEN 'workspace' THEN 1 WHEN 'workspace_edit' THEN 2 WHEN 'public' THEN 2 ELSE 0 END,
  is_public = (visibility = 'public');
--> statement-breakpoint
-- The owner created every page, so their personal access is full everywhere.
INSERT INTO `page_access` (page_id, user_id, level) SELECT id, created_by, 3 FROM `page` WHERE created_by IS NOT NULL;
--> statement-breakpoint
INSERT INTO `file_workspace` (file_id, workspace_id) SELECT id, '01M8RKZ3E3E8PYEWN95A1C41W9' FROM `file` WHERE EXISTS (SELECT 1 FROM `workspace`);
--> statement-breakpoint
-- Slugs of the merged top-level pages now share one namespace; a duplicate fails the unique index below on purpose.
UPDATE `page_slug` SET workspace_id = '01M8RKZ3E3E8PYEWN95A1C41W9';
--> statement-breakpoint
CREATE UNIQUE INDEX `page_slug_merge_check` ON `page_slug` (`workspace_id`, `slug`);
--> statement-breakpoint
DROP INDEX `page_slug_merge_check`;
--> statement-breakpoint
-- Tokens keep their secret; the old root binding becomes the connected page.
UPDATE `api_token` SET
  user_id = (SELECT id FROM `user` ORDER BY created_at LIMIT 1),
  workspace_id = '01M8RKZ3E3E8PYEWN95A1C41W9',
  cap = CASE scope WHEN 'reader' THEN 'view' WHEN 'editor' THEN 'edit' WHEN 'admin' THEN 'full' ELSE 'public' END,
  page_id = root_id;
