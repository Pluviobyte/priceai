import test from "node:test";
import assert from "node:assert/strict";
import { escapeXml, mergeFeedItems, officialChangeItem, priceDropItem, renderRss } from "./change-feed";
import type { OfficialPriceChange } from "./official-price-changes";
import type { PublicPriceDrop } from "./price-drops";

const origin = "https://priceai.io";
const drop: PublicPriceDrop = {
  offerId: "0b7f0c0e-1111-4222-8333-444455556666", productSlug: "chatgpt-plus", productName: "ChatGPT Plus",
  merchantName: "玩偶小铺 <AI & 订阅>", offerMode: "recharge", price: 26, previousPrice: 36,
  observedAt: new Date("2026-12-04T04:16:00Z"),
};
const official: OfficialPriceChange = {
  id: "h-1", officialPriceId: "p-1", vendor: "google", planCode: "google-ai-plus-monthly", planName: "Google AI Plus", billingPeriod: "month",
  channel: "app_store", countryCode: "TR", currency: "TRY", previousAmount: 199.99, amount: 249.99,
  change: 249.99 / 199.99 - 1, observedAt: new Date("2026-12-04T03:10:00Z"), previousObservedAt: null, confirmed: true,
};

test("a price drop names the product, the step and the shop, and links to the product page", () => {
  const item = priceDropItem(drop, origin);
  assert.equal(item.title, "ChatGPT Plus 降价 28%：¥36 → ¥26（玩偶小铺 <AI & 订阅>）");
  assert.equal(item.link, "https://priceai.io/products/chatgpt-plus");
  assert.match(item.description, /自己账号代充/);
  // A later drop of the same offer is a new entry for the reader.
  assert.notEqual(item.guid, priceDropItem({ ...drop, observedAt: new Date("2026-12-09T00:00:00Z") }, origin).guid);
});

test("an official change says where, by how much, and that it may not be a repricing", () => {
  const item = officialChangeItem(official, origin);
  assert.equal(item.title, "Google AI Plus 土耳其 iOS Store标价上调 25%：TRY 199.99 → TRY 249.99");
  assert.equal(item.link, "https://priceai.io/official-prices/google__google-ai-plus-monthly");
  assert.match(item.description, /含税口径/);
});

test("the feed is well-formed XML with shop text escaped and newest first", () => {
  const items = mergeFeedItems([[officialChangeItem(official, origin)], [priceDropItem(drop, origin)]], 10);
  assert.deepEqual(items.map(item => item.guid.split(":")[0]), ["drop", "official"]);
  assert.equal(mergeFeedItems([items], 1).length, 1);
  const xml = renderRss({ title: "PriceAI 价格异动", link: `${origin}/changes`, selfLink: `${origin}/changes/rss.xml`, description: "d", items });
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<rss version="2\.0"/);
  assert.match(xml, /玩偶小铺 &lt;AI &amp; 订阅&gt;/);
  assert.doesNotMatch(xml, /<AI & 订阅>/);
  assert.match(xml, /<pubDate>Fri, 04 Dec 2026 04:16:00 GMT<\/pubDate>/);
  assert.match(xml, /<lastBuildDate>Fri, 04 Dec 2026 04:16:00 GMT<\/lastBuildDate>/);
  assert.equal(xml.match(/<item>/g)?.length, 2);
});

test("control characters from scraped titles cannot break the document", () => {
  assert.equal(escapeXml("a\u0000b\u0008c\u001f\"'"), "abc&quot;&apos;");
  assert.equal(escapeXml("换行\n保留 🙂"), "换行\n保留 🙂");
});
