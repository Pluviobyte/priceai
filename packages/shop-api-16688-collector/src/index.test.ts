import assert from "node:assert/strict";
import test from "node:test";
import { Sixteen688ShopCollector, cleanText, stockFor } from "./index.js";

const context = { sourceId: "source", now: new Date("2026-09-08T08:00:00.000Z"), signal: new AbortController().signal };
const sample = {
  goods_no: "G95962661",
  name: "【全自动秒到】Claude MAX 5x 会员官方直充",
  description: "<p><span>自助激活</span></p><p>无售后</p>",
  price: 852,
  stock_available_quantity: -1,
  stock_available_status: "",
  delivery_method: 3,
  limit_quantity: 1,
  sales_count_text: "",
  promo_tags: [],
};

test("normalises a 16688 goods item into a raw offer", () => {
  const collector = new Sixteen688ShopCollector();
  const offer = collector.normalizeItem(sample, context);
  assert.equal(offer.sourceItemId, "G95962661");
  assert.equal(offer.price, "852");
  assert.equal(offer.currency, "CNY");
  assert.equal(offer.stockState, "unknown");
  assert.equal(offer.productUrl, "https://www.16688.store/goods/G95962661");
  assert.equal(offer.rawDescription, "自助激活\n无售后");
  assert.equal(offer.capturedAt, "2026-09-08T08:00:00.000Z");
});

test("stock mapping distinguishes counted, sold out and unknown stock", () => {
  assert.deepEqual(stockFor({ stock_available_quantity: 5 }), { stockState: "in_stock", stockCount: 5 });
  assert.deepEqual(stockFor({ stock_available_quantity: 0 }), { stockState: "out_of_stock", stockCount: 0 });
  assert.deepEqual(stockFor({ stock_available_quantity: -1, stock_available_status: "sold_out" }), { stockState: "out_of_stock" });
  assert.deepEqual(stockFor({ stock_available_quantity: -1 }), { stockState: "unknown" });
});

test("validation requires one complete page without duplicate goods numbers", () => {
  const collector = new Sixteen688ShopCollector();
  const complete = collector.validateSnapshot([{ items: [sample, { ...sample, goods_no: "G2" }], cursor: "1", expectedTotal: 2, rawPayloadHash: "x".repeat(16) }]);
  assert.equal(complete.completeSnapshot, true);
  assert.equal(complete.parsedTotal, 2);
  const duplicated = collector.validateSnapshot([{ items: [sample, sample], cursor: "1", expectedTotal: 2, rawPayloadHash: "x".repeat(16) }]);
  assert.equal(duplicated.completeSnapshot, false);
  assert.equal(duplicated.status, "partial");
  const broken = collector.validateSnapshot([{ items: [{ name: "no id" }], cursor: "1", rawPayloadHash: "x".repeat(16) }]);
  assert.equal(broken.status, "failed");
});

test("only 16688 shop and goods URLs are probed", () => {
  assert.deepEqual(Sixteen688ShopCollector.parseUrl(new URL("https://16688.com.cn/shop/S937885")), { kind: "shop", id: "S937885" });
  assert.deepEqual(Sixteen688ShopCollector.parseUrl(new URL("https://www.16688.com.cn/goods/G67930756")), { kind: "goods", id: "G67930756" });
  assert.deepEqual(Sixteen688ShopCollector.parseUrl(new URL("https://www.16688.store/shop/S937885")), { kind: "shop", id: "S937885" });
  assert.equal(Sixteen688ShopCollector.parseUrl(new URL("https://wzyp.cn/shop/S937885")), null);
  assert.equal(Sixteen688ShopCollector.parseUrl(new URL("https://www.16688.com.cn/source")), null);
});

const source = {
  platformKind: "shop_api_16688", platformMerchantId: "S937885", shopToken: "S937885",
  canonicalEntryUrl: "https://www.16688.com.cn/shop/S937885",
};

/** What fetch throws for a 301 when redirects are rejected. */
function redirected(): never {
  throw new TypeError("fetch failed", { cause: new Error("unexpected redirect") });
}

test("requests go to the primary domain first and redirects are never followed", async t => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  t.mock.method(globalThis, "fetch", async (url: URL | string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return Response.json({ code: 1, msg: "success", data: { list: [sample] } });
  });
  const page = await new Sixteen688ShopCollector().fetchCatalog(source, context);
  assert.equal(page.items.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "https://www.16688.store/shopApi/goods/list");
  assert.equal(calls[0]?.init.redirect, "error");
  const headers = new Headers(calls[0]?.init.headers);
  assert.equal(headers.get("origin"), "https://www.16688.store");
  assert.equal(headers.get("referer"), "https://www.16688.store/shop/S937885");
});

