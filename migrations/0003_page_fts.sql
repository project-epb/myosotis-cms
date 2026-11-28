-- Full-text index over title, body and text property values; maintained by materialize().
-- trigram: CJK text has no word boundaries, so substring matching is what makes search work.
-- LIKE '%q%' uses the index for queries of 3+ characters and falls back to a scan below that.
CREATE VIRTUAL TABLE `page_fts` USING fts5(page_id UNINDEXED, title, body, tokenize = 'trigram');
--> statement-breakpoint
INSERT INTO `page_fts` (page_id, title, body)
SELECT p.id, p.title, c.body FROM `page` p
JOIN `slot` s ON s.rev_id = p.latest_rev_id AND s.role = 'main'
JOIN `content` c ON c.sha1 = s.content_sha1;
