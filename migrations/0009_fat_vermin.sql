CREATE TABLE `share_link` (
	`token` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `share_link_page_idx` ON `share_link` (`page_id`);