test("when 16688.store redirects back to 16688.com.cn the shop is still collected, and that domain is used from then on", async t => {
  // 2026-12-02: www.16688.store started answering 301 to www.16688.com.cn and
  // every 16688 crawl failed with "fetch failed" for five days.
  const calls: Array<{ url: string; init: RequestInit }> = [];
  t.mock.method(globalThis, "fetch", async (url: URL | string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    if (new URL(String(url)).hostname !== "www.16688.com.cn") redirected();
    return Response.json({ code: 1, msg: "success", data: { list: [sample] } });
  });
  const collector = new Sixteen688ShopCollector();
  const page = await collector.fetchCatalog(source, context);
  assert.equal(page.items.length, 1);
  assert.deepEqual(calls.map(call => call.url), [
    "https://www.16688.store/shopApi/goods/list",
    "https://www.16688.com.cn/shopApi/goods/list",
  ]);
  const retried = new Headers(calls[1]?.init.headers);
  assert.equal(calls[1]?.init.redirect, "error");
  assert.equal(calls[1]?.init.method, "POST");
  assert.equal(retried.get("origin"), "https://www.16688.com.cn");
  assert.equal(retried.get("referer"), "https://www.16688.com.cn/shop/S937885");

  // The answering domain is remembered: no second trip through the redirect.
  await collector.fetchCatalog(source, context);
  assert.equal(calls.length, 3);
  assert.equal(calls[2]?.url, "https://www.16688.com.cn/shopApi/goods/list");

  // Goods links point at the domain that serves them.
  assert.equal(collector.normalizeItem(sample, context).productUrl, "https://www.16688.com.cn/goods/G95962661");
});

test("the collector moves again when the platform moves again", async t => {
  let live = "www.16688.com.cn";
  const hosts: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL | string) => {
    const host = new URL(String(url)).hostname;
    hosts.push(host);
    if (host !== live) redirected();
    return Response.json({ code: 1, msg: "success", data: { list: [sample] } });
  });
  const collector = new Sixteen688ShopCollector();
  await collector.fetchCatalog(source, context);
  live = "www.16688.store";
  hosts.length = 0;
  await collector.fetchCatalog(source, context);
  assert.deepEqual(hosts, ["www.16688.com.cn", "www.16688.store"]);
  assert.equal(collector.normalizeItem(sample, context).productUrl, "https://www.16688.store/goods/G95962661");
});

test("a shop identity resolved through the fallback domain links to that domain", async t => {
  t.mock.method(globalThis, "fetch", async (url: URL | string) => {
    if (new URL(String(url)).hostname !== "www.16688.com.cn") redirected();
    return Response.json({ code: 1, msg: "success", data: { shop_no: "S937885", name: "52XUEAI" } });
  });
  const identity = await new Sixteen688ShopCollector().resolveSourceIdentity(new URL("https://www.16688.store/shop/S937885"), context.signal);
  assert.equal(identity.platformMerchantId, "S937885");
  assert.equal(identity.canonicalEntryUrl, "https://www.16688.com.cn/shop/S937885");
});

test("rejections, rate limits and server errors are not retried on the other domains", async t => {
  const cases: Array<{ answer: () => Response; error: RegExp }> = [
    { answer: () => Response.json({ code: 0, msg: "店铺已打烊" }), error: /shop_api_16688_rejected:店铺已打烊/ },
    { answer: () => new Response("busy", { status: 503 }), error: /shop_api_16688_http_503/ },
    { answer: () => new Response("<html>访问验证</html>", { status: 200, headers: { "content-type": "text/html" } }), error: /waf_challenge/ },
  ];
  const throttle = { run: (_host: string, work: () => Promise<unknown>) => work(), cooldown: () => undefined };
  for (const { answer, error } of cases) {
    const calls: string[] = [];
    const mock = t.mock.method(globalThis, "fetch", async (url: URL | string) => {
      calls.push(String(url));
      return answer();
    });
    await assert.rejects(new Sixteen688ShopCollector({ throttle: throttle as never }).fetchCatalog(source, context), error);
    assert.equal(calls.length, 1, `${error} was retried on another domain`);
    mock.mock.restore();
  }
});

test("when every domain redirects the crawl fails instead of looping", async t => {
  const hosts: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL | string) => {
    hosts.push(new URL(String(url)).hostname);
    redirected();
  });
  await assert.rejects(new Sixteen688ShopCollector().fetchCatalog(source, context), /fetch failed/);
  assert.deepEqual(hosts, ["www.16688.store", "www.16688.com.cn", "16688.store", "16688.com.cn"]);
});

test("html cleanup keeps paragraph breaks", () => {
  assert.equal(cleanText("<h1>标题</h1><p>第一行</p><p>第二行&nbsp;end</p>"), "标题\n第一行\n第二行 end");
});
