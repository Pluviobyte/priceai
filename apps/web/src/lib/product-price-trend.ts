import { AsyncCacheCapacityError, createAsyncCache } from "./async-cache";
import { query } from "./database";
import { COMPARABLE_DAYS, LIMITED_OFFER_PATTERN, MIN_COMPARABLE_OFFERS } from "./delivery-landing";

export const TREND_DAYS = 30;
/** A line shorter than a week says nothing about a trend. */
export const MIN_TREND_POINTS = 7;
const MAX_SERIES = 2;

export interface TrendPoint {
  /** Beijing calendar day, YYYY-MM-DD. */
  day: string;
  median: number;
  compared: number;
}

export interface TrendSeries {
  mode: string;
  label: string;
  /** True when only month-long offers without eligibility limits were counted. */
  comparable: boolean;
  points: TrendPoint[];
}

export interface ProductPriceTrend {
  days: string[];
  series: TrendSeries[];
}

export interface TrendRow {
  day: string;
  offer_mode: string;
  compared: number;
  median: string | null;
  compared_all: number;
  median_all: string | null;
}

const MODE_LABELS: Readonly<Record<string, string>> = {
  recharge: "代充", finished_account: "成品账号", redeem_code: "兑换码", team_seat: "团队席位",
  shared_account: "共享账号", web_mirror: "网页镜像", reverse_proxy: "反代", short_term: "短期体验",
  api_credit: "API 额度", unknown: "未分类报价",
};

/**
 * Turns per-day medians into at most two lines. A subscription product is drawn from month-long
 * offers only, the same sample the landing pages call the common price; a day with fewer than
 * eight distinct prices is left out rather than drawn from a handful of shops. Where the
 * month-long sample is too thin for a line, the delivery mode falls back to all its offers and
 * says so.
 */
export function buildTrendSeries(rows: readonly TrendRow[], monthly: boolean): ProductPriceTrend {
  const byMode = new Map<string, TrendRow[]>();
  for (const row of rows) byMode.set(row.offer_mode, [...(byMode.get(row.offer_mode) ?? []), row]);
  const candidates: Array<TrendSeries & { weight: number }> = [];
  for (const [mode, modeRows] of byMode) {
    const points = (pick: (row: TrendRow) => [number, string | null]) => modeRows
      .map((row) => { const [compared, median] = pick(row); return { day: row.day, compared, median: median === null ? Number.NaN : Number(median) }; })
      .filter(point => point.compared >= MIN_COMPARABLE_OFFERS && Number.isFinite(point.median) && point.median > 0)
      .sort((left, right) => left.day.localeCompare(right.day));
    const strict = monthly ? points(row => [row.compared, row.median]) : [];
    const comparable = strict.length >= MIN_TREND_POINTS;
    const chosen = comparable ? strict : points(row => [row.compared_all, row.median_all]);
    if (chosen.length < MIN_TREND_POINTS) continue;
    candidates.push({ mode, label: MODE_LABELS[mode] ?? mode, comparable, points: chosen, weight: chosen[chosen.length - 1]!.compared });
  }
  // The two delivery modes most shops sell; a comparable sample outranks a larger mixed one.
  const series = candidates
    .sort((left, right) => Number(right.comparable) - Number(left.comparable) || right.weight - left.weight || left.mode.localeCompare(right.mode))
    .slice(0, MAX_SERIES)
    .map(({ weight: _weight, ...rest }) => rest);
  const days = [...new Set(series.flatMap(item => item.points.map(point => point.day)))].sort();
  return { days, series };
}

/** First and last point of a line, and the relative move between them. */
export function trendMove(series: TrendSeries): { first: TrendPoint; last: TrendPoint; change: number } {
  const first = series.points[0]!;
  const last = series.points[series.points.length - 1]!;
  return { first, last, change: last.median / first.median - 1 };
}

