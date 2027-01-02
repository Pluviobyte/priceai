import assert from "node:assert/strict";
import test from "node:test";
import type { DeliveryLandingStats } from "./delivery-landing";
import { productDescription, productTitle } from "./product-seo";

const makeStats = (available: number, shops: number, low: number, high: number): DeliveryLandingStats => ({
  total: available,
  available,
  shops,
  compared: 50,
  lowerQuartile: low,
  median: (low + high) / 2,
  upperQuartile: high,
  latest: new Date("2027-01-02T00:00:00Z"),
});

test("high-demand account products lead with buyer purchase intent and live count", () => {
  assert.equal(
    productTitle({ slug: "gemini-account", name: "Gemini 账号", family: "account" }, { available: 186 }),
    "Gemini 账号购买与价格对比（现货 186 条）：Google Gemini 成品号实时报价 | PriceAI",
  );
  assert.equal(
    productTitle({ slug: "resource-gmail", name: "Gmail 邮箱", family: "email" }, { available: 420 }),
    "Google 邮箱 / Gmail 账号购买与价格对比（现货 420 条）：谷歌邮箱成品号实时报价 | PriceAI",
  );
  assert.match(
    productDescription({ slug: "gemini-account", name: "Gemini 账号", family: "account" }, { available: 186 }),
    /^实时收录 186 条 Gemini 账号 现货报价。汇总 Gemini 账号（Google Gemini 成品号）/,
  );
});

test("subscription products lead with searched name and live recharge range", () => {
  const recharge = makeStats(320, 82, 110, 138);
  const account = makeStats(140, 45, 58, 86);
  assert.equal(
    productTitle({ slug: "gemini-pro", name: "Google AI Pro", family: "subscription" }, { available: 460, shops: 95, rechargeStats: recharge, accountStats: account }),
    "Gemini Pro 价格对比（代充月付 ¥110–¥138）：Google AI Pro 代充与成品号报价 | PriceAI",
  );
  assert.equal(
    productTitle({ slug: "supergrok", name: "Grok Premium", family: "subscription" }, { available: 210, shops: 60, rechargeStats: makeStats(120, 40, 190, 220) }),
    "SuperGrok 价格对比（代充月付 ¥190–¥220）：Grok Premium 代充与成品号报价 | PriceAI",
  );
  assert.match(
    productDescription({ slug: "gemini-pro", name: "Google AI Pro", family: "subscription" }, { available: 460, shops: 95, rechargeStats: recharge, accountStats: account }),
    /^实时收录 95 家卡网 460 条 Gemini Pro 现货报价，代充月付常见价 ¥110–¥138，成品号月付常见价 ¥58–¥86。/,
  );
});

test("falls back cleanly when live stats are unavailable", () => {
  assert.equal(
    productTitle({ slug: "cursor-pro", name: "Cursor Pro", family: "subscription" }, null),
    "Cursor Pro 价格对比：渠道报价 | PriceAI",
  );
  assert.equal(
    productTitle({ slug: "cursor-pro", name: "Cursor Pro", family: "subscription" }, { available: 48 }),
    "Cursor Pro 价格对比（现货 48 条）：渠道报价 | PriceAI",
  );
});
