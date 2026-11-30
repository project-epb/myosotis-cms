ALTER TABLE `page` ADD `fts_rowid` integer;--> statement-breakpoint
-- Give every page a fixed page_fts rowid and move its index row there, so later writes go by rowid.
UPDATE `page` SET `fts_rowid` = rowid;
--> statement-breakpoint
CREATE TABLE `_fts_move` (r integer, page_id text, title text, body text);
--> statement-breakpoint
INSERT INTO `_fts_move` SELECT p.fts_rowid, f.page_id, f.title, f.body FROM `page_fts` f JOIN `page` p ON p.id = f.page_id;
--> statement-breakpoint
DELETE FROM `page_fts`;
--> statement-breakpoint
INSERT INTO `page_fts` (rowid, page_id, title, body) SELECT r, page_id, title, body FROM `_fts_move`;
--> statement-breakpoint
DROP TABLE `_fts_move`;
--> statement-breakpoint
INSERT INTO `meta` (key, value) VALUES ('fts_seq', (SELECT coalesce(max(fts_rowid), 0) FROM `page`))
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
