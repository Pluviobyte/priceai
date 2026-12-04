import { createAsyncCache } from "./async-cache";
import { query } from "./database";

/** One official list price that read differently on two consecutive collections. */
export interface OfficialPriceChange {
  id: string;
  vendor: string;
  planCode: string;
  planName: string;
  billingPeriod: string;
  channel: string;
  countryCode: string;
  currency: string;
  previousAmount: number;
  amount: number;
  /** Relative change, e.g. 0.2 for +20%. */
  change: number;
  observedAt: Date;
  previousObservedAt: Date | null;
}

interface ChangeRow {
  id: string;
  vendor: string;
  plan_code: string;
  plan_name: string;
  billing_period: string;
  channel: string;
  country_code: string;
  currency: string;
  previous_amount: string;
  amount: string;
  observed_at: Date;
  previous_observed_at: Date | null;
}

// A vendor does not triple or third a list price overnight. Readings that far apart were a
// corrected parse (Iraq's dinar prices were stored a thousand times too small until 2026-12-04),
// and reporting the correction as a price rise would be false.
const LARGEST_REPRICING = 3;

export function isPlausibleRepricing(previousAmount: number, amount: number): boolean {
  if (!(previousAmount > 0) || !(amount > 0) || previousAmount === amount) return false;
  const ratio = amount / previousAmount;
  return ratio <= LARGEST_REPRICING && ratio >= 1 / LARGEST_REPRICING;
}

/**
 * Keeps real repricings, newest first. A source that renames a plan is stored as a second price
 * row, so the same change can arrive twice; it is reported once per plan, store, region and day.
 */
export function selectOfficialPriceChanges(rows: readonly OfficialPriceChange[]): OfficialPriceChange[] {
  const seen = new Set<string>();
  return [...rows]
    .filter(row => isPlausibleRepricing(row.previousAmount, row.amount))
    .sort((left, right) => right.observedAt.getTime() - left.observedAt.getTime() || left.id.localeCompare(right.id))
    .filter((row) => {
      const key = [row.vendor, row.planCode, row.channel, row.countryCode, row.currency, row.previousAmount, row.amount,
        row.observedAt.toISOString().slice(0, 10)].join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export const OFFICIAL_CHANGE_WINDOW_DAYS = 90;

export async function loadOfficialPriceChanges(days = OFFICIAL_CHANGE_WINDOW_DAYS, read: typeof query = query): Promise<OfficialPriceChange[]> {
  // History also gains a row when only the exchange rate moved; those carry the same amount and
  // drop out of the comparison below.
  const rows = await read<ChangeRow>(
    `with sequenced as (
       select h.id,h.official_price_id,h.currency,h.price_kind,h.amount,h.observed_at,
              lag(h.amount) over w previous_amount,
              lag(h.currency) over w previous_currency,
              lag(h.price_kind) over w previous_kind,
              lag(h.observed_at) over w previous_observed_at
         from official_subscription_price_history h
       window w as (partition by h.official_price_id order by h.observed_at,h.created_at)
     )
     select s.id,pl.vendor,pl.plan_code,pl.display_name as plan_name,pl.billing_period,
            p.channel,p.country_code,s.currency,
            s.previous_amount::text as previous_amount,s.amount::text as amount,
            s.observed_at,s.previous_observed_at
       from sequenced s
       join official_subscription_prices p on p.id=s.official_price_id
       join official_subscription_plans pl on pl.id=p.plan_id
      where pl.active=true
        and s.observed_at>=now()-($1::int * interval '1 day')
        and s.price_kind='exact' and s.previous_kind='exact'
        and s.currency=s.previous_currency
        and s.amount is not null and s.previous_amount is not null
        and s.amount<>s.previous_amount
      order by s.observed_at desc,s.id
      limit 400`,
    [days],
  );
  return selectOfficialPriceChanges(rows.map((row) => {
    const previousAmount = Number(row.previous_amount);
    const amount = Number(row.amount);
    return {
      id: row.id, vendor: row.vendor, planCode: row.plan_code, planName: row.plan_name,
      billingPeriod: row.billing_period, channel: row.channel, countryCode: row.country_code,
      currency: row.currency, previousAmount, amount, change: amount / previousAmount - 1,
      observedAt: new Date(row.observed_at),
      previousObservedAt: row.previous_observed_at ? new Date(row.previous_observed_at) : null,
    };
  }));
}

const globalForChanges = globalThis as typeof globalThis & {
  priceRadarOfficialChangeCache?: ReturnType<typeof createAsyncCache<number, OfficialPriceChange[]>>;
};
// Official prices are collected about once a day; ten minutes is far inside that.
const changeCache = globalForChanges.priceRadarOfficialChangeCache
  ?? createAsyncCache<number, OfficialPriceChange[]>({ ttlMs: 10 * 60_000, maxEntries: 4, maxPending: 2 });
globalForChanges.priceRadarOfficialChangeCache = changeCache;

export function getOfficialPriceChanges(days = OFFICIAL_CHANGE_WINDOW_DAYS): Promise<OfficialPriceChange[]> {
  return changeCache.get(days, () => loadOfficialPriceChanges(days));
}

/** "+20%" or "−13.8%": one decimal only when the whole number would hide the change. */
export function formatChangePercent(change: number): string {
  const percent = Math.abs(change) * 100;
  const text = percent >= 10 || Number.isInteger(Number(percent.toFixed(1))) ? percent.toFixed(0) : percent.toFixed(1);
  return `${change < 0 ? "−" : "+"}${text}%`;
}

export function formatOfficialAmount(currency: string, amount: number): string {
  return `${currency} ${amount.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
}
