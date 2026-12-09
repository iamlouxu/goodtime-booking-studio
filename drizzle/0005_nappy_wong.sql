ALTER TABLE `shops` ADD `auto_open_enabled` integer DEFAULT 0;--> statement-breakpoint
ALTER TABLE `shops` ADD `auto_open_day` integer;--> statement-breakpoint
ALTER TABLE `shops` ADD `auto_open_last_month` text;