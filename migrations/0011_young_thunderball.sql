ALTER TABLE `page` DROP COLUMN `published`;
--> statement-breakpoint
DELETE FROM `prop_value` WHERE `property_id` = 'sys.published';
