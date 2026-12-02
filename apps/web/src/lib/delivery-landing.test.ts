import assert from "node:assert/strict";
import test from "node:test";
import { OFFICIAL_SUBSCRIPTION_PLAN_CATALOG } from "@price-radar/price-channels/subscription-catalog";
import {
  DELIVERY_KINDS, LANDING_PRODUCTS, allLandings, commonPriceRange, deliveryKind, isIndexableLanding, landingDescription,
  landingHeading, landingOfficialHref, landingPath, landingProduct, landingSummary, landingTitle, type DeliveryLandingStats,
} from "./delivery-landing";
import { DELIVERY_FAMILY_OF } from "./home-snapshot";

const stats: DeliveryLandingStats = { total: 2703, available: 2252, shops: 429, lowerQuartile: 122.1, median: 132, upperQuartile: 145.01, latest: new Date("2026-12-02T02:00:00Z") };
const plus = LANDING_PRODUCTS["chatgpt-plus"]!;

test("the title leads with the phrase people search and names the other spelling once", () => {
  assert.equal(landingTitle("ChatGPT Plus", DELIVERY_KINDS.recharge, plus), "ChatGPT Plus 代充价格对比：GPT Plus 充值渠道报价 | PriceAI");
  assert.equal(landingTitle("ChatGPT Plus", DELIVERY_KINDS.account, plus), "ChatGPT Plus 成品号价格对比：GPT Plus 账号购买渠道报价 | PriceAI");
  assert.equal(landingTitle("Claude Pro", DELIVERY_KINDS.recharge, LANDING_PRODUCTS["claude-pro"]!), "Claude Pro 代充价格对比：充值渠道报价 | PriceAI");
  assert.equal(landingHeading("Claude Pro", DELIVERY_KINDS.account), "Claude Pro 成品号价格对比");
});

test("recharge and finished accounts are different deliveries with their own pages", () => {
  assert.equal(DELIVERY_KINDS.recharge.mode, "recharge");
  assert.equal(DELIVERY_KINDS.account.mode, "finished_account");
  assert.equal(DELIVERY_FAMILY_OF[DELIVERY_KINDS.recharge.mode], "own-account");
  assert.equal(DELIVERY_FAMILY_OF[DELIVERY_KINDS.account.mode], "handed-over");
  assert.equal(landingPath("chatgpt-plus", "recharge"), "/products/chatgpt-plus/recharge");
  assert.equal(allLandings().length, Object.keys(LANDING_PRODUCTS).length * 2);
});

test("only listed products and known deliveries resolve", () => {
  assert.equal(deliveryKind("recharge")?.label, "代充");
  assert.equal(deliveryKind("finished_account"), null);
  assert.equal(deliveryKind("constructor"), null);
  assert.equal(landingProduct("chatgpt-plus"), plus);
  assert.equal(landingProduct("resource-gmail"), null);
  assert.equal(landingProduct("toString"), null);
});

test("every landing product points at an official plan that exists", () => {
  for (const [slug, product] of Object.entries(LANDING_PRODUCTS)) {
    const plan = OFFICIAL_SUBSCRIPTION_PLAN_CATALOG.find(item => item.vendor === product.official.vendor && item.planCode === product.official.planCode);
    assert.ok(plan, `${slug} has no official plan`);
    assert.equal(landingOfficialHref(product), `/official-prices/${product.official.vendor}__${product.official.planCode}`);
  }
});

test("the summary quotes the middle of the market, not the cheapest listing", () => {
  assert.equal(commonPriceRange(stats), "¥122–¥145");
  assert.equal(commonPriceRange({ ...stats, lowerQuartile: 33.8, upperQuartile: 88 }), "¥33.8–¥88");
  assert.equal(commonPriceRange({ ...stats, lowerQuartile: 660, upperQuartile: 660 }), "¥660");
  assert.equal(commonPriceRange({ ...stats, lowerQuartile: null, upperQuartile: null }), null);
  assert.equal(landingSummary("ChatGPT Plus", DELIVERY_KINDS.recharge, stats), "当前收录 429 家店铺的 ChatGPT Plus 代充报价，有货 2252 条，一半的报价在 ¥122–¥145 之间。");
  assert.equal(landingSummary("ChatGPT Plus", DELIVERY_KINDS.recharge, { ...stats, available: 0 }), "当前没有有货的 ChatGPT Plus 代充报价。");
});

test("the description carries live figures only when there are any", () => {
  assert.equal(landingDescription("ChatGPT Plus", DELIVERY_KINDS.recharge, plus, stats),
    "对比各渠道的 ChatGPT Plus 代充价格（也叫 GPT Plus 代充）。当前收录 429 家店铺的 ChatGPT Plus 代充报价，有货 2252 条，一半的报价在 ¥122–¥145 之间。每条报价附原始商品名、库存、质保和更新时间。");
  const quiet = "对比各渠道的 Claude Pro 成品号价格。每条报价附原始商品名、库存、质保和更新时间。";
  assert.equal(landingDescription("Claude Pro", DELIVERY_KINDS.account, LANDING_PRODUCTS["claude-pro"]!, null), quiet);
  assert.equal(landingDescription("Claude Pro", DELIVERY_KINDS.account, LANDING_PRODUCTS["claude-pro"]!, { ...stats, available: 0 }), quiet);
});

test("a page needs a handful of in-stock offers to be indexed", () => {
  assert.equal(isIndexableLanding({ available: 5 }), true);
  assert.equal(isIndexableLanding({ available: 4 }), false);
  assert.equal(isIndexableLanding(undefined), false);
});
