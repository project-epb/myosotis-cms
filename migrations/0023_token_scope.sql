ALTER TABLE `api_token` ADD `workspace_ids` text;--> statement-breakpoint
-- Tokens keep reaching what they reached: an unconnected token its one workspace; a connected one stays on its page.
UPDATE `api_token` SET `workspace_ids` = json_array(`workspace_id`) WHERE `page_id` IS NULL AND `workspace_id` IS NOT NULL;--> statement-breakpoint
ALTER TABLE `api_token` DROP COLUMN `workspace_id`;
