import { AsyncCacheCapacityError, createAsyncCache } from "./async-cache";
import { query, withReadSnapshot } from "./database";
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

/** Computes the Beijing calendar day bounds in JS so Postgres does not plan through a CTE. */
export function trendDateBounds(now = new Date(), days = TREND_DAYS): { today: string; firstDay: string; firstDayIso: string } {
  const shanghaiMs = now.getTime() + 8 * 3_600_000;
  const today = new Date(shanghaiMs).toISOString().slice(0, 10);
  const firstDay = new Date(shanghaiMs - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  return { today, firstDay, firstDayIso: `${firstDay}T00:00:00+08:00` };
}

async function runProductPriceTrendQuery(
  productId: string,
  monthly: boolean,
  read: typeof query,
  now = new Date(),
): Promise<ProductPriceTrend> {
  const { today, firstDay, firstDayIso } = trendDateBounds(now, TREND_DAYS);
  const comparableExpr = monthly
    ? `coalesce(bool_or(oa.duration_days between $5 and $6),false) and btrim(ros.raw_title) !~* $7`
    : `false`;
  const attributeJoins = monthly
    ? `left join offer_matches om on om.raw_offer_snapshot_id=ros.id
         left join offer_attributes oa on oa.offer_match_id=om.id`
    : ``;
  const params = monthly
    ? [productId, today, firstDay, firstDayIso, COMPARABLE_DAYS[0], COMPARABLE_DAYS[1], LIMITED_OFFER_PATTERN]
    : [productId, today, firstDay, firstDayIso];

  const rows = await read<TrendRow>(
    `with eligible as materialized (
       select o.id,o.offer_mode,
              greatest(o.last_seen_at,coalesce(o.offer_verified_at,o.last_seen_at)) + interval '24 hours' seen_until,
              hashtext(btrim(ros.raw_title)) title_key,
              ${comparableExpr} comparable
         from offers o
         join raw_offer_snapshots ros on ros.id=o.latest_raw_snapshot_id
         ${attributeJoins}
        where o.canonical_product_id=$1
          and o.availability_state<>'quarantined'
          and o.currency='CNY'
          and greatest(o.last_seen_at,coalesce(o.offer_verified_at,o.last_seen_at)) + interval '24 hours' >= $4::timestamptz
        group by o.id,ros.id
     ), raw_history as (
       select oph.offer_id,oph.price,oph.observed_at,
              (oph.stock_state in ('in_stock','low_stock') and (oph.stock_count is null or oph.stock_count>0)) in_stock
         from offer_price_history oph
        where oph.offer_id in (select id from eligible)
          and oph.currency='CNY'
          and oph.observed_at >= $4::timestamptz
       union all
       select prev.offer_id,prev.price,prev.observed_at,prev.in_stock
         from eligible e
         join lateral (
           select oph.offer_id,oph.price,oph.observed_at,
                  (oph.stock_state in ('in_stock','low_stock') and (oph.stock_count is null or oph.stock_count>0)) in_stock
             from offer_price_history oph
            where oph.offer_id=e.id and oph.currency='CNY' and oph.observed_at < $4::timestamptz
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
         cross join lateral generate_series(
           greatest((h.observed_at at time zone 'Asia/Shanghai')::date,$3::date)::timestamp,
           (case when coalesce(h.next_at,e.seen_until)>now() then $2::date
                 else least((coalesce(h.next_at,e.seen_until) at time zone 'Asia/Shanghai')::date - 1,$2::date) end)::timestamp,
           interval '1 day') d(day)
        where h.in_stock
          and coalesce(h.next_at,e.seen_until) >= $4::timestamptz
        group by d.day,e.offer_mode,e.title_key,h.price,e.comparable
     )
     select day::text as day,offer_mode,
            count(*) filter (where comparable)::int compared,
            (percentile_cont(0.5) within group (order by price) filter (where comparable))::text median,
            count(*)::int compared_all,
            (percentile_cont(0.5) within group (order by price))::text median_all
       from listed group by day,offer_mode order by day,offer_mode`,
    params,
  );
  return buildTrendSeries(rows, monthly);
}

export async function loadProductPriceTrend(productId: string, monthly: boolean, read?: typeof query): Promise<ProductPriceTrend> {
  if (read) return runProductPriceTrendQuery(productId, monthly, read);
  // Use a single repeatable-read connection with jit=off and max_parallel_workers_per_gather=0
  // so cold builds do not pay ~1.1 s of LLVM JIT overhead or take CPUs from live page requests.
  return withReadSnapshot(snapshot => runProductPriceTrendQuery(productId, monthly, snapshot));
}

const FAILURE_COOLDOWN_MS = 60_000;
const globalForTrend = globalThis as typeof globalThis & {
  priceRadarProductTrendCache?: ReturnType<typeof createAsyncCache<string, ProductPriceTrend>>;
  priceRadarProductTrendCooldown?: Map<string, number>;
};
// One cold build runs at a time so restarts or crawlers cannot pile up heavy history reads
// simultaneously; failed keys cool down briefly instead of retrying on every request.
const trendCache = globalForTrend.priceRadarProductTrendCache
  ?? createAsyncCache<string, ProductPriceTrend>({ ttlMs: 6 * 60 * 60_000, maxEntries: 256, maxPending: 1 });
const trendCooldown = globalForTrend.priceRadarProductTrendCooldown ?? new Map<string, number>();
globalForTrend.priceRadarProductTrendCache = trendCache;
globalForTrend.priceRadarProductTrendCooldown = trendCooldown;

/** The trend, or null when it is not available right now; the page is complete without it. */
export async function getProductPriceTrend(productId: string, monthly: boolean): Promise<ProductPriceTrend | null> {
  const key = `${productId}:${monthly ? "m" : "a"}`;
  const cooldownUntil = trendCooldown.get(key);
  if (cooldownUntil && Date.now() < cooldownUntil) return null;
  try {
    const result = await trendCache.get(key, () => loadProductPriceTrend(productId, monthly));
    trendCooldown.delete(key);
    return result;
  } catch (error) {
    if (!(error instanceof AsyncCacheCapacityError)) {
      trendCooldown.set(key, Date.now() + FAILURE_COOLDOWN_MS);
      console.error("product_price_trend_failed", error);
    }
    return null;
  }
}
