import { officialPriceHref } from "./official-subscription-links";
import type { OfferMode } from "@price-radar/schema";

import { createAsyncCache, createStaleWhileRevalidate, type AsyncCache, type StaleWhileRevalidate } from "./async-cache";
import { query } from "./database";
import { getPublicMarketChanges } from "./public-catalog";
import { getPublicationPointer, publicationCacheKey } from "./publication-state";
import { compareCollectedSubscriptionPrices, getCachedOfficialSubscriptionPrices, isFreshOfficialSubscriptionPrice, hasCurrentCnyEstimate, selectRecentOfficialSiteReference, type OfficialSubscriptionPrice } from "./public-pricing";

/** 把 10 种 offerMode 归成 4 类“账号最后归谁”，这是首页解释差价用的口径。 */
export type DeliveryFamily = "official" | "own-account" | "handed-over" | "usage-only";

export const DELIVERY_FAMILY_OF: Record<OfferMode, DeliveryFamily> = {
  recharge: "own-account",
  team_seat: "own-account",
  finished_account: "handed-over",
  redeem_code: "handed-over",
  shared_account: "usage-only",
  web_mirror: "usage-only",
  reverse_proxy: "usage-only",
  api_credit: "usage-only",
  short_term: "handed-over",
  unknown: "handed-over",
};

export const OFFER_MODE_LABEL: Record<OfferMode, string> = {
  recharge: "代充",
  finished_account: "成品账号",
  redeem_code: "兑换码",
  team_seat: "团队席位",
  shared_account: "共享账号",
  web_mirror: "网页镜像",
  reverse_proxy: "反代",
  api_credit: "API 额度",
  short_term: "短期商品",
  unknown: "待确认",
};

export interface BaselineRow {
  slug: string;
  name: string;
  /** 用于顶部品牌筛选，取 canonical_products.brand。 */
  brand: string;
  /** model-icons 里的 key，取不到时为 null。 */
  icon: string | null;
  /** 规格摘要，例如「1 个月」。同规格才可比。 */
  spec: string;
  /**
   * resource：没有官方订阅价的资源类商品（如 Gmail 账号）。这类报价把临时、短效、成品号混在一起，
   * 采集结果里也没有能区分规格的字段，所以只给价格区间，不评出「最低价」，也不和官方价对照。
   */
  kind?: "subscription" | "resource";
  /** 官方价，折人民币。区间价不进入这里，只认精确价。 */
  official: { cny: number; note: string; evidenceUrl: string; detailUrl: string } | null;
  /** 已收录同套餐、同周期的官方地区/渠道最低价。 */
  officialFloor?: { cny: number; note: string; evidenceUrl: string; detailUrl: string } | null;
  /**
   * 当前可买最低代充价：24 小时内验证过、有货、30 天，充值到买家自己的账号。
   * 只有它与官方价同为「自己的账号、一个月」，所以只拿它算折扣。
   */
  lowest: {
    cny: number;
    mode: OfferMode;
    merchantName: string | null;
    warrantyNote: string;
  } | null;
  /** 成品账号与兑换码的最低价：账号由别人建好交付，权益和风险不同，单独列出，不参与折扣。 */
  handedOver?: { cny: number; mode: OfferMode; merchantName: string | null; verifiedAt: string } | null;
  /** 代充报价的价格带，用于分布条。 */
  band: { minCny: number; maxCny: number } | null;
  offerCount: number;
  inStockMerchantCount: number;
  verifiedAt: string | null;
}

export interface ChangeRow {
  productSlug: string;
  productName: string;
  merchantName: string;
  kind: "price-down" | "price-up" | "restock" | "sold-out";
  before: string;
  after: string;
  delta: string;
  observedAt: string;
}

export interface HomeSnapshot {
  baseline: BaselineRow[];
  changes: ChangeRow[];
  coverage: { verifiedOfferCount: number; activeSourceCount: number; officialVendorCount: number; publishedAt: string | null };
  /** 占位数据时为 true，页面据此收起所有具体数字，避免把示例价当成事实展示。 */
  placeholder: boolean;
  warnings?: string[];
}

