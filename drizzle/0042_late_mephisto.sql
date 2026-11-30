CREATE TABLE `daily_outstanding_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`snapshot_date` text NOT NULL,
	`customer_key` text NOT NULL,
	`customer_name` text NOT NULL,
	`township` text DEFAULT '' NOT NULL,
	`salesperson` text DEFAULT 'Admin' NOT NULL,
	`route` text DEFAULT '' NOT NULL,
	`opening_balance` integer DEFAULT 0 NOT NULL,
	`sale_vr_amount` integer DEFAULT 0 NOT NULL,
	`payment_amount` integer DEFAULT 0 NOT NULL,
	`adjustment_amount` integer DEFAULT 0 NOT NULL,
	`closing_balance` integer DEFAULT 0 NOT NULL,
	`data_status` text DEFAULT 'complete' NOT NULL,
	`calculated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `daily_outstanding_snapshot_customer_date_unique` ON `daily_outstanding_snapshots` (`snapshot_date`,`customer_key`);--> statement-breakpoint
CREATE INDEX `daily_outstanding_snapshot_date_idx` ON `daily_outstanding_snapshots` (`snapshot_date`);--> statement-breakpoint
CREATE INDEX `daily_outstanding_snapshot_customer_idx` ON `daily_outstanding_snapshots` (`customer_key`,`snapshot_date`);