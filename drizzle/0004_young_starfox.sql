CREATE TABLE `service_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `services` ADD `category_id` text;--> statement-breakpoint
ALTER TABLE `services` ADD `price` integer;--> statement-breakpoint
ALTER TABLE `shops` ADD `open_days` text;--> statement-breakpoint
ALTER TABLE `shops` ADD `open_time` text;--> statement-breakpoint
ALTER TABLE `shops` ADD `close_time` text;--> statement-breakpoint
ALTER TABLE `shops` ADD `slot_interval` integer;