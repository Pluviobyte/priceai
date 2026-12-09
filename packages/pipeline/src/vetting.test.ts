import assert from "node:assert/strict";
import test from "node:test";
import type { RawOfferInput } from "@price-radar/schema";
import { buildSourceQualityProfile, catalogHasSimilarTitle, decideVetting, unavailableStorefront, transientProbeFailure, type SourceQualityProfile } from "./vetting.js";
import { jaccard, tokens } from "./quality.js";

function item(title: string, price: string, extra: Partial<RawOfferInput> = {}): RawOfferInput {
  return {
    sourceItemId: title,
    rawTitle: title,
    rawPriceText: price,
    price,
    currency: "CNY",
    stockState: "in_stock",
    productUrl: "https://wzyp.cn/item/x",
    capturedAt: "2026-09-08T00:00:00.000Z",
    rawPayloadHash: "h".repeat(16),
    ...extra,
  };
}

const baseProfile: SourceQualityProfile = {
  itemCount: 10, aiRelevantCount: 6, aiConfidentCount: 5, aiRelevantShare: 0.6, inStockCount: 8, outOfStockShare: 0.2, noWarrantyShare: 0.3,
  riskFactCount: 3, contactPresent: true, priceOutlierShare: null, priceComparableCount: 0, catalogOverlapMax: 0.1, catalogOverlapSourceId: "other", merchantCreatedAt: null, products: { "chatgpt-plus": 6 },
};

test("profiles count AI relevant items, stock, warranty wording and contacts", () => {
  const items = [
    item("ChatGPT Plus 一个月 代充 无质保 QQ:123456789", "23"),
    item("Claude Pro 月付 成品号", "67", { stockState: "out_of_stock" }),
    item("谷歌邮箱 老号", "3"),
    item("Steam 游戏充值卡", "50"),
  ];
  const profile = buildSourceQualityProfile(items, { comparables: new Map(), otherCatalogs: [] });
  assert.equal(profile.itemCount, 4);
  assert.equal(profile.aiRelevantCount >= 2, true);
  assert.equal(profile.inStockCount, 3);
  assert.equal(profile.outOfStockShare, 0.25);
  assert.equal(profile.contactPresent, true);
  assert.ok(profile.noWarrantyShare > 0);
  assert.ok(profile.products["chatgpt-plus"]);
});

test("profiles flag catalogs copied from an existing source and prices far below market", () => {
  const titles = ["ChatGPT Plus 一个月 代充 首登质保", "ChatGPT Pro 5x 成品号 质保7天", "Claude Pro 月付 直充"];
  const items = titles.map((title) => item(title, "1"));
  const profile = buildSourceQualityProfile(items, {
    comparables: new Map([["chatgpt-plus", [20, 22, 23, 25, 26]], ["chatgpt-pro-5x", [400, 420, 450, 460, 480]], ["claude-pro", [60, 65, 67, 70, 72]]]),
    otherCatalogs: [{ sourceId: "mirror", titleTokens: titles.map(tokens) }, { sourceId: "unrelated", titleTokens: [tokens("Gemini Pro 年卡")] }],
  });
  assert.equal(profile.catalogOverlapMax, 1);
  assert.equal(profile.catalogOverlapSourceId, "mirror");
  assert.equal(profile.priceComparableCount, 3);
  assert.equal(profile.priceOutlierShare, 1);
  const decision = decideVetting(profile, { complete: true, status: "success" });
  assert.equal(decision.verdict, "review");
  assert.ok(decision.reasons.some((reason) => reason.startsWith("catalog_mirror_suspected")));
  assert.ok(decision.reasons.includes("prices_far_below_market"));
});

test("verdicts: incomplete trial → review, empty or non-AI catalog → rejected with retry, good catalog → approved", () => {
  assert.equal(decideVetting(baseProfile, { complete: false, status: "partial" }).verdict, "review");
  const empty = decideVetting({ ...baseProfile, itemCount: 0, aiRelevantCount: 0 }, { complete: true, status: "success" });
  assert.equal(empty.verdict, "rejected");
  assert.equal(empty.retryAfterDays, 30);
  const nonAi = decideVetting({ ...baseProfile, aiRelevantCount: 0, aiRelevantShare: 0 }, { complete: true, status: "success" });
  assert.deepEqual(nonAi.reasons, ["no_ai_relevant_items"]);
  const good = decideVetting(baseProfile, { complete: true, status: "success" });
  assert.equal(good.verdict, "approved");
  const thin = decideVetting({ ...baseProfile, itemCount: 40, aiRelevantCount: 2, aiConfidentCount: 2, aiRelevantShare: 0.05 }, { complete: true, status: "success" });
  assert.equal(thin.verdict, "approved");
});


test("low confidence AI matches never enable a source automatically", () => {
  const decision = decideVetting({ ...baseProfile, aiConfidentCount: 0 }, { complete: true, status: "success" });
  assert.equal(decision.verdict, "review");
  assert.ok(decision.reasons.includes("no_confident_ai_matches"));
});