export async function loadProductPriceTrend(productId: string, monthly: boolean, read: typeof query = query): Promise<ProductPriceTrend> {
  // The history holds a row only when an offer's price or stock changed, so a day's market is
  // rebuilt from intervals: each row stands until the offer's next row, and the newest row until a
  // day after the offer was last seen. A day counts the offers standing at its end (Beijing time;
  // today counts what stands now). Resold listings (same title, same price) count once.
  //
  // Each interval is expanded to the days it covers. Joining thirty days against every interval
  // instead compared nine million pairs for ChatGPT Plus and took 8.7 s; this form takes about
  // 3.2 s for that product (16,000 offers, 328,000 history rows) and about a second for the rest.
  const rows = await read<TrendRow>(
    `with bounds as (
       select (now() at time zone 'Asia/Shanghai')::date today,
              (now() at time zone 'Asia/Shanghai')::date - ($2::int - 1) first_day,
              ((now() at time zone 'Asia/Shanghai')::date - ($2::int - 1))::timestamp at time zone 'Asia/Shanghai' first_day_ts
     ), eligible as materialized (
       select o.id,o.offer_mode,
              greatest(o.last_seen_at,coalesce(o.offer_verified_at,o.last_seen_at)) + interval '24 hours' seen_until,
              hashtext(btrim(ros.raw_title)) title_key,
              coalesce(bool_or(oa.duration_days between $3 and $4),false) and btrim(ros.raw_title) !~* $5 comparable
         from offers o
         cross join bounds b
         join raw_offer_snapshots ros on ros.id=o.latest_raw_snapshot_id
         left join offer_matches om on om.raw_offer_snapshot_id=ros.id
         left join offer_attributes oa on oa.offer_match_id=om.id
        where o.canonical_product_id=$1
          and o.availability_state<>'quarantined'
          and greatest(o.last_seen_at,coalesce(o.offer_verified_at,o.last_seen_at)) + interval '24 hours' >= b.first_day_ts
        group by o.id,ros.id
     ), raw_history as (
       select oph.offer_id,oph.price,oph.observed_at,
              (oph.stock_state in ('in_stock','low_stock') and (oph.stock_count is null or oph.stock_count>0)) in_stock
         from offer_price_history oph
         cross join bounds b
        where oph.offer_id in (select id from eligible)
          and oph.currency='CNY'
          and oph.observed_at >= b.first_day_ts
       union all
       select prev.offer_id,prev.price,prev.observed_at,prev.in_stock
         from eligible e
         cross join bounds b
         join lateral (
           select oph.offer_id,oph.price,oph.observed_at,
                  (oph.stock_state in ('in_stock','low_stock') and (oph.stock_count is null or oph.stock_count>0)) in_stock
             from offer_price_history oph
            where oph.offer_id=e.id and oph.currency='CNY' and oph.observed_at < b.first_day_ts
            order by oph.observed_at desc
            limit 1
         ) prev on true
     ), history as materialized (
       select offer_id,price,observed_at,in_stock,
              lead(observed_at) over (partition by offer_id order by observed_at) next_at
         from raw_history
     ), listed as (
       select d.day::date as day,e.offer_mode,e.title_key,h.price,e.comparable
         from history h
         join eligible e on e.id=h.offer_id
         cross join bounds b
         cross join lateral generate_series(
           greatest((h.observed_at at time zone 'Asia/Shanghai')::date,b.first_day)::timestamp,
           (case when coalesce(h.next_at,e.seen_until)>now() then b.today
                 else least((coalesce(h.next_at,e.seen_until) at time zone 'Asia/Shanghai')::date - 1,b.today) end)::timestamp,
           interval '1 day') d(day)
        where h.in_stock
          and coalesce(h.next_at,e.seen_until) >= b.first_day_ts
        group by d.day,e.offer_mode,e.title_key,h.price,e.comparable
     )
     select day::text as day,offer_mode,
            count(*) filter (where comparable)::int compared,
            (percentile_cont(0.5) within group (order by price) filter (where comparable))::text median,
            count(*)::int compared_all,
            (percentile_cont(0.5) within group (order by price))::text median_all
       from listed group by day,offer_mode order by day,offer_mode`,
    [productId, TREND_DAYS, COMPARABLE_DAYS[0], COMPARABLE_DAYS[1], LIMITED_OFFER_PATTERN],
  );
  return buildTrendSeries(rows, monthly);
}

const globalForTrend = globalThis as typeof globalThis & {
  priceRadarProductTrendCache?: ReturnType<typeof createAsyncCache<string, ProductPriceTrend>>;
};
// Rebuilding thirty days of the largest product takes about three seconds on the production
// database (five on a cold cache), and a daily median barely moves within hours. Two reads at most run at once: a
// crawler walking every product page must not queue ninety of these behind real visitors.
const trendCache = globalForTrend.priceRadarProductTrendCache
  ?? createAsyncCache<string, ProductPriceTrend>({ ttlMs: 6 * 60 * 60_000, maxEntries: 256, maxPending: 2 });
globalForTrend.priceRadarProductTrendCache = trendCache;

/** The trend, or null when it is not available right now; the page is complete without it. */
export async function getProductPriceTrend(productId: string, monthly: boolean): Promise<ProductPriceTrend | null> {
  try {
    return await trendCache.get(`${productId}:${monthly ? "m" : "a"}`, () => loadProductPriceTrend(productId, monthly));
  } catch (error) {
    if (!(error instanceof AsyncCacheCapacityError)) console.error("product_price_trend_failed", error);
    return null;
  }
}
