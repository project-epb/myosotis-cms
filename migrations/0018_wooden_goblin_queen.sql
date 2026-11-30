CREATE TABLE `view_owner` (
	`view_id` text PRIMARY KEY NOT NULL,
	`collection_id` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `view_owner_collection_idx` ON `view_owner` (`collection_id`);--> statement-breakpoint
CREATE INDEX `page_live_sort_idx` ON `page` (`sort_key`) WHERE deleted_at is null;--> statement-breakpoint
-- Backfill from each collection's latest views slot (a JSON array of view definitions).
INSERT OR REPLACE INTO `view_owner` (view_id, collection_id)
SELECT json_extract(v.value, '$.id'), p.id FROM `page` p
JOIN `slot` s ON s.rev_id = p.latest_rev_id AND s.role = 'views'
JOIN `content` c ON c.sha1 = s.content_sha1, json_each(c.body) v
WHERE p.kind = 'collection' AND json_extract(v.value, '$.id') IS NOT NULL;
