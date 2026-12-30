ALTER TABLE `share_link` ADD `contents` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `share_link` ADD `subpages` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `share_link` ADD `granted_by` text;