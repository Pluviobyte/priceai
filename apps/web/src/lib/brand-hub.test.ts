import assert from "node:assert/strict";
import test from "node:test";
import { OFFICIAL_SUBSCRIPTION_PLAN_CATALOG } from "@price-radar/price-channels/subscription-catalog";
import {
  BRAND_HUBS, brandHub, brandHubPath, hubDeliveryCell, hubDescription, hubHeading, hubSummary, hubTierLandingHref, hubTierOffers,
  hubTierOfficialHref, hubTiersWithData, hubTitle, isIndexableHub, type HubTierFacts,
} from "./brand-hub";
import { officialFacts } from "./brand-hub-data";
import type { DeliveryLandingStats } from "./delivery-landing";
import type { OfficialSubscriptionPrice } from "./public-pricing";

const openai = BRAND_HUBS.openai!;
const stats = (available: number, compared: number, low: number, high: number): DeliveryLandingStats => ({
  total: available, available, shops: 40, compared, lowerQuartile: low, median: (low + high) / 2, upperQuartile: high, latest: new Date("2026-12-15T00:00:00Z"),
});
const empty: HubTierFacts = { usPrice: null, usCny: null, lowest: null, recharge: null, account: null };

test("the hub answers the price of every tier by the name people search", () => {
  assert.equal(hubTitle(openai), "ChatGPT 会员价格对比：Go、Plus、Pro 各档官方价、代充价 | PriceAI");
  assert.equal(
    hubTitle(openai, new Map([["chatgpt-plus", { ...empty, recharge: stats(900, 300, 122, 145) }]])),
    "ChatGPT 会员价格（Plus 代充 ¥122–¥145）：Go、Plus、Pro 官方与卡网比价 | PriceAI",
  );
  assert.equal(hubHeading(openai), "ChatGPT 会员价格：Go、Plus、Pro 各档多少钱");
  assert.match(hubDescription(openai, null), /^ChatGPT（GPT 会员）各档价格一览/);
  assert.match(
    hubDescription(openai, new Map([["chatgpt-plus", { ...empty, usPrice: "$20", recharge: stats(900, 300, 122, 145) }]])),
    /^Plus 官网 \$20\/月，代充常见 ¥122–¥145。ChatGPT（GPT 会员）各档价格一览/,
  );
  const google = BRAND_HUBS.google!;
  assert.equal(hubTitle(google), "Gemini 会员价格对比：Plus、Pro、Ultra 各档官方价、代充价 | PriceAI");
  assert.equal(hubHeading(google), "Gemini 会员价格：Plus、Pro、Ultra 各档多少钱");
  const anthropic = BRAND_HUBS.anthropic!;
  assert.equal(hubTitle(anthropic), "Claude 会员价格对比：Pro、Max、Ultra 各档官方价、代充价 | PriceAI");
  assert.equal(hubHeading(anthropic), "Claude 会员价格：Pro、Max、Ultra 各档多少钱");
  const xai = BRAND_HUBS.xai!;
  assert.equal(hubTitle(xai), "Grok 会员价格对比：Plus、Premium、Super、Ultra 各档官方价、代充价 | PriceAI");
  assert.equal(hubHeading(xai), "Grok 会员价格：Plus、Premium、Super、Ultra 各档多少钱");
});

test("a hub is found by its path in any case, other brands are not hubs", () => {
  assert.equal(brandHub("openai"), openai);
  assert.equal(brandHub("OpenAI"), openai);
  assert.equal(brandHub("google"), BRAND_HUBS.google);
  assert.equal(brandHub("Anthropic"), BRAND_HUBS.anthropic);
  assert.equal(brandHub("xAI"), BRAND_HUBS.xai);
  assert.equal(brandHub("zzznotabrand"), null);
  assert.equal(brandHub("constructor"), null);
  assert.equal(brandHubPath(openai), "/brands/openai");
  assert.equal(brandHubPath(BRAND_HUBS.google!), "/brands/google");
  assert.equal(brandHubPath(BRAND_HUBS.anthropic!), "/brands/anthropic");
  assert.equal(brandHubPath(BRAND_HUBS.xai!), "/brands/xai");
});

test("every tier points at an official plan that exists", () => {
  for (const hub of Object.values(BRAND_HUBS)) {
    for (const tier of hub.tiers) {
      assert.ok(OFFICIAL_SUBSCRIPTION_PLAN_CATALOG.some(plan => plan.vendor === tier.official.vendor && plan.planCode === tier.official.planCode), tier.slug);
    }
  }
  assert.equal(hubTierOfficialHref(openai.tiers[1]!), "/official-prices/openai__chatgpt-plus-monthly");
});