const PLACEHOLDER: HomeSnapshot = {
  baseline: [
    { slug: "chatgpt-plus", name: "ChatGPT Plus", brand: "OpenAI", icon: "openai", spec: "1 个月", official: null, lowest: null, band: null, offerCount: 0, inStockMerchantCount: 0, verifiedAt: null },
    { slug: "chatgpt-pro-5x", name: "ChatGPT Pro 5x", brand: "OpenAI", icon: "openai", spec: "1 个月", official: null, lowest: null, band: null, offerCount: 0, inStockMerchantCount: 0, verifiedAt: null },
    { slug: "chatgpt-pro-20x", name: "ChatGPT Pro 20x", brand: "OpenAI", icon: "openai", spec: "1 个月", official: null, lowest: null, band: null, offerCount: 0, inStockMerchantCount: 0, verifiedAt: null },
    { slug: "claude-pro", name: "Claude Pro", brand: "Anthropic", icon: "claude", spec: "1 个月", official: null, lowest: null, band: null, offerCount: 0, inStockMerchantCount: 0, verifiedAt: null },
    { slug: "claude-max-5x", name: "Claude Max 5x", brand: "Anthropic", icon: "claude", spec: "1 个月", official: null, lowest: null, band: null, offerCount: 0, inStockMerchantCount: 0, verifiedAt: null },
    { slug: "claude-max-20x", name: "Claude Ultra", brand: "Anthropic", icon: "claude", spec: "1 个月", official: null, lowest: null, band: null, offerCount: 0, inStockMerchantCount: 0, verifiedAt: null },
    { slug: "gemini-pro", name: "Google AI Pro", brand: "Google", icon: "gemini", spec: "1 个月", official: null, lowest: null, band: null, offerCount: 0, inStockMerchantCount: 0, verifiedAt: null },
    { slug: "supergrok", name: "Grok Premium", brand: "xAI", icon: "grok", spec: "1 个月", official: null, lowest: null, band: null, offerCount: 0, inStockMerchantCount: 0, verifiedAt: null },
    { slug: "resource-gmail", name: "Gmail", brand: "Google", icon: "gmail", spec: "邮箱账号", kind: "resource", official: null, lowest: null, band: null, offerCount: 0, inStockMerchantCount: 0, verifiedAt: null },
  ],
  changes: [],
  coverage: { verifiedOfferCount: 0, activeSourceCount: 0, officialVendorCount: 0, publishedAt: null },
  placeholder: true,
};


const PLAN_CODES: Record<string, string> = {
  "chatgpt-plus": "chatgpt-plus-monthly", "chatgpt-pro-5x": "chatgpt-pro-5x-monthly", "chatgpt-pro-20x": "chatgpt-pro-20x-monthly",
  "claude-pro": "claude-pro-monthly", "claude-max-5x": "claude-max-5x-monthly", "claude-max-20x": "claude-max-20x-monthly",
  "gemini-pro": "google-ai-pro-monthly", supergrok: "supergrok-monthly",
};
const RESOURCE_SLUGS = PLACEHOLDER.baseline.filter(row => row.kind === "resource").map(row => row.slug);
export interface HomeOffer {
  id: string; slug: string; price: string; currency: string; mode: OfferMode;
  merchant_id: string; merchant_name: string; warranty_type: string; verified_at: Date;
}

interface HomeCoverage {
  verified_offer_count: string;
  active_source_count: string;
  published_at: Date | null;
}

