CREATE TABLE `log` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`page_id` text NOT NULL,
	`title` text NOT NULL,
	`action` text NOT NULL,
	`user_id` text NOT NULL,
	`source` text DEFAULT 'web' NOT NULL,
	`rev_id` text,
	`delta` integer,
	`comment` text DEFAULT '' NOT NULL,
	`detail` text,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `log_recent_idx` ON `log` (`workspace_id`,`at`,`id`);--> statement-breakpoint
-- Creations, edits and rollbacks so far, from the revisions; moves, deletions and access changes were never recorded.
INSERT INTO `log` (`id`, `workspace_id`, `page_id`, `title`, `action`, `user_id`, `source`, `rev_id`, `delta`, `comment`, `at`)
SELECT r.id, p.workspace_id, r.page_id, p.title,
  CASE WHEN r.parent_rev_id IS NULL THEN 'create' WHEN r.source = 'rollback' THEN 'rollback' ELSE 'edit' END,
  r.user_id, r.source, r.id, coalesce(length(c.body), 0) - coalesce(length(pc.body), 0), r.comment, r.updated_at
FROM revision r
JOIN page p ON p.id = r.page_id
LEFT JOIN slot s ON s.rev_id = r.id AND s.role = 'main'
LEFT JOIN content c ON c.sha1 = s.content_sha1
LEFT JOIN slot ps ON ps.rev_id = r.parent_rev_id AND ps.role = 'main'
LEFT JOIN content pc ON pc.sha1 = ps.content_sha1;
