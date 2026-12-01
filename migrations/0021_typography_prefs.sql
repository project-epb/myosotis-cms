ALTER TABLE `workspace` ADD `font` text DEFAULT 'serif' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspace` ADD `mention_icons` integer DEFAULT true NOT NULL;--> statement-breakpoint
-- The instance-wide reading prefs split: typography goes to every workspace, habits to the instance owner.
UPDATE `workspace` SET
  `font` = coalesce((SELECT json_extract(`value`, '$.font') FROM `setting` WHERE `key` = 'prefs'), 'serif'),
  `mention_icons` = coalesce((SELECT json_type(`value`, '$.mentionIcons') <> 'false' FROM `setting` WHERE `key` = 'prefs'), 1);--> statement-breakpoint
INSERT INTO `setting` (`key`, `value`)
  SELECT 'prefs:' || (SELECT `id` FROM `user` ORDER BY `created_at`, `id` LIMIT 1),
    json_object('treeFollow', json(CASE json_type(`value`, '$.treeFollow') WHEN 'false' THEN 'false' ELSE 'true' END), 'peekMode', coalesce(json_extract(`value`, '$.peekMode'), 'side'))
  FROM `setting` WHERE `key` = 'prefs' AND EXISTS (SELECT 1 FROM `user`);--> statement-breakpoint
DELETE FROM `setting` WHERE `key` = 'prefs';
