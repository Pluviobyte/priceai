import { regionDisplayName } from "@price-radar/price-channels/storefront-catalog";
import { createAsyncCache } from "./async-cache";
import { loadDeliveryLandingStats, landingStatsKey, type DeliveryLandingStatsBySlug } from "./delivery-landing-data";
import { summarizeOfficialRegions } from "./official-region-summary";
import { getPublicationPointer, publicationCacheKey } from "./publication-state";
import { getCachedOfficialSubscriptionPrices, isFreshOfficialSubscriptionPrice, type OfficialSubscriptionPrice } from "./public-pricing";
import type { BrandHub, HubTierFacts } from "./brand-hub";

const globalForHubCache = globalThis as typeof globalThis & {
  priceRadarBrandHubStatsCache?: ReturnType<typeof createAsyncCache<string, DeliveryLandingStatsBySlug>>;
};
// Keyed by the publication revision and the brand, like the landing pages: an entry cannot outlive its data.
const statsCache = globalForHubCache.priceRadarBrandHubStatsCache
  ?? createAsyncCache<string, DeliveryLandingStatsBySlug>({ ttlMs: 5 * 60_000, maxEntries: 8, maxPending: 4 });
globalForHubCache.priceRadarBrandHubStatsCache = statsCache;

async function getHubDeliveryStats(hub: BrandHub): Promise<DeliveryLandingStatsBySlug> {
  const pointer = await getPublicationPointer();
  const generationId = pointer?.generation_id ?? null;
  return statsCache.get(`${hub.key}:${publicationCacheKey(pointer)}`,
    () => loadDeliveryLandingStats(generationId, undefined, hub.tiers.map(tier => tier.slug)));
}

function usdLabel(amount: string): string {
  const value = Number(amount);
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** The official side of one tier: the US site's list price and the cheapest comparable region. */
export function officialFacts(rows: readonly OfficialSubscriptionPrice[], now = Date.now()): Pick<HubTierFacts, "usPrice" | "usCny" | "lowest"> {
  const summary = summarizeOfficialRegions(rows, now);
  const usWeb = summary?.baseline?.channel === "web" ? summary.baseline
    // Without a comparison the US site's own quote is still a fact worth showing, if it is current.
    : rows.find(row => row.countryCode === "US" && row.channel === "web" && row.priceKind === "exact" && row.amount !== null && row.currency === "USD"
      && isFreshOfficialSubscriptionPrice(row, now)) ?? null;
  const lowest = summary && summary.lowest.countryCode !== "US"
    ? { region: regionDisplayName(summary.lowest.countryCode), cny: Number(summary.lowest.cnyEstimate), viaStore: summary.lowest.channel !== "web" }
    : null;
  return {
    usPrice: usWeb?.amount && usWeb.currency === "USD" ? usdLabel(usWeb.amount) : null,
    usCny: usWeb?.cnyEstimate ? Number(usWeb.cnyEstimate) : null,
    lowest,
  };
}

/**
 * Everything the hub shows for each tier. Either half may fail on its own: official prices
 * without shop figures, or the reverse, still make a page. Returns null only when both fail.
 */
export async function getBrandHubFacts(hub: BrandHub): Promise<ReadonlyMap<string, HubTierFacts> | null> {
  const [official, stats] = await Promise.all([
    getCachedOfficialSubscriptionPrices().catch((error: unknown) => { console.error("brand_hub_official_failed", error); return null; }),
    getHubDeliveryStats(hub).catch((error: unknown) => { console.error("brand_hub_stats_failed", error); return null; }),
  ]);
  if (!official && !stats) return null;
  const facts = new Map<string, HubTierFacts>();
  for (const tier of hub.tiers) {
    const rows = (official ?? []).filter(row => row.vendor.toLowerCase() === tier.official.vendor && row.planCode === tier.official.planCode);
    facts.set(tier.slug, {
      ...officialFacts(rows),
      recharge: stats?.get(landingStatsKey(tier.slug, "recharge")) ?? null,
      account: stats?.get(landingStatsKey(tier.slug, "account")) ?? null,
    });
  }
  return facts;
}
