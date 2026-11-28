ALTER TABLE `api_token` ADD `scope` text DEFAULT 'cms' NOT NULL;--> statement-breakpoint
ALTER TABLE `revision` ADD `source` text DEFAULT 'web' NOT NULL;