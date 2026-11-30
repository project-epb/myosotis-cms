ALTER TABLE `page` ADD `body_len` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE `page` SET `body_len` = coalesce((SELECT length(CAST(trim(c.body, ' ' || char(9, 10, 13)) AS BLOB)) FROM `slot` s JOIN `content` c ON c.sha1 = s.content_sha1 WHERE s.rev_id = `page`.latest_rev_id AND s.role = 'main'), 0);
