ALTER TABLE `page` ADD `visibility` text DEFAULT 'private' NOT NULL;--> statement-breakpoint
UPDATE `page` SET `visibility` = 'public' WHERE `published` = 1;
