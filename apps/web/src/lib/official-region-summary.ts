import { compareCollectedSubscriptionPrices, hasCurrentCnyEstimate, isFreshOfficialSubscriptionPrice, type OfficialSubscriptionPrice } from "./public-pricing";

/**
 * A region quoted below this share of the plan's median is far likelier a misread amount than a
 * bargain: Iraq's "IQD 235,000" was once stored as 235 dinars. The cheapest genuine quote on
 * record (2026-12-04) is three fifths of its plan's median.
 */
export const IMPLAUSIBLE_SHARE_OF_MEDIAN = 0.2;

export interface OfficialRegionSummary {
  /** The cheapest comparable quote. When several regions share that price and the United States is one, it is the United States. */
  lowest: OfficialSubscriptionPrice;
  /** How many regions charge the lowest price, the named one included. */
  lowestRegionCount: number;
  /** The United States quote the lowest is measured against: the official site's if it has one. */
  baseline: OfficialSubscriptionPrice | null;
  /** -0.35 when the lowest is 35% under the baseline; null without a baseline. */
  differenceFromBaseline: number | null;
  /** The lowest price in US dollars at the baseline's own rate; null unless the baseline is in dollars. */
  lowestUsd: number | null;
  regionCount: number;
  quoteCount: number;
  /** Quotes left out of the comparison as implausibly low. */
  heldBack: number;
}

const cny = (row: OfficialSubscriptionPrice) => Number(row.cnyEstimate);
const SAME_PRICE_CNY = 0.005;

/**
 * What one plan costs across regions, from the quotes that can honestly be compared: an exact
 * amount, verified within the freshness window with a confirmed billing period, converted at a
 * current rate. Returns null when fewer than two regions qualify: one price is not a comparison.
 */
export function summarizeOfficialRegions(rows: readonly OfficialSubscriptionPrice[], now = Date.now()): OfficialRegionSummary | null {
  const comparable = rows.filter((row) => row.priceKind === "exact" && row.amount !== null && Number(row.amount) > 0
    && isFreshOfficialSubscriptionPrice(row, now) && hasCurrentCnyEstimate(row, now));
  if (!comparable.length) return null;
  const figures = comparable.map(cny).sort((a, b) => a - b);
  const middle = figures.length >> 1;
  const median = figures.length % 2 ? figures[middle]! : (figures[middle - 1]! + figures[middle]!) / 2;
  const plausible = comparable.filter((row) => cny(row) >= median * IMPLAUSIBLE_SHARE_OF_MEDIAN)
    .sort((a, b) => compareCollectedSubscriptionPrices(a, b) || a.countryCode.localeCompare(b.countryCode) || a.id.localeCompare(b.id));
  const regionCount = new Set(plausible.map((row) => row.countryCode)).size;
  if (regionCount < 2) return null;
  const cheapest = plausible[0]!;
  const atLowest = plausible.filter((row) => cny(row) - cny(cheapest) < SAME_PRICE_CNY);
  const unitedStates = plausible.filter((row) => row.countryCode === "US");
  const baseline = unitedStates.find((row) => row.channel === "web") ?? unitedStates[0] ?? null;
  const lowest = atLowest.find((row) => row === baseline) ?? atLowest.find((row) => row.countryCode === "US") ?? cheapest;
  const dollarRate = baseline?.currency === "USD" ? cny(baseline) / Number(baseline.amount) : null;
  return {
    lowest,
    lowestRegionCount: new Set(atLowest.map((row) => row.countryCode)).size,
    baseline,
    differenceFromBaseline: baseline ? cny(lowest) / cny(baseline) - 1 : null,
    lowestUsd: dollarRate && Number.isFinite(dollarRate) && dollarRate > 0 ? cny(lowest) / dollarRate : null,
    regionCount,
    quoteCount: plausible.length,
    heldBack: comparable.length - plausible.length,
  };
}
