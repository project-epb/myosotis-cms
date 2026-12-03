DROP INDEX `page_live_sort_idx`;--> statement-breakpoint
CREATE INDEX `page_live_parent_idx` ON `page` (`parent_id`,`sort_key`) WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX `page_recent_idx` ON `page` (`workspace_id`,`updated_at`) WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX `page_collection_idx` ON `page` (`workspace_id`) WHERE kind = 'collection' and deleted_at is null;