test("a delivery shows its common price only when enough offers compare", () => {
  assert.equal(hubDeliveryCell(stats(900, 300, 122, 145)), "¥122–¥145");
  assert.equal(hubDeliveryCell(stats(6, 3, 100, 120)), "—");
  assert.equal(hubDeliveryCell(null), "—");
  assert.equal(hubTierOffers({ ...empty, recharge: stats(900, 300, 122, 145), account: stats(100, 30, 50, 80) }), 1000);
});

test("only tiers with a landing page worth showing link to it", () => {
  const plus = openai.tiers.find(tier => tier.slug === "chatgpt-plus")!;
  const go = openai.tiers.find(tier => tier.slug === "chatgpt-go")!;
  const grokSuper = BRAND_HUBS.xai!.tiers.find(tier => tier.slug === "grok-super")!;
  assert.equal(hubTierLandingHref(plus, "recharge", stats(900, 300, 122, 145)), "/products/chatgpt-plus/recharge");
  assert.equal(hubTierLandingHref(plus, "recharge", stats(2, 1, 122, 145)), null);
  assert.equal(hubTierLandingHref(go, "recharge", stats(900, 300, 30, 40)), "/products/chatgpt-go/recharge");
  assert.equal(hubTierLandingHref(grokSuper, "recharge", stats(900, 300, 500, 600)), null);
});

test("the summary names the first tiers with their official and recharge prices", () => {
  const facts = new Map<string, HubTierFacts>([
    ["chatgpt-go", { ...empty, usPrice: "$8" }],
    ["chatgpt-plus", { ...empty, usPrice: "$20", recharge: stats(900, 300, 122, 145) }],
    ["chatgpt-pro-5x", { ...empty, usPrice: "$100", recharge: stats(6, 2, 500, 600) }],
  ]);
  assert.equal(hubSummary(openai, facts), "Go 官网 $8/月；Plus 官网 $20/月，代充常见 ¥122–¥145；Pro 5x 官网 $100/月。");
  assert.equal(hubSummary(openai, new Map()), "");
});

test("the hub leaves the index when fewer than three tiers have anything to show, not when a read fails", () => {
  const facts = new Map<string, HubTierFacts>([
    ["chatgpt-plus", { ...empty, usPrice: "$20" }],
    ["chatgpt-pro-5x", { ...empty, recharge: stats(900, 300, 122, 145) }],
    ["chatgpt-pro-20x", { ...empty, recharge: stats(6, 2, 1, 2) }],
  ]);
  assert.equal(hubTiersWithData(openai, facts), 2);
  assert.equal(isIndexableHub(openai, facts), false);
  facts.set("chatgpt-go", { ...empty, lowest: { region: "印度", cny: 30, viaStore: false } });
  assert.equal(isIndexableHub(openai, facts), true);
  assert.equal(isIndexableHub(openai, null), true);
});

const now = Date.parse("2026-12-15T00:00:00Z");
const price = (countryCode: string, channel: string, currency: string, amount: number, cny: number): OfficialSubscriptionPrice => ({
  id: `${countryCode}-${channel}`, vendor: "openai", planCode: "chatgpt-plus-monthly", planName: "ChatGPT Plus", billingPeriod: "month", channel, countryCode, currency,
  priceKind: "exact", amount: String(amount), lowerAmount: null, upperAmount: null, cnyEstimate: String(cny), rawPlanName: "ChatGPT Plus", appId: null,
  evidenceUrl: "https://example.com", verifiedAt: new Date(now - 3_600_000), exchangeRateDate: "2026-12-14", exchangeRateUrl: null, historyCount: 1, billingVerified: true,
  evidence: { billingPeriod: "month", billingEvidenceUrl: "https://example.com/billing" },
});

test("the official side shows the US site's price and the cheapest comparable region", () => {
  const facts = officialFacts([price("US", "web", "USD", 20, 142), price("IN", "web", "INR", 1999, 160), price("NG", "app_store", "NGN", 15000, 70)], now);
  assert.equal(facts.usPrice, "$20");
  assert.equal(facts.usCny, 142);
  assert.ok(facts.lowest);
  assert.equal(facts.lowest!.cny, 70);
  assert.equal(facts.lowest!.viaStore, true);
});

test("when the US is itself the cheapest, no separate lowest region is shown", () => {
  const facts = officialFacts([price("US", "web", "USD", 20, 142), price("GB", "web", "GBP", 20, 190)], now);
  assert.equal(facts.usPrice, "$20");
  assert.equal(facts.lowest, null);
});