export function buildHomeBaseline(prices: OfficialSubscriptionPrice[], offers: HomeOffer[]): BaselineRow[] {
  return PLACEHOLDER.baseline.map(base => {
    const officialPrices = prices.filter(p => p.planCode === PLAN_CODES[base.slug] && p.billingPeriod === "month"
      && ["web", "app_store", "google_play"].includes(p.channel) && p.priceKind === "exact"
      && p.amount !== null && Number.isFinite(Number(p.amount)) && Number(p.amount) > 0
      && isFreshOfficialSubscriptionPrice(p) && hasCurrentCnyEstimate(p));
    const reference = officialPrices.filter(p => p.channel === "web" && p.countryCode === "US")
      .sort((a,b) => b.verifiedAt.getTime() - a.verifiedAt.getTime())[0]
      // A blocked source (x.ai) keeps its last reading here, dated; the floor stays current-only.
      ?? selectRecentOfficialSiteReference(prices.filter(p => p.planCode === PLAN_CODES[base.slug] && p.billingPeriod === "month"
        && Number(p.amount) > 0 && hasCurrentCnyEstimate(p))) ?? undefined;
    // At one currency and amount the official site outranks an app store, whichever was swept last.
    const floor = [...officialPrices].sort((a,b) => compareCollectedSubscriptionPrices(a,b)
      || b.verifiedAt.getTime() - a.verifiedAt.getTime() || a.id.localeCompare(b.id))[0];
    const officialQuote = (price: OfficialSubscriptionPrice | undefined) => {
      if (!price) return null;
      let region = price.countryCode;
      try { region = new Intl.DisplayNames(["zh-CN"], { type: "region" }).of(region) ?? region; } catch { /* Preserve unknown region codes. */ }
      const channel = ({ web: "官网", app_store: "App Store", google_play: "Google Play" } as Record<string, string>)[price.channel];
      return { cny: Number(price.cnyEstimate), detailUrl: officialPriceHref(price), evidenceUrl: price.evidenceUrl,
        note: `${region} ${channel} ${price.currency} ${Number(price.amount)}/月 · ${price.verifiedAt.toLocaleDateString("zh-CN", {timeZone:"Asia/Shanghai"})}核验` };
    };
    const eligible = offers.filter(o => o.slug === base.slug && o.currency === "CNY" && Number(o.price) > 0 && Number.isFinite(Number(o.price)))
      .sort((a,b) => Number(a.price)-Number(b.price) || b.verified_at.getTime()-a.verified_at.getTime() || a.id.localeCompare(b.id));
    if (base.kind === "resource") return { ...base,
      band: eligible.length ? { minCny: Number(eligible[0]!.price), maxCny: Number(eligible.at(-1)!.price) } : null,
      offerCount: eligible.length, inStockMerchantCount: new Set(eligible.map(o=>o.merchant_id)).size,
      verifiedAt: eligible.length ? new Date(Math.max(...eligible.map(o=>o.verified_at.getTime()))).toISOString() : null,
    };
    // Only an own-account recharge is the same thing the official price buys; a finished
    // account or code is someone else's account and is listed beside it, never ranked against it.
    const sameMode = eligible.filter(o => DELIVERY_FAMILY_OF[o.mode] === "own-account");
    const lowest = sameMode[0];
    const handedOver = eligible.find(o => DELIVERY_FAMILY_OF[o.mode] === "handed-over");
    return { ...base,
      official: officialQuote(reference),
      officialFloor: officialQuote(floor),
      lowest: lowest ? { cny: Number(lowest.price), mode: lowest.mode, merchantName: lowest.merchant_name, warrantyNote: ["none","unknown"].includes(lowest.warranty_type) ? "质保未确认" : "商家标注质保，购买前复核" } : null,
      handedOver: handedOver ? { cny: Number(handedOver.price), mode: handedOver.mode, merchantName: handedOver.merchant_name, verifiedAt: handedOver.verified_at.toISOString() } : null,
      band: sameMode.length ? { minCny: Number(lowest!.price), maxCny: Math.max(...sameMode.map(o=>Number(o.price))) } : null,
      offerCount: sameMode.length, inStockMerchantCount: new Set(sameMode.map(o=>o.merchant_id)).size,
      verifiedAt: lowest?.verified_at.toISOString() ?? null,
    };
  });
}

