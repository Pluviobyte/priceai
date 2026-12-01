import assert from "node:assert/strict";
import test from "node:test";
import { KamiCollector, declaredCurrency, toYuan } from "./index.js";

const origin = "https://shop.example";
const source = {
  platformKind: "kami",
  platformMerchantId: "shop.example",
  canonicalEntryUrl: `${origin}/`,
  merchantName: "Example",
} as const;
const context = { sourceId: "source", now: new Date("2026-12-01T12:00:00.000Z"), signal: new AbortController().signal };

// The declaration as storefronts print it, between its neighbouring calls.
const homepage = (currency: string) =>
  `<html><title>Example</title><script>setVar("LANGUAGES",[{"code":"ko","active":false}]);${currency}setVar("CAT_ID",0);</script></html>`;
const USD = 'setVar("CURRENCY",{"code":"USD","symbol":"$","rate":"6.66","decimals":2});';
const YUAN = 'setVar("CURRENCY",{"code":"CNY","symbol":"\\u00a5","rate":"1","decimals":2});';

const goods = [
  { id: 12, name: "ChatGPT Pro 20x 成品号", price: 87.7, stock: 3, status: 1, category: { name: "ChatGPT" } },
  { id: 13, name: "ChatGPT Go 兑换码｜自动发码", price: "5.70", stock: 0, status: 1 },
];

/** Serves one shop: its homepage, and its catalogue one item per page. */
function serve(t: test.TestContext, home: () => Response, items = goods) {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: URL | string) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname === "/") return home();
    const page = Number(url.searchParams.get("page"));
    return Response.json({ code: 200, data: items.slice(page - 1, page), total: items.length });
  });
  return calls;
}

async function crawl(collector: KamiCollector) {
  const offers = [];
  let cursor: string | undefined;
  do {
    const page = await collector.fetchCatalog(source, context, cursor);
    for (const item of page.items) offers.push(collector.normalizeItem(item, context));
    cursor = page.nextCursor;
  } while (cursor);
  return offers;
}

test("reads the currency a storefront declares", () => {
  assert.deepEqual(declaredCurrency(homepage(USD)), { code: "USD", rate: "6.66" });
  assert.deepEqual(declaredCurrency(homepage(YUAN)), { code: "CNY", rate: "1" });
  assert.equal(declaredCurrency(homepage("")), null);
});

test("refuses a currency it cannot convert", () => {
  const declare = (body: string) => () => declaredCurrency(homepage(`setVar("CURRENCY",${body});`));
  assert.throws(declare('{"code":"EUR","symbol":"€","rate":"7.9"}'), /kami_currency_unconvertible:EUR:7\.9/);
  assert.throws(declare('{"code":"USD","symbol":"$"}'), /kami_currency_unconvertible:USD:no_rate/);
  assert.throws(declare('{"code":"USD","symbol":"$","rate":"0.15"}'), /kami_currency_unconvertible:USD:0\.15/);
  assert.throws(declare('{"code":"USD","symbol":"$","rate":"abc"}'), /kami_currency_unconvertible/);
  assert.throws(declare("{code:USD}"), /kami_currency_unreadable/);
  assert.throws(declare('{"symbol":"$"}'), /kami_currency_unreadable/);
});

test("converts to the cent without float drift", () => {
  assert.equal(toYuan("87.7", "6.66"), "584.08");
  assert.equal(toYuan("9.01", "6.66"), "60.01");
  assert.equal(toYuan("5.70", "6.66"), "37.96");
  assert.equal(toYuan("0.005", "7"), "0.04");
  assert.equal(toYuan("100", "7"), "700.00");
  assert.equal(toYuan("0", "6.66"), "0.00");
  assert.throws(() => toYuan("free", "6.66"), /invalid_kami_item/);
});

test("a dollar shop is published in yuan at its own rate", async (t) => {
  const calls = serve(t, () => new Response(homepage(USD)));
  const offers = await crawl(new KamiCollector({ pageSize: 1 }));
  assert.deepEqual(
    offers.map((offer) => [offer.price, offer.currency, offer.rawPriceText]),
    [["584.08", "CNY", "USD 87.7 × 6.66"], ["37.96", "CNY", "USD 5.70 × 6.66"]],
  );
  assert.equal(offers[0]?.productUrl, `${origin}/item/12`);
  assert.equal(offers[1]?.stockState, "out_of_stock");
  // The homepage is read with the first page only.
  assert.equal(calls.filter((path) => path === "/").length, 1);
});

test("yuan shops and storefronts that declare nothing are left as they were", async (t) => {
  const untouched = { ...goods[0], __origin: origin };
  const before = new KamiCollector().normalizeItem(untouched, context);
  for (const currency of [YUAN, ""]) {
    serve(t, () => new Response(homepage(currency)));
    const [offer] = await crawl(new KamiCollector({ pageSize: 1 }));
    assert.deepEqual(offer, before);
    assert.equal(offer?.price, "87.7");
    assert.equal(offer?.rawPriceText, "87.7");
    t.mock.restoreAll();
  }
});

test("a crawl fails when the currency cannot be established", async (t) => {
  serve(t, () => new Response("blocked", { status: 403 }));
  await assert.rejects(crawl(new KamiCollector()), /kami_http_403/);
  t.mock.restoreAll();

  serve(t, () => new Response(homepage('setVar("CURRENCY",{"code":"EUR","symbol":"€","rate":"7.9"});')));
  await assert.rejects(crawl(new KamiCollector()), /kami_currency_unconvertible:EUR/);
});

test("a dollar shop whose homepage stops declaring a currency is not read as yuan", async (t) => {
  const collector = new KamiCollector();
  let page = homepage(USD);
  serve(t, () => new Response(page));
  assert.equal((await crawl(collector))[0]?.price, "584.08");
  page = "<html>Checking your browser…</html>";
  await assert.rejects(crawl(collector), /kami_currency_missing/);
  page = homepage(USD);
  assert.equal((await crawl(collector))[0]?.price, "584.08");
});
