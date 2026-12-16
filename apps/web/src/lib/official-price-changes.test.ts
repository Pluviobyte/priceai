import test from "node:test";
import assert from "node:assert/strict";
import { formatChangePercent, formatOfficialAmount, isPlausibleRepricing, selectOfficialPriceChanges, type OfficialPriceChange } from "./official-price-changes";

// Rows as the production history held them on 2026-12-04.
const change = (id: string, planCode: string, channel: string, countryCode: string, currency: string, previousAmount: number, amount: number, observedAt: string): OfficialPriceChange => ({
  id, officialPriceId: `${planCode}:${channel}:${countryCode}`, vendor: "google", planCode, planName: planCode, billingPeriod: "month", channel, countryCode, currency,
  previousAmount, amount, change: amount / previousAmount - 1, observedAt: new Date(observedAt), previousObservedAt: null, confirmed: true,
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

// Production history, 2026-12-07 to 12-16: two App Store items named "Google AI Ultra (30 TB)".
const ultra = (id: string, countryCode: string, currency: string, previousAmount: number, amount: number, observedAt: string) =>
  change(id, "google-ai-ultra-monthly", "app_store", countryCode, currency, previousAmount, amount, observedAt);

test("a price that moves and moves back is not a repricing", () => {
  const rows = [
    ultra("ch1", "CH", "CHF", 170, 150, "2026-12-11T06:38:43Z"),
    ultra("ch2", "CH", "CHF", 150, 170, "2026-12-12T06:49:52Z"),
    ultra("gb1", "GB", "GBP", 189.99, 119.99, "2026-12-06T16:57:39Z"),
    ultra("gb2", "GB", "GBP", 119.99, 189.99, "2026-12-06T18:08:47Z"),
  ];
  assert.deepEqual(selectOfficialPriceChanges(rows), []);
  // OpenAI Serbia read without VAT for seven weeks.
  const serbia = [
    change("rs1", "chatgpt-plus-monthly", "web", "RS", "EUR", 23, 19.17, "2026-09-28T17:46:18Z"),
    change("rs2", "chatgpt-plus-monthly", "web", "RS", "EUR", 19.17, 23, "2026-11-19T19:59:04Z"),
  ];
  assert.deepEqual(selectOfficialPriceChanges(serbia), []);
  // A rise after a cut to a new amount is two repricings.
  const steps = [ultra("a1", "BR", "BRL", 999.9, 1169.9, "2026-12-01T00:00:00Z"), ultra("a2", "BR", "BRL", 1169.9, 1099.9, "2026-12-09T00:00:00Z")];
  assert.deepEqual(selectOfficialPriceChanges(steps).map(row => row.id), ["a2", "a1"]);
});

test("a step between two amounts seen swapping elsewhere is the same two listings", () => {
  const rows = [
    ultra("to1", "TO", "USD", 199.99, 149.99, "2026-12-13T07:00:49Z"),
    ultra("to2", "TO", "USD", 149.99, 199.99, "2026-12-14T07:11:40Z"),
    // Mali has shown only the cheaper item since 12-05; nothing was repriced.
    ultra("ml", "ML", "USD", 199.99, 149.99, "2026-12-05T00:22:59Z"),
    // Same amounts in another currency, and another amount in the same currency, are separate.
    ultra("de", "DE", "EUR", 199.99, 149.99, "2026-12-05T00:22:59Z"),
    ultra("lv", "LV", "USD", 199.99, 164.99, "2026-12-04T20:51:13Z"),
  ];
  assert.deepEqual(selectOfficialPriceChanges(rows).map(row => row.id), ["de", "lv"]);
});

test("a reading no later collection has repeated waits", () => {
  const pending = { ...ultra("ly", "LY", "USD", 199.99, 149.99, "2026-12-15T03:46:14Z"), confirmed: false };
  assert.deepEqual(selectOfficialPriceChanges([pending, turkey]).map(row => row.id), ["a"]);
});

test("changes are worded with a sign and no false precision", () => {
  assert.equal(formatChangePercent(turkey.change), "+25%");
  assert.equal(formatChangePercent(mexico.change), "−14%");
  assert.equal(formatChangePercent(-0.091), "−9.1%");
  assert.equal(formatChangePercent(0.05), "+5%");
  assert.equal(formatOfficialAmount("IDR", 91000), "IDR 91,000");
  assert.equal(formatOfficialAmount("MXN", 343.97), "MXN 343.97");
});
