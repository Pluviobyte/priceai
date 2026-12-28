import test from "node:test";
import assert from "node:assert/strict";
import { API_MODEL_PRICES, API_PRICE_SOURCES, getApiModelPrices } from "./api-price-reference";
import { apiMonthlyCost, comparePlan, USAGE_PRESETS } from "./subscription-vs-api";

const model = (id: string) => API_MODEL_PRICES.find(item => item.id === id)!;
const preset = (key: string) => USAGE_PRESETS.find(item => item.key === key)!;

test("a month's API bill splits input into fresh and cached tokens", () => {
  // GPT-6.2 Sol: $2 in, $0.10 cached, $10 out.
  assert.equal(apiMonthlyCost(model("gpt-6.2-sol"), preset("chat")), 2 * 2 + 0.5 * 10);
  // 60M input, 80% cached: 12M fresh + 48M cached, plus 2M out.
  assert.equal(Number(apiMonthlyCost(model("gpt-6.2-sol"), preset("coding")).toFixed(2)), 12 * 2 + 48 * 0.1 + 2 * 10);
  // Claude Fable 5.2 at agent scale: 40M fresh at $8, 360M cached at $0.20, 12M out at $40.
  assert.equal(Number(apiMonthlyCost(model("claude-fable-5-2"), preset("agent")).toFixed(2)), 40 * 8 + 360 * 0.2 + 12 * 40);
});

test("nonsense input cannot produce a negative or unbounded bill", () => {
  const sol = model("gpt-6.2-sol");
  assert.equal(apiMonthlyCost(sol, { inputMillions: -5, outputMillions: Number.NaN, cachedShare: 3 }), 0);
  assert.equal(apiMonthlyCost(sol, { inputMillions: 10, outputMillions: 0, cachedShare: 2 }), 10 * 0.1);
});

test("the verdict names the cheaper side, the saving and the break-even multiple", () => {
  // Light chat on GPT-6.2 Sol costs $9 against a $20 plan.
  assert.deepEqual(comparePlan(9, 20), { cheaper: "api", saving: 11, breakEvenMultiple: 20 / 9 });
  assert.deepEqual(comparePlan(48, 20), { cheaper: "subscription", saving: 28, breakEvenMultiple: 20 / 48 });
  assert.deepEqual(comparePlan(20.1, 20), { cheaper: "even", saving: 0, breakEvenMultiple: 20 / 20.1 });
  assert.deepEqual(comparePlan(0, 20), { cheaper: "api", saving: 20, breakEvenMultiple: null });
});

test("every listed model has sane prices and a vendor with a source page", () => {
  for (const item of API_MODEL_PRICES) {
    assert.ok(item.input > 0 && item.output >= item.input && item.cachedInput > 0 && item.cachedInput < item.input, item.id);
    assert.match(API_PRICE_SOURCES[item.vendor].url, /^https:\/\//);
  }
  assert.equal(new Set(API_MODEL_PRICES.map(item => item.id)).size, API_MODEL_PRICES.length);
});

test("Gemini 3.8 Flash doubles automatically on 2027-01-01 UTC and drops the introductory note", () => {
  const before = getApiModelPrices(new Date("2026-12-31T23:59:59Z")).find(item => item.id === "gemini-3.8-flash")!;
  assert.equal(before.input, 0.75);
  assert.equal(before.cachedInput, 0.075);
  assert.equal(before.output, 3.75);
  assert.ok(before.surcharge);

  const after = getApiModelPrices(new Date("2027-01-01T00:00:00Z")).find(item => item.id === "gemini-3.8-flash")!;
  assert.equal(after.input, 1.5);
  assert.equal(after.cachedInput, 0.15);
  assert.equal(after.output, 7.5);
  assert.equal(after.surcharge, undefined);
});