const globalForHomeCache = globalThis as typeof globalThis & {
  priceRadarHomeCache?: ReturnType<typeof createAsyncCache<string, HomeSnapshot>>;
  priceRadarHomeStale?: StaleWhileRevalidate<string, HomeSnapshot>;
  priceRadarMarketChangesCache?: ReturnType<typeof createAsyncCache<string, Awaited<ReturnType<typeof getPublicMarketChanges>>>>;
};
const completeSnapshot = (snapshot: HomeSnapshot) => !snapshot.placeholder && !snapshot.warnings?.length;
// Keyed by publication, so an entry stays correct for as long as its publication is current.
const homeCache = globalForHomeCache.priceRadarHomeCache ?? createAsyncCache<string, HomeSnapshot>({
  ttlMs: 10 * 60_000,
  maxEntries: 4,
  shouldCache: completeSnapshot,
});
globalForHomeCache.priceRadarHomeCache = homeCache;
const homeStale = globalForHomeCache.priceRadarHomeStale ?? createStaleWhileRevalidate(homeCache, {
  maxStaleMs: 10 * 60_000,
  keep: completeSnapshot,
  onBackgroundError: error => console.error("home_snapshot_refresh_failed", error),
});
globalForHomeCache.priceRadarHomeStale = homeStale;
const marketChangesCache = globalForHomeCache.priceRadarMarketChangesCache
  ?? createAsyncCache<string, Awaited<ReturnType<typeof getPublicMarketChanges>>>({ ttlMs: 5 * 60_000, maxEntries: 1 });
globalForHomeCache.priceRadarMarketChangesCache = marketChangesCache;

async function loadHomeSnapshot(generationId?: string): Promise<HomeSnapshot> {
  const channelJoin = generationId ? "" : "join publication_channels pc on pc.current_generation_id=o.publish_generation_id and pc.channel='card_prices'";
  const generationCondition = generationId ? "and o.publish_generation_id=$3::uuid" : "";
  const coverageSql = generationId ? `select count(o.id)::text verified_offer_count,
      count(distinct o.source_id)::text active_source_count,max(pg.published_at) published_at
    from publish_generations pg left join offers o on o.publish_generation_id=pg.id
      and o.availability_state='purchasable' and o.offer_verified_at>now()-interval '24 hours'
    where pg.id=$1::uuid` : `select count(o.id)::text verified_offer_count,
      count(distinct o.source_id)::text active_source_count,max(pg.published_at) published_at
    from publication_channels pc join publish_generations pg on pg.id=pc.current_generation_id
    left join offers o on o.publish_generation_id=pc.current_generation_id
      and o.availability_state='purchasable' and o.offer_verified_at>now()-interval '24 hours'
    where pc.channel='card_prices'`;
  const results = await Promise.allSettled([
    getCachedOfficialSubscriptionPrices(),
    query<HomeOffer>(`select distinct o.id,cp.slug,o.price,o.currency,o.offer_mode mode,m.id merchant_id,m.name merchant_name,
        coalesce(oa.warranty_type,'unknown') warranty_type,o.offer_verified_at verified_at
      from offers o join canonical_products cp on cp.id=o.canonical_product_id
      ${channelJoin}
      join sources s on s.id=o.source_id join merchants m on m.id=s.merchant_id
      join offer_matches om on om.raw_offer_snapshot_id=o.latest_raw_snapshot_id
      join offer_attributes oa on oa.offer_match_id=om.id
      where ((cp.slug=any($1) and oa.duration_days=30) or cp.slug=any($2))
        and cp.status='active' and m.status='active' and s.enabled=true
        and o.availability_state='purchasable' and o.stock_state in ('in_stock','low_stock')
        and o.offer_verified_at>now()-interval '24 hours' and o.offer_verified_at<=now()
        and o.currency='CNY' and o.price>0 and coalesce(oa.shared,false)=false
        and o.offer_mode in ('recharge','finished_account','redeem_code') ${generationCondition}`,
      generationId ? [Object.keys(PLAN_CODES), RESOURCE_SLUGS, generationId] : [Object.keys(PLAN_CODES), RESOURCE_SLUGS]),
    query<HomeCoverage>(coverageSql, generationId ? [generationId] : []),
    marketChangesCache.get("latest", () => getPublicMarketChanges(1)),
  ]);
  const [official, channels, coverageResult, market] = results;
  const warnings = results.flatMap((r,i)=>r.status === "rejected" ? [["官方价格","渠道报价","覆盖统计","价格异动"][i]+"暂时读取失败"] : []);
  for (const [i,r] of results.entries()) if(r.status === "rejected") console.error("home_snapshot_source_failed",i,r.reason);
  const baseline = buildHomeBaseline(official.status === "fulfilled" ? official.value : [], channels.status === "fulfilled" ? channels.value : []);
  const changes: ChangeRow[] = market.status === "fulfilled" ? market.value.flatMap(change => {
    const before = Number(change.previousPrice), after = Number(change.price);
    if(!Number.isFinite(before) || !Number.isFinite(after)) return [];
    const stock = ["in_stock","low_stock"], restock = change.previousStockState === "out_of_stock" && stock.includes(change.stockState);
    const soldOut = stock.includes(change.previousStockState) && change.stockState === "out_of_stock";
    if(!restock && !soldOut && before === after) return [];
    return [{ productSlug:change.productSlug,productName:change.productName,merchantName:change.merchantName,
      kind:restock ? "restock" as const : soldOut ? "sold-out" as const : after<before ? "price-down" as const : "price-up" as const,
      before:restock||soldOut ? (restock?"缺货":"有货") : `${change.currency} ${before}`,
      after:restock||soldOut ? (restock?"补货":"售罄") : `${change.currency} ${after}`,
      delta:restock?"补货":soldOut?"售罄":`${after<before?"−":"+"}${change.currency} ${Math.abs(after-before).toFixed(2)}`,
      observedAt:change.observedAt.toISOString() }];
  }).slice(0,6) : [];
  const coverage = coverageResult.status === "fulfilled" ? coverageResult.value[0] : undefined;
  return { baseline, changes, warnings, placeholder: official.status === "rejected" && channels.status === "rejected",
    coverage:{ verifiedOfferCount:Number(coverage?.verified_offer_count ?? 0),
      activeSourceCount:Number(coverage?.active_source_count ?? 0),
      officialVendorCount:new Set(baseline.filter(r=>r.official).map(r=>r.brand)).size,
      publishedAt:coverage?.published_at?.toISOString() ?? null } };
}

