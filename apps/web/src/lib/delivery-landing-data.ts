import { query } from "./database";
import { createAsyncCache } from "./async-cache";
import { getPublicationPointer, publicationCacheKey } from "./publication-state";
import { COMPARABLE_DAYS, DELIVERY_KINDS, LANDING_PRODUCTS, LIMITED_OFFER_PATTERN, type DeliveryKey, type DeliveryLandingStats } from "./delivery-landing";

interface StatsRow {
  slug: string;
  name: string;
  brand: string;
  offer_mode: string;
  total: number;
  available: number;
  shops: number;
  compared: number;
  lower_quartile: string | null;
  median: string | null;
  upper_quartile: string | null;
  latest: Date | null;
}

/** One landing page: which product and delivery mode it is, and what the current publication holds for it. */
export interface DeliveryLandingEntry extends DeliveryLandingStats {
  slug: string;
  key: DeliveryKey;
  name: string;
  brand: string;
}

export type DeliveryLandingStatsBySlug = ReadonlyMap<string, DeliveryLandingEntry>;

export function landingStatsKey(slug: string, key: DeliveryKey): string {
  return `${slug}/${key}`;
}

// "In stock" here is the product page's default filter, so the counts on a landing page
// match the table underneath it. The joins are the listing's too.
const IN_STOCK = `o.availability_state='purchasable' and o.offer_verified_at>now()-interval '24 hours'
  and o.stock_state in ('in_stock','low_stock','unknown')`;

/**
 * One read covers every landing page: the sitemap, the product page links and the pages share it.
 * A brand hub reads the same figures for its own tiers, some of which have no landing page.
 */
export async function loadDeliveryLandingStats(generationId: string | null, read: typeof query = query,
  slugs: readonly string[] = Object.keys(LANDING_PRODUCTS)): Promise<DeliveryLandingStatsBySlug> {
  const kinds = Object.values(DELIVERY_KINDS);
  const rows = await read<StatsRow>(`with listed as (
      select p.slug,p.display_name name,p.brand,o.offer_mode,o.price,o.currency,o.source_id,o.offer_verified_at,
             (${IN_STOCK}) in_stock,oa.duration_days,btrim(ros.raw_title) title
        from offers o
        join canonical_products p on p.id=o.canonical_product_id
        join raw_offer_snapshots ros on ros.id=o.latest_raw_snapshot_id
        join offer_matches om on om.raw_offer_snapshot_id=ros.id
        left join offer_attributes oa on oa.offer_match_id=om.id
       where o.publish_generation_id=$1 and o.availability_state <> 'quarantined' and p.status='active'
         and p.slug = any($2::text[]) and o.offer_mode = any($3::text[])),
    counted as (
      select slug,name,brand,offer_mode,count(*)::int total,count(*) filter (where in_stock)::int available,
             count(distinct source_id) filter (where in_stock)::int shops,max(offer_verified_at) latest
        from listed group by slug,name,brand,offer_mode),
    -- Shops resell one upstream listing under the same title and price; it is one price, not fifty.
    comparable as (
      select distinct slug,offer_mode,title,price from listed
       where in_stock and currency='CNY' and duration_days between $4 and $5 and title !~* $6),
    priced as (
      select slug,offer_mode,count(*)::int compared,
             percentile_cont(0.25) within group (order by price) lower_quartile,
             percentile_cont(0.5) within group (order by price) median,
             percentile_cont(0.75) within group (order by price) upper_quartile
        from comparable group by slug,offer_mode)
    select counted.*,coalesce(priced.compared,0) compared,priced.lower_quartile,priced.median,priced.upper_quartile
      from counted left join priced using (slug,offer_mode)`,
    [generationId, slugs, kinds.map(kind => kind.mode), COMPARABLE_DAYS[0], COMPARABLE_DAYS[1], LIMITED_OFFER_PATTERN]);
  const number = (value: string | null) => {
    const parsed = value === null ? Number.NaN : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const stats = new Map<string, DeliveryLandingEntry>();
  for (const row of rows) {
    const kind = kinds.find(candidate => candidate.mode === row.offer_mode);
    if (!kind) continue;
    stats.set(landingStatsKey(row.slug, kind.key), {
      slug: row.slug, key: kind.key, name: row.name, brand: row.brand,
      total: row.total, available: row.available, shops: row.shops, compared: row.compared,
      lowerQuartile: number(row.lower_quartile), median: number(row.median), upperQuartile: number(row.upper_quartile),
      latest: row.latest,
    });
  }
  return stats;
}

const globalForLandingCache = globalThis as typeof globalThis & {
  priceRadarDeliveryLandingCache?: ReturnType<typeof createAsyncCache<string, DeliveryLandingStatsBySlug>>;
};
// Keyed by the publication revision, like the product listing: an entry cannot outlive its data.
const landingCache = globalForLandingCache.priceRadarDeliveryLandingCache
  ?? createAsyncCache<string, DeliveryLandingStatsBySlug>({ ttlMs: 5 * 60_000, maxEntries: 2, maxPending: 2 });
globalForLandingCache.priceRadarDeliveryLandingCache = landingCache;

export async function getDeliveryLandingStats(): Promise<DeliveryLandingStatsBySlug> {
  const pointer = await getPublicationPointer();
  const generationId = pointer?.generation_id ?? null;
  return landingCache.get(publicationCacheKey(pointer), () => loadDeliveryLandingStats(generationId));
}
