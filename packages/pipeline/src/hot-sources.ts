import { sql } from 'drizzle-orm';
import type { Database } from '@price-radar/database';
import { platformKeySql } from './platform-policy.js';

export interface HotSourceOptions {
  /** A source is hot while one of its offers ranks within this many lowest prices of a comparable group. */
  topK?: number;
  /** Hot sources are due this long after their last complete crawl instead of the normal 12 hours. */
  intervalMs?: number;
  /** Share of a platform's measured 24-hour crawl throughput that hot refreshes may take. */
  capacityShare?: number;
}

export interface HotSourceResult {
  hot: number;
  demoted: number;
  advanced: number;
  platforms: Array<{ platform: string; candidates: number; budget: number; hot: number }>;
}

export function hotSourceOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): Required<HotSourceOptions> & { enabled: boolean } {
  const positive = (value: string | undefined, fallback: number) => {
    const parsed = Number(value);
    return value && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  return {
    enabled: (env.HOT_SOURCE_REFRESH ?? 'true').toLowerCase() !== 'false',
    topK: Math.floor(positive(env.HOT_SOURCE_TOP_K, 3)),
    intervalMs: positive(env.HOT_SOURCE_REFRESH_INTERVAL_MS, 2 * 60 * 60_000),
    capacityShare: Math.min(0.9, positive(env.HOT_SOURCE_CAPACITY_SHARE, 0.5)),
  };
}

/**
 * Marks the sources that currently hold the published lowest prices and pulls
 * their next crawl forward. Groups match the public comparison: product,
 * delivery mode, duration and currency. Only offers a buyer could act on now
 * (purchasable, in stock, verified within 24 hours) take part.
 *
 * Hot refreshes may take at most `capacityShare` of what each platform
 * actually completed in the last 24 hours, so a slow platform's backlog keeps
 * moving: with 20 crawls an hour and a 2-hour interval, at most 20 sources stay
 * hot there. Self-hosted shops are pooled because they share dispatcher slots. The strongest holders win the budget (best rank, then most groups).
 * Failing or backed-off sources are left to their own retry schedule.
 */
export async function prioritizeHotSources(db: Database, options: HotSourceOptions = {}): Promise<HotSourceResult> {
  const topK = Math.max(1, Math.floor(options.topK ?? 3));
  const intervalMs = Math.max(60_000, options.intervalMs ?? 2 * 60 * 60_000);
  const capacityShare = Math.min(0.9, Math.max(0, options.capacityShare ?? 0.5));
  const intervalHours = intervalMs / 3_600_000;
  // Each self-hosted shop is its own request platform, but they all share the
  // dispatcher's slots, so they draw on one pooled budget.
  const platform = sql`case when ${platformKeySql(sql`s.canonical_entry_url`)} like 'host:%' then 'self_hosted'
    else ${platformKeySql(sql`s.canonical_entry_url`)} end`;
  return db.transaction(async tx => {
    const { rows } = await tx.execute<{ id: string; platform: string; candidates: number; budget: number }>(sql`
      with live as (
        select o.source_id, o.canonical_product_id, o.offer_mode, oa.duration_days, o.currency, min(o.price) price
          from offers o
          join publication_channels pc on pc.current_generation_id=o.publish_generation_id and pc.channel='card_prices'
          join canonical_products cp on cp.id=o.canonical_product_id and cp.status='active'
          join offer_matches om on om.raw_offer_snapshot_id=o.latest_raw_snapshot_id
          join offer_attributes oa on oa.offer_match_id=om.id
         where o.availability_state='purchasable' and o.stock_state in ('in_stock','low_stock')
           and (o.stock_count is null or o.stock_count>0)
           and o.offer_verified_at>now()-interval '24 hours' and o.price>0
         group by 1,2,3,4,5
      ), ranked as (
        select source_id, rank() over (
          partition by canonical_product_id, offer_mode, duration_days, currency order by price) price_rank
          from live
      ), holders as (
        select r.source_id, min(r.price_rank) best_rank, count(*) groups
          from ranked r where r.price_rank <= ${topK} group by r.source_id
      ), throughput as (
        select ${platform} platform, count(*) crawls
          from crawl_runs cr join sources s on s.id=cr.source_id
         where cr.complete_snapshot and cr.finished_at>now()-interval '24 hours'
         group by 1
      ), eligible as (
        select s.id, ${platform} platform, h.best_rank, h.groups
          from holders h join sources s on s.id=h.source_id
         where s.enabled and s.health_status='healthy' and s.consecutive_failures=0 and s.collector_kind<>'browser'
      ), budgeted as (
        select e.id, e.platform,
               count(*) over (partition by e.platform)::int candidates,
               floor(coalesce(t.crawls, 0) / 24.0 * ${capacityShare} * ${intervalHours})::int budget,
               row_number() over (partition by e.platform order by e.best_rank, e.groups desc, e.id) slot
          from eligible e left join throughput t on t.platform=e.platform
      ) select id, platform, candidates, budget from budgeted where slot <= budget`);
    const hotIds = rows.map(row => row.id);
    const ids = hotIds.length ? sql`array[${sql.join(hotIds.map(id => sql`${id}::uuid`), sql`,`)}]` : sql`array[]::uuid[]`;
    const demoted = await tx.execute(sql`update sources set refresh_priority=0
      where refresh_priority<>0 and not (id = any(${ids}))`);
    await tx.execute(sql`update sources set refresh_priority=1
      where refresh_priority<>1 and id = any(${ids})`);
    // Scoped refreshes update last_checked_at without moving last_success_at (which tracks
    // full-catalog sweeps). Measuring freshness from the latest healthy check/success keeps
    // scoped hot sources on the 2-hour cadence instead of resetting next_run_at to now() every tick.
    const lastRefresh = sql`greatest(last_success_at, coalesce(last_checked_at, last_success_at))`;
    const advanced = await tx.execute(sql`update sources
      set next_run_at=greatest(now(), ${lastRefresh} + ${intervalMs} * interval '1 millisecond')
      where id = any(${ids}) and last_success_at is not null
        and (next_run_at is null or next_run_at > ${lastRefresh} + ${intervalMs} * interval '1 millisecond')
        and (next_run_at is null or next_run_at > now())`);
    const platforms = new Map<string, { platform: string; candidates: number; budget: number; hot: number }>();
    for (const row of rows) {
      const entry = platforms.get(row.platform) ?? { platform: row.platform, candidates: row.candidates, budget: row.budget, hot: 0 };
      entry.hot += 1;
      platforms.set(row.platform, entry);
    }
    return { hot: hotIds.length, demoted: demoted.rowCount ?? 0, advanced: advanced.rowCount ?? 0, platforms: [...platforms.values()] };
  });
}
