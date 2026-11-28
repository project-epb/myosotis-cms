CREATE TABLE `page_slug` (
	`root_id` text NOT NULL,
	`slug` text NOT NULL,
	`page_id` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`root_id`, `slug`)
);
--> statement-breakpoint
CREATE INDEX `page_slug_page_idx` ON `page_slug` (`page_id`);--> statement-breakpoint
DROP INDEX `page_parent_slug_unique`;