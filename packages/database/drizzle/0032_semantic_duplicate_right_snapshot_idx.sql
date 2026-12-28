CREATE INDEX IF NOT EXISTS "semantic_duplicate_candidates_right_snapshot_idx" ON "semantic_duplicate_candidates" USING btree ("right_snapshot_id");
