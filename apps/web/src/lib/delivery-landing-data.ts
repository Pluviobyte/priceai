import { query } from "./database";
import { createAsyncCache } from "./async-cache";
import { getPublicationPointer, publicationCacheKey } from "./publication-state";
import { DELIVERY_KINDS, LANDING_PRODUCTS, type DeliveryKey, type DeliveryLandingStats } from "./delivery-landing";

interface StatsRow {
  slug: string;
  name: string;
  brand: string;
  offer_mode: string;
  total: number;
  available: number;
  shops: number;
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
// match the table underneath it.
const IN_STOCK = `o.availability_state='purchasable' and o.offer_verified_at>now()-interval '24 hours'
  and o.stock_state in ('in_stock','low_stock','unknown')`;

/** One read covers every landing page: the sitemap, the product page links and the pages share it. */
export async function loadDeliveryLandingStats(generationId: string | null, read: typeof query = query): Promise<DeliveryLandingStatsBySlug> {
  const kinds = Object.values(DELIVERY_KINDS);
  const rows = await read<StatsRow>(`select p.slug,p.display_name name,p.brand,o.offer_mode,count(*)::int total,
      count(*) filter (where ${IN_STOCK})::int available,
      count(distinct o.source_id) filter (where ${IN_STOCK})::int shops,
      percentile_cont(0.25) within group (order by o.price) filter (where ${IN_STOCK} and o.currency='CNY') lower_quartile,
      percentile_cont(0.5) within group (order by o.price) filter (where ${IN_STOCK} and o.currency='CNY') median,
      percentile_cont(0.75) within group (order by o.price) filter (where ${IN_STOCK} and o.currency='CNY') upper_quartile,
      max(o.offer_verified_at) latest
    from offers o join canonical_products p on p.id=o.canonical_product_id
    where o.publish_generation_id=$1 and o.availability_state <> 'quarantined' and p.status='active'
      and p.slug = any($2::text[]) and o.offer_mode = any($3::text[])
    group by p.slug,p.display_name,p.brand,o.offer_mode`, [generationId, Object.keys(LANDING_PRODUCTS), kinds.map(kind => kind.mode)]);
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
      total: row.total, available: row.available, shops: row.shops,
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
