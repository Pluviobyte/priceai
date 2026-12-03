import test from "node:test";
import assert from "node:assert/strict";
import { summarizeOfficialRegions } from "./official-region-summary";
import type { OfficialSubscriptionPrice } from "./public-pricing";

const now = Date.parse("2026-12-04T04:00:00Z");
const today = "2026-12-03";
// Google AI Ultra 5x as collected on 2026-12-04, converted at that day's rates.
const price = (id: string, countryCode: string, currency: string, amount: string, cnyEstimate: string | null, fields: Partial<OfficialSubscriptionPrice> = {}): OfficialSubscriptionPrice => ({
  id, vendor: "google", planCode: "google-ai-ultra-5x-monthly", planName: "Google AI Ultra 5x", billingPeriod: "month",
  channel: "web", countryCode, currency, priceKind: "exact", amount, lowerAmount: null, upperAmount: null,
  cnyEstimate, rawPlanName: "Google AI Ultra", appId: null, evidenceUrl: `https://gemini.google/${countryCode.toLowerCase()}/subscriptions/`,
  verifiedAt: new Date(now - 3_600_000), exchangeRateDate: cnyEstimate === null ? null : today, exchangeRateUrl: null, historyCount: 1,
  evidence: { billingPeriod: "month", billingEvidenceUrl: "https://gemini.google/subscriptions/" }, ...fields,
});
const us = price("us", "US", "USD", "99.99", "667.43");
const bd = price("bd", "BD", "BDT", "8100", "431.73");
const lk = price("lk", "LK", "LKR", "20950", "457.12");
const india = price("in", "IN", "INR", "6500", "465.20");
const de = price("de", "DE", "EUR", "94.99", "738.10");

test("names the cheapest region and measures it against the US official price", () => {
  const summary = summarizeOfficialRegions([us, india, de, bd, lk], now)!;
  assert.equal(summary.lowest.id, "bd");
  assert.equal(summary.baseline?.id, "us");
  assert.equal(Math.round(summary.differenceFromBaseline! * 100), -35);
  assert.equal(summary.lowestUsd!.toFixed(2), "64.68");
  assert.deepEqual([summary.regionCount, summary.quoteCount, summary.lowestRegionCount, summary.heldBack], [5, 5, 1, 0]);
});

test("only quotes that can be compared today are counted", () => {
  const summary = summarizeOfficialRegions([
    us, india,
    price("stale", "NG", "NGN", "30000", "150", { verifiedAt: new Date(now - 72 * 3_600_000) }),
    price("no-rate", "MM", "MMK", "100000", null),
    price("old-rate", "EG", "EGP", "2000", "280", { exchangeRateDate: "2026-11-20" }),
    price("no-period", "TR", "TRY", "2000", "330", { evidence: {} }),
    price("anomaly", "CI", "USD", "61401", "100", { collectionStatus: "price_anomaly" }),
    price("range", "BR", "BRL", "0", "120", { priceKind: "range", amount: null }),
  ], now)!;
  assert.equal(summary.lowest.id, "in");
  assert.deepEqual([summary.regionCount, summary.quoteCount], [2, 2]);
  assert.equal(summarizeOfficialRegions([price("no-rate", "MM", "MMK", "100000", null)], now), null);
  assert.equal(summarizeOfficialRegions([], now), null);
  // Claude publishes one price; a lone region is not a comparison, on either channel.
  assert.equal(summarizeOfficialRegions([us, price("us-app", "US", "USD", "124.99", "834.30", { channel: "app_store" })], now), null);
});

test("a misread amount is held back instead of being named the cheapest", () => {
  // Iraq's IQD 235,000 as it was stored before the parser fix: 235 dinars.
  const iraq = price("iq", "IQ", "IQD", "235", "1.20");
  const summary = summarizeOfficialRegions([us, india, de, bd, lk, iraq], now)!;
  assert.equal(summary.lowest.id, "bd");
  assert.deepEqual([summary.regionCount, summary.quoteCount, summary.heldBack], [5, 5, 1]);
});

test("regions sharing the lowest price are counted, and the United States is named when it is one of them", () => {
  const shared = [
    price("ae", "AE", "USD", "20", "133.50"), price("us-app", "US", "USD", "20", "133.50", { channel: "app_store" }),
    price("us-web", "US", "USD", "20", "133.50"), price("sg", "SG", "USD", "20", "133.50"), price("gb", "GB", "GBP", "20", "178.90"),
  ];
  const summary = summarizeOfficialRegions(shared, now)!;
  assert.equal(summary.lowest.id, "us-web");
  assert.equal(summary.lowestRegionCount, 3);
  assert.equal(summary.differenceFromBaseline, 0);
});

test("without a US quote there is a lowest region but nothing to measure it against", () => {
  const summary = summarizeOfficialRegions([india, de], now)!;
  assert.equal(summary.lowest.id, "in");
  assert.deepEqual([summary.baseline, summary.differenceFromBaseline, summary.lowestUsd], [null, null, null]);
  // The store's US price stands in when the official site has none.
  const store = summarizeOfficialRegions([india, price("us-app", "US", "USD", "124.99", "834.30", { channel: "app_store" })], now)!;
  assert.equal(store.baseline?.id, "us-app");
});
