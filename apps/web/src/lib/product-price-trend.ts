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

const SNAPSHOT_CHUNK_SIZE = 3_000;

interface OfferCandidateRow {
  id: string;
  latest_raw_snapshot_id: string;
  offer_mode: string;
  seen_until: string;
}

interface SnapshotAttributeRow {
  id: string;
  title_key: number;
  comparable: boolean;
}

async function runProductPriceTrendQuery(
  productId: string,
  monthly: boolean,
  read: typeof query,
  now = new Date(),
): Promise<ProductPriceTrend> {
  const { today, firstDay, firstDayIso } = trendDateBounds(now, TREND_DAYS);

  // Step 1: load only the lightweight offer rows for this product (~180 ms even for ChatGPT Plus).
  const candidates = await read<OfferCandidateRow>(
    `select o.id,
            o.latest_raw_snapshot_id,
            o.offer_mode,
            (greatest(o.last_seen_at, coalesce(o.offer_verified_at, o.last_seen_at)) + interval '24 hours')::text seen_until
       from offers o
      where o.canonical_product_id = $1
        and o.availability_state <> 'quarantined'
        and o.currency = 'CNY'
        and greatest(o.last_seen_at, coalesce(o.offer_verified_at, o.last_seen_at)) + interval '24 hours' >= $2::timestamptz`,
    [productId, firstDayIso],
  );
  if (candidates.length < MIN_COMPARABLE_OFFERS) return { days: [], series: [] };

  // Modes with fewer than MIN_COMPARABLE_OFFERS total offers can never yield a valid daily point.
  const byMode = new Map<string, OfferCandidateRow[]>();
  for (const row of candidates) {
    const list = byMode.get(row.offer_mode);
    if (list) list.push(row);
    else byMode.set(row.offer_mode, [row]);
  }
  const activeModes = [...byMode.entries()].filter(([, list]) => list.length >= MIN_COMPARABLE_OFFERS);
  if (activeModes.length === 0) return { days: [], series: [] };

  // Step 2: resolve raw_title hash + monthly comparability in bounded snapshot chunks so cold
  // disk lookups into raw_offer_snapshots / offer_matches / offer_attributes stay well under 2 s
  // per statement even for the largest product.
  const snapshotIds = [...new Set(activeModes.flatMap(([, list]) => list.map(item => item.latest_raw_snapshot_id)))];
  const snapshotInfo = new Map<string, { titleKey: number; comparable: boolean }>();
  const comparableExpr = monthly
    ? `coalesce(oa.duration_days between $2 and $3, false) and btrim(ros.raw_title) !~* $4`
    : `false`;
  const attributeJoins = monthly
    ? `left join offer_matches om on om.raw_offer_snapshot_id = ros.id
       left join offer_attributes oa on oa.offer_match_id = om.id`
    : ``;

  for (let offset = 0; offset < snapshotIds.length; offset += SNAPSHOT_CHUNK_SIZE) {
    const chunk = snapshotIds.slice(offset, offset + SNAPSHOT_CHUNK_SIZE);
    const params = monthly
      ? [chunk, COMPARABLE_DAYS[0], COMPARABLE_DAYS[1], LIMITED_OFFER_PATTERN]
      : [chunk];
    const snapRows = await read<SnapshotAttributeRow>(
      `select ros.id,
              hashtext(btrim(ros.raw_title))::int title_key,
              ${comparableExpr} comparable
         from raw_offer_snapshots ros
         ${attributeJoins}
        where ros.id = any($1::uuid[])`,
      params,
    );
    for (const row of snapRows) {
      const existing = snapshotInfo.get(row.id);
      if (existing) existing.comparable = existing.comparable || row.comparable;
      else snapshotInfo.set(row.id, { titleKey: Number(row.title_key), comparable: Boolean(row.comparable) });
    }
  }

  // Step 3: aggregate 30-day history one delivery mode at a time. Each mode is independent in
  // buildTrendSeries, keeping every individual statement small and avoiding multi-mode disk spills.
  const rows: TrendRow[] = [];
  for (const [mode, modeOffers] of activeModes) {
    const ids: string[] = [];
    const seenUntils: string[] = [];
    const titleKeys: number[] = [];
    const comparables: boolean[] = [];
    for (const offer of modeOffers) {
      const info = snapshotInfo.get(offer.latest_raw_snapshot_id);
      if (!info) continue;
      ids.push(offer.id);
      seenUntils.push(offer.seen_until);
      titleKeys.push(info.titleKey);
      comparables.push(info.comparable);
    }
    if (ids.length < MIN_COMPARABLE_OFFERS) continue;

    const modeRows = await read<TrendRow>(
      `with eligible as materialized (
         select e.id, e.seen_until, e.title_key, e.comparable
           from unnest($1::uuid[], $2::timestamptz[], $3::int4[], $4::boolean[])
                as e(id, seen_until, title_key, comparable)
       ), raw_history as (
         select oph.offer_id, oph.price, oph.observed_at,
                (oph.stock_state in ('in_stock','low_stock') and (oph.stock_count is null or oph.stock_count>0)) in_stock
           from offer_price_history oph
          where oph.offer_id in (select id from eligible)
            and oph.currency='CNY'
            and oph.observed_at >= $7::timestamptz
         union all
         select prev.offer_id, prev.price, prev.observed_at, prev.in_stock
           from eligible e
           join lateral (
             select oph.offer_id, oph.price, oph.observed_at,
                    (oph.stock_state in ('in_stock','low_stock') and (oph.stock_count is null or oph.stock_count>0)) in_stock
               from offer_price_history oph
              where oph.offer_id=e.id and oph.currency='CNY' and oph.observed_at < $7::timestamptz
              order by oph.observed_at desc
              limit 1
           ) prev on true
       ), history as materialized (
         select offer_id, price, observed_at, in_stock,
                lead(observed_at) over (partition by offer_id order by observed_at) next_at
           from raw_history
       ), listed as (
         select d.day::date as day, e.title_key, h.price, e.comparable
           from history h
           join eligible e on e.id=h.offer_id
           cross join lateral generate_series(
             greatest((h.observed_at at time zone 'Asia/Shanghai')::date, $6::date)::timestamp,
             (case when coalesce(h.next_at, e.seen_until) > now() then $5::date
                   else least((coalesce(h.next_at, e.seen_until) at time zone 'Asia/Shanghai')::date - 1, $5::date) end)::timestamp,
             interval '1 day') d(day)
          where h.in_stock
            and coalesce(h.next_at, e.seen_until) >= $7::timestamptz
          group by d.day, e.title_key, h.price, e.comparable
       )
       select day::text as day,
              $8::text as offer_mode,
              count(*) filter (where comparable)::int compared,
              (percentile_cont(0.5) within group (order by price) filter (where comparable))::text median,
              count(*)::int compared_all,
              (percentile_cont(0.5) within group (order by price))::text median_all
         from listed group by day order by day`,
      [ids, seenUntils, titleKeys, comparables, today, firstDay, firstDayIso, mode],
    );
    rows.push(...modeRows);
  }

  return buildTrendSeries(rows, monthly);
}

export async function loadProductPriceTrend(productId: string, monthly: boolean, read?: typeof query): Promise<ProductPriceTrend> {
  if (read) return runProductPriceTrendQuery(productId, monthly, read);
  // Use a single repeatable-read connection with jit=off, max_parallel_workers_per_gather=0,
  // and 24MB work_mem so chunked snapshot lookups and per-mode history aggregations avoid
  // LLVM JIT overhead, temp disk spills, and statement timeouts.
  return withReadSnapshot(async snapshot => {
    await snapshot("set local work_mem = '24MB'");
    return runProductPriceTrendQuery(productId, monthly, snapshot);
  });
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
    return await trendCache.get(key, async () => {
      try {
        const result = await loadProductPriceTrend(productId, monthly);
        trendCooldown.delete(key);
        return result;
      } catch (error) {
        trendCooldown.set(key, Date.now() + FAILURE_COOLDOWN_MS);
        console.error("product_price_trend_failed", { productId, monthly }, error);
        throw error;
      }
    });
  } catch (error) {
    if (error instanceof AsyncCacheCapacityError) return null;
    return null;
  }
}
