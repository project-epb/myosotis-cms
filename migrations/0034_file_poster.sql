ALTER TABLE `file` ADD `poster` integer;--> statement-breakpoint
CREATE INDEX `file_no_poster_idx` ON `file` (`id`) WHERE poster is null and mime like 'video/%';