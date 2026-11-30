ALTER TABLE `exam_cycles` ADD `price_junior_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `exam_cycles` ADD `price_senior_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `exam_question_pool` ADD `source_sheet` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `exam_question_pool` ADD `eligible_levels_json` text DEFAULT '[]' NOT NULL;