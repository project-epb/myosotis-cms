ALTER TABLE `page` ADD `icon` text;--> statement-breakpoint
UPDATE `page` SET `icon` = (SELECT json_extract(`value_json`, '$') FROM `prop_value` WHERE `prop_value`.`page_id` = `page`.`id` AND `prop_value`.`property_id` = 'sys.icon');
