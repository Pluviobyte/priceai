import type { OfferMode } from "@price-radar/schema";
import { DELIVERY_FAMILY_OF, OFFER_MODE_LABEL, type DeliveryFamily } from "./home-snapshot";

export interface DeliveryModeCount { mode: string; total: number; available: number; lowest: string | null }

export interface DeliveryModeTab {
  mode: OfferMode;
  label: string;
  /** Whose account the buyer ends up with, in a few words. */
  note: string;
  available: number;
  total: number;
  lowestCny: number | null;
}

const FAMILY_NOTE: Record<DeliveryFamily, string> = {
  official: "官方直购",
  "own-account": "充到你自己的账号",
  "handed-over": "别人建好的账号",
  "usage-only": "只买使用权",
};
const FAMILY_ORDER: DeliveryFamily[] = ["own-account", "handed-over", "usage-only", "official"];

/**
 * Tabs for the product page, one per delivery mode that has offers: own-account
 * recharges first, then handed-over accounts and codes, then usage-only modes,
 * each group by in-stock count. Unknown modes are dropped rather than shown raw.
 */
export function deliveryModeTabs(counts: readonly DeliveryModeCount[]): DeliveryModeTab[] {
  return counts.flatMap(count => {
    if (!(count.mode in OFFER_MODE_LABEL) || count.total <= 0) return [];
    const mode = count.mode as OfferMode;
    const lowest = count.lowest === null ? null : Number(count.lowest);
    return [{ mode, label: OFFER_MODE_LABEL[mode], note: FAMILY_NOTE[DELIVERY_FAMILY_OF[mode]],
      available: count.available, total: count.total,
      lowestCny: lowest !== null && Number.isFinite(lowest) && lowest > 0 ? lowest : null }];
  }).sort((a, b) => FAMILY_ORDER.indexOf(DELIVERY_FAMILY_OF[a.mode]) - FAMILY_ORDER.indexOf(DELIVERY_FAMILY_OF[b.mode])
    || b.available - a.available || a.mode.localeCompare(b.mode));
}
