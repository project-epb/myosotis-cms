-- Hand-written: drizzle wanted to rebuild the table for a new column default (and its copy step read a
-- column the old table lacks). The default does not matter, tokens always get an explicit role.
ALTER TABLE `api_token` ADD `root_id` text;
--> statement-breakpoint
UPDATE `api_token` SET `scope` = 'public_reader' WHERE `scope` = 'cms';
--> statement-breakpoint
UPDATE `api_token` SET `scope` = 'admin' WHERE `scope` = 'agent';
