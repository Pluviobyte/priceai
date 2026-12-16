import { createAsyncCache } from "./async-cache";
import { query } from "./database";

/** One official list price that read differently on two consecutive collections. */
export interface OfficialPriceChange {
  id: string;
  /** The stored price row the reading belongs to; reversals are found within one row. */
  officialPriceId: string;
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
  /** A later collection read the same amount again; a single reading can be a passing listing. */
  confirmed: boolean;
}

interface ChangeRow {
  id: string;
  official_price_id: string;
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
  confirmed: boolean;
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

// A price that moves and later moves back to the same amount was two readings of one price, not a
// repricing: the App Store lists two in-app items both named "Google AI Ultra (30 TB)" (USD 199.99
// and 149.99 in most storefronts) and shows one or the other from day to day, and OpenAI's pages in
// Serbia and Mexico were read without VAT from 2026-09-28 to 11-19 (EUR 23 → 19.17 → 23).

function amountPairKey(row: OfficialPriceChange): string {
  const [low, high] = [row.previousAmount, row.amount].sort((left, right) => left - right);
  return [row.vendor, row.planCode, row.channel, row.currency, low, high].join("|");
}

/** Ids of changes undone by the next change of the same price row, and the amount pairs involved. */
function findReversals(rows: readonly OfficialPriceChange[]): { ids: Set<string>; pairs: Set<string> } {
  const byPrice = new Map<string, OfficialPriceChange[]>();
  for (const row of rows) byPrice.set(row.officialPriceId, [...(byPrice.get(row.officialPriceId) ?? []), row]);
  const ids = new Set<string>();
  const pairs = new Set<string>();
  for (const series of byPrice.values()) {
    series.sort((left, right) => left.observedAt.getTime() - right.observedAt.getTime() || left.id.localeCompare(right.id));
    for (let index = 1; index < series.length; index += 1) {
      const first = series[index - 1]!;
      const second = series[index]!;
      if (second.amount === first.previousAmount && second.previousAmount === first.amount) {
        ids.add(first.id);
        ids.add(second.id);
        pairs.add(amountPairKey(first));
      }
    }
  }
  return { ids, pairs };
}

/**
 * Keeps real repricings, newest first. Dropped: corrected parses, changes later undone,
 * steps between two amounts that have been seen swapping back and forth (in any region, the same
 * two listings), and readings no later collection has repeated yet. A source that renames a plan
 * is stored as a second price row, so the same change can arrive twice; it is reported once per
 * plan, store, region and day.
 */
export function selectOfficialPriceChanges(rows: readonly OfficialPriceChange[]): OfficialPriceChange[] {
  const plausible = rows.filter(row => isPlausibleRepricing(row.previousAmount, row.amount));
  const reversals = findReversals(plausible);
  const seen = new Set<string>();
  return plausible
    .filter(row => row.confirmed && !reversals.ids.has(row.id) && !reversals.pairs.has(amountPairKey(row)))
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
              lag(h.observed_at) over w previous_observed_at,
              lead(h.amount) over w next_amount
         from official_subscription_price_history h
       window w as (partition by h.official_price_id order by h.observed_at,h.created_at)
     )
     select s.id,s.official_price_id,pl.vendor,pl.plan_code,pl.display_name as plan_name,pl.billing_period,
            p.channel,p.country_code,s.currency,
            s.previous_amount::text as previous_amount,s.amount::text as amount,
            s.observed_at,s.previous_observed_at,
            -- Confirmed when the next stored reading repeats the amount, or when this is the last
            -- stored reading and a later collection verified the price without a new row.
            coalesce(s.next_amount=s.amount,p.amount=s.amount and p.verified_at>s.observed_at) as confirmed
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
      id: row.id, officialPriceId: row.official_price_id, vendor: row.vendor, planCode: row.plan_code, planName: row.plan_name,
      billingPeriod: row.billing_period, channel: row.channel, countryCode: row.country_code,
      currency: row.currency, previousAmount, amount, change: amount / previousAmount - 1,
      observedAt: new Date(row.observed_at),
      previousObservedAt: row.previous_observed_at ? new Date(row.previous_observed_at) : null,
      confirmed: row.confirmed === true,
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
