ALTER TABLE `page` ADD `content_model` text DEFAULT 'markdown' NOT NULL;--> statement-breakpoint
UPDATE `page` SET `content_model` = 'tsx' WHERE `id` IN (SELECT p.`id` FROM `page` p JOIN `slot` s ON s.`rev_id` = p.`latest_rev_id` AND s.`role` = 'props' JOIN `content` c ON c.`sha1` = s.`content_sha1` WHERE json_extract(c.`body`, '$."sys.contentModel"') = 'tsx');
