ALTER TABLE `file` ADD `face` text;--> statement-breakpoint
CREATE INDEX `file_unseen_idx` ON `file` (`id`) WHERE face is null and mime like 'image/%';