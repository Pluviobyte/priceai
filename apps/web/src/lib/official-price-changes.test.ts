import test from "node:test";
import assert from "node:assert/strict";
import { formatChangePercent, formatOfficialAmount, isPlausibleRepricing, selectOfficialPriceChanges, type OfficialPriceChange } from "./official-price-changes";

// Rows as the production history held them on 2026-12-04.
const change = (id: string, planCode: string, channel: string, countryCode: string, currency: string, previousAmount: number, amount: number, observedAt: string): OfficialPriceChange => ({
  id, vendor: "google", planCode, planName: planCode, billingPeriod: "month", channel, countryCode, currency,
  previousAmount, amount, change: amount / previousAmount - 1, observedAt: new Date(observedAt), previousObservedAt: null,
});
const turkey = change("a", "google-ai-plus-monthly", "app_store", "TR", "TRY", 199.99, 249.99, "2026-12-04T03:10:00Z");
const iraq = change("b", "google-ai-ultra-5x-monthly", "web", "IQ", "IQD", 235, 235000, "2026-12-04T02:00:00Z");
const mexico = change("c", "chatgpt-plus-monthly", "web", "MX", "MXN", 399, 343.97, "2026-09-28T05:00:00Z");

test("a corrected reading is not reported as a repricing", () => {
  assert.equal(isPlausibleRepricing(235, 235000), false);
  assert.equal(isPlausibleRepricing(199.99, 249.99), true);
  assert.equal(isPlausibleRepricing(399, 343.97), true);
  assert.equal(isPlausibleRepricing(100, 100), false);
  assert.equal(isPlausibleRepricing(0, 20), false);
  assert.deepEqual(selectOfficialPriceChanges([mexico, iraq, turkey]).map(row => row.id), ["a", "c"]);
});

test("a change stored under two names of one plan is listed once", () => {
  const renamed = { ...turkey, id: "z", observedAt: new Date("2026-12-04T03:10:05Z") };
  assert.deepEqual(selectOfficialPriceChanges([turkey, renamed]).map(row => row.id), ["z"]);
  // The same step on another day is a separate event.
  const later = { ...turkey, id: "y", observedAt: new Date("2026-12-06T03:10:00Z") };
  assert.equal(selectOfficialPriceChanges([turkey, later]).length, 2);
});

test("changes are worded with a sign and no false precision", () => {
  assert.equal(formatChangePercent(turkey.change), "+25%");
  assert.equal(formatChangePercent(mexico.change), "−14%");
  assert.equal(formatChangePercent(-0.091), "−9.1%");
  assert.equal(formatChangePercent(0.05), "+5%");
  assert.equal(formatOfficialAmount("IDR", 91000), "IDR 91,000");
  assert.equal(formatOfficialAmount("MXN", 343.97), "MXN 343.97");
});
