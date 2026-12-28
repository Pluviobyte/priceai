DROP INDEX IF EXISTS "published_offer_snapshot_generation_rank_idx";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "crawl_runs_created_at_idx" ON "crawl_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "offers_latest_raw_snapshot_idx" ON "offers" USING btree ("latest_raw_snapshot_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "published_offer_snapshots_raw_snapshot_idx" ON "published_offer_snapshots" USING btree ("latest_raw_snapshot_id");