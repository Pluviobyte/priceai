import { sql } from "drizzle-orm";
import type { Database } from "@price-radar/database";

export interface RawSnapshotRetentionOptions {
  /** Keep all raw snapshots from crawl runs newer than this many days. Default 7, min 2. */
  retainDays?: number;
  /** Maximum raw_offer_snapshots rows deleted in one call. Default 10_000. */
  maxRows?: number;
  /** Rows deleted per individual DELETE statement to bound locks and WAL bursts. Default 1_000. */
  batchSize?: number;
}

export interface RawSnapshotRetentionResult {
  deletedRows: number;
  batches: number;
  moreRemaining: boolean;
}

export function normalizeRawRetentionOptions(options: RawSnapshotRetentionOptions = {}) {
  const retainDays = Math.max(2, Math.floor(options.retainDays ?? 7));
  const maxRows = Math.min(100_000, Math.max(100, Math.floor(options.maxRows ?? 10_000)));
  const batchSize = Math.min(maxRows, Math.max(100, Math.floor(options.batchSize ?? 1_000)));
  return { retainDays, maxRows, batchSize };
}

/**
 * Safely deletes unreferenced historical `raw_offer_snapshots` rows in small bounded batches.
 *
 * Protected rows are NEVER deleted:
 * - any snapshot belonging to a crawl run newer than `retainDays`
 * - any snapshot belonging to a source's `latest_complete_run_id`
 * - any snapshot referenced by `offers.latest_raw_snapshot_id`
 * - any snapshot referenced by `published_offer_snapshots.latest_raw_snapshot_id`
 *
 * Deleting a row from `raw_offer_snapshots` automatically cascades to `offer_matches`,
 * `offer_attributes`, `offer_anomalies`, `llm_extraction_candidates`, and
 * `semantic_duplicate_candidates`. Requires indexes on `offers(latest_raw_snapshot_id)`,
 * `published_offer_snapshots(latest_raw_snapshot_id)`, and `crawl_runs(created_at)`
 * (migration 0031) so every FK check and NOT EXISTS probe stays index-backed.
 */
export async function pruneExpiredRawSnapshots(
  db: Database,
  options: RawSnapshotRetentionOptions = {},
): Promise<RawSnapshotRetentionResult> {
  const { retainDays, maxRows, batchSize } = normalizeRawRetentionOptions(options);
  let deletedRows = 0;
  let batches = 0;
  let moreRemaining = false;

  while (deletedRows < maxRows) {
    const limit = Math.min(batchSize, maxRows - deletedRows);
    const result = await db.execute<{ deleted: number }>(sql`
      with candidates as (
        select r.id
        from crawl_runs cr
        join raw_offer_snapshots r on r.crawl_run_id = cr.id
        where cr.created_at < now() - make_interval(days => ${retainDays})
          and not exists (
            select 1 from sources s where s.latest_complete_run_id = cr.id
          )
          and not exists (
            select 1 from offers o where o.latest_raw_snapshot_id = r.id
          )
          and not exists (
            select 1 from published_offer_snapshots p where p.latest_raw_snapshot_id = r.id
          )
        order by cr.created_at asc
        limit ${limit}
      ),
      removed as (
        delete from raw_offer_snapshots r
        using candidates c
        where r.id = c.id
        returning r.id
      )
      select count(*)::int as deleted from removed
    `);
    const deleted = Number(result.rows[0]?.deleted ?? 0);
    batches += 1;
    deletedRows += deleted;
    if (deleted < limit) {
      moreRemaining = false;
      break;
    }
    moreRemaining = true;
  }

  return { deletedRows, batches, moreRemaining };
}
