CREATE TABLE `code_approval` (
	`page_id` text PRIMARY KEY NOT NULL,
	`content_sha1` text NOT NULL,
	`approved_by` text NOT NULL,
	`approved_at` integer NOT NULL
);
