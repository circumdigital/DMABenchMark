CREATE TABLE `leaderboard` (
	`id` text PRIMARY KEY NOT NULL,
	`time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`type` text NOT NULL,
	`score` real NOT NULL,
	`name` text NOT NULL,
	`hwid` text NOT NULL,
	CONSTRAINT "valid_score" CHECK("leaderboard"."score" between 0 and 1.7976931348623157e308)
);
--> statement-breakpoint
CREATE INDEX `ranking_idx` ON `leaderboard` (`type`,score desc,`time`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `leaderboard_type_hwid_unique` ON `leaderboard` (`type`,`hwid`);