export interface HomeSnapshotReadDependencies {
  getPointer(): Promise<{ generation_id: string | null; refreshed_at?: Date | string | null } | null>;
  load(generationId?: string): Promise<HomeSnapshot>;
  cache: AsyncCache<string, HomeSnapshot>;
  /** Wraps `cache`: answers a new publication with the previous snapshot while it loads. */
  staleFor?: StaleWhileRevalidate<string, HomeSnapshot>;
}

export async function readHomeSnapshot(dependencies: HomeSnapshotReadDependencies): Promise<HomeSnapshot> {
  let firstPointer;
  try {
    firstPointer = await dependencies.getPointer();
  } catch {
    // Independently guarded reads can still provide official data during a pointer outage.
    return dependencies.load();
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const generationId = firstPointer?.generation_id ?? "none";
    const cacheKey = publicationCacheKey(firstPointer);
    const load = () => dependencies.load(generationId === "none" ? undefined : generationId);
    let snapshot: HomeSnapshot;
    if (dependencies.staleFor) {
      const result = await dependencies.staleFor.get(cacheKey, load);
      // A complete snapshot of the previous publication, knowingly one publication behind.
      if (result.stale) return result.value;
      snapshot = result.value;
    } else {
      snapshot = await dependencies.cache.get(cacheKey, load);
    }
    let current;
    try {
      current = await dependencies.getPointer();
    } catch {
      // A transient pointer failure must not turn an otherwise usable homepage
      // snapshot into a 500, and the unverified result must not remain cached.
      dependencies.cache.delete(cacheKey);
      return { ...snapshot, warnings: [...(snapshot.warnings ?? []), "发布版本复核暂时失败"] };
    }
    if (publicationCacheKey(current) === cacheKey) return snapshot;
    firstPointer = current;
  }
  throw new Error("publication_changed_during_home_read");
}

export function getHomeSnapshot(): Promise<HomeSnapshot> {
  return readHomeSnapshot({ getPointer: getPublicationPointer, load: loadHomeSnapshot, cache: homeCache, staleFor: homeStale });
}

export function getHomeCacheStats() { return { ...homeCache.stats(), ...homeStale.stats() }; }
