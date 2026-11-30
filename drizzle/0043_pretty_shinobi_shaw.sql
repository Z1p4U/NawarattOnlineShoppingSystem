CREATE TABLE `exam_emergency_unlocks` (
	`id` text PRIMARY KEY NOT NULL,
	`cycle_id` text NOT NULL,
	`admin_email` text NOT NULL,
	`admin_name` text NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`sections_json` text DEFAULT '[]' NOT NULL,
	`expires_at` text NOT NULL,
	`closed_at` text DEFAULT '' NOT NULL,
	`closed_by` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `exam_emergency_unlocks_cycle_status_idx` ON `exam_emergency_unlocks` (`cycle_id`,`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `exam_emergency_unlocks_admin_idx` ON `exam_emergency_unlocks` (`admin_email`,`created_at`);