test("one confident product admits a mixed catalog without bypassing risk or completeness",()=>{
 const mixed={...baseProfile,itemCount:100,aiRelevantCount:1,aiConfidentCount:1,aiRelevantShare:0.01};
 assert.equal(decideVetting(mixed,{complete:true,status:'success'}).verdict,'approved');
 assert.equal(decideVetting(mixed,{complete:false,status:'partial'}).verdict,'review');
 assert.equal(decideVetting({...mixed,catalogOverlapMax:0.95},{complete:true,status:'success'}).verdict,'review');
 assert.equal(decideVetting({...mixed,priceComparableCount:3,priceOutlierShare:1},{complete:true,status:'success'}).verdict,'review');
});
test("business unavailability and aborted probes are not missing adapters",()=>{
 for(const message of ['商品未上架','商家已被关闭交易','商家已注销','该商家已被封禁','店铺已打烊'])assert.equal(unavailableStorefront('shop_api_rejected:'+message),true);
 assert.equal(unavailableStorefront('shop_api_16688_rejected:店铺已打烊'),true);
 assert.equal(unavailableStorefront('shop_api_not_json'),false);
 for(const message of ['This operation was aborted','The operation was aborted','shop_api_http_503'])assert.equal(transientProbeFailure(message),true);
 assert.equal(transientProbeFailure('shop_api_http_404'),false);
});

test("goods sold beside AI plans have a shelf but do not make a shop an AI shop", () => {
  // Production titles. Each is listed, and none says the shop sells AI services.
  const sideline = [
    item("TG账号(Telegram账号,飞机号,电报号)|美国|精品", "9.9"),
    item("Instagram账号 - 手动发布美国5 个帖子", "31.72"),
    item("VISA 0刀虚拟卡", "8.42"),
    item("苹果礼品卡iTunes Gift Card-500里拉", "107"),
    item("多邻国Super会员｜个人版 ｜月卡兑换｜稳定不掉线（质保24小时）", "1.1"),
  ];
  const profile = buildSourceQualityProfile(sideline, { comparables: new Map(), otherCatalogs: [] });
  assert.equal(profile.aiRelevantCount, 0);
  assert.equal(profile.aiConfidentCount, 0);
  assert.equal(Object.keys(profile.products).length, 5, "every one of them still lands on a product");
  // Beside real AI goods they neither add to nor take away from the count.
  const mixed = buildSourceQualityProfile([...sideline, item("ChatGPT Plus 一个月 代充", "23"), item("Claude kyc认证 高质量 美区｜不过不收费", "520")],
    { comparables: new Map(), otherCatalogs: [] });
  assert.equal(mixed.aiRelevantCount, 2);
});

test("the indexed title lookup answers exactly as comparing every pair of titles", () => {
  // Deterministic generator: the same catalogues on every run.
  let seed = 20261209;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
  const words = ["chatgpt", "plus", "pro", "claude", "gemini", "grok", "成品号", "代充", "质保", "月卡", "年卡", "独享", "共享", "team", "max", "5x", "20x", "首登", "直充", "api", "key", "账号", "一个月", "三个月", "ultra", "cursor", "copilot", "midjourney", "suno", "perplexity"];
  const title = () => Array.from({ length: 1 + Math.floor(random() * 9) }, () => pick(words)).join(" ");
  // A near copy changes, drops or adds one word, so many pairs sit right around the threshold.
  const vary = (value: string) => {
    const parts = value.split(" ");
    const choice = random();
    if (choice < 0.3) return value;
    if (choice < 0.55) parts[Math.floor(random() * parts.length)] = pick(words);
    else if (choice < 0.8) parts.push(pick(words));
    else if (parts.length > 1) parts.splice(Math.floor(random() * parts.length), 1);
    return parts.join(" ");
  };
  const mine = Array.from({ length: 120 }, title);
  const catalogs = Array.from({ length: 40 }, (_, index) => ({
    sourceId: `source-${index}`,
    titleTokens: Array.from({ length: Math.floor(random() * 60) }, () => tokens(random() < 0.4 ? vary(pick(mine)) : title())),
  }));
  let similar = 0;
  for (const value of [...mine, "", "   ", "独一无二的标题"]) {
    const own = tokens(value);
    for (const catalog of catalogs) {
      const expected = catalog.titleTokens.some((candidate) => jaccard(own, candidate) >= 0.85);
      assert.equal(catalogHasSimilarTitle(own, catalog), expected, `${value} against ${catalog.sourceId}`);
      if (expected) similar += 1;
    }
  }
  // The generator must exercise both answers, or the comparison proves nothing.
  assert.ok(similar > 200 && similar < mine.length * catalogs.length - 200, String(similar));

  // Exactly at the threshold: 17 shared tokens out of a union of 20 is 0.85 and counts.
  const letters = Array.from({ length: 21 }, (_, index) => `t${index}`);
  const twenty = new Set(letters.slice(0, 20));
  assert.equal(catalogHasSimilarTitle(twenty, { sourceId: "edge", titleTokens: [new Set(letters.slice(0, 17))] }), true);
  assert.equal(catalogHasSimilarTitle(twenty, { sourceId: "edge", titleTokens: [new Set(letters.slice(0, 16))] }), false);
  assert.equal(catalogHasSimilarTitle(twenty, { sourceId: "edge", titleTokens: [new Set([...letters.slice(0, 17), "t20"])] }), false);
  assert.equal(catalogHasSimilarTitle(twenty, { sourceId: "empty", titleTokens: [] }), false);
});
