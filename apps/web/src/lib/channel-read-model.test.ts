import assert from "node:assert/strict";
import test from "node:test";
import type { QueryResultRow } from "pg";
import { parseChannelFilters } from "./channel-filters";
import { READ_MODEL_CHUNK, buildChannelCatalog, loadChannelReadModel, type CatalogOffer } from "./channel-read-model";

const GENERATION = "00000000-0000-4000-8000-000000000001";

/** Stands in for the database: the first statement lists ids, every later one reads a chunk of them. */
function fakeDatabase(ids: string[], options: { failChunk?: number } = {}) {
  const chunks: string[][] = [];
  let running = 0, peak = 0;
  const read = async <Row extends QueryResultRow>(sql: string, values: readonly unknown[] = []): Promise<Row[]> => {
    if (!sql.includes("any($3)")) return ids.map(id => ({ id })) as unknown as Row[];
    const chunk = values[2] as string[];
    const index = chunks.push(chunk) - 1;
    peak = Math.max(peak, ++running);
    await new Promise(resolve => setTimeout(resolve, 2));
    running--;
    if (index === options.failChunk) throw new Error("canceling statement due to statement timeout");
    // The database returns a chunk in whatever order it likes, and drops what it filters out.
    return [...chunk].reverse().filter(id => id !== "offer-3").map(id => ({ id, generation_id: values[1] })) as unknown as Row[];
  };
  return { read, chunks, peak: () => peak };
}

test("the model is read in bounded chunks and put back in order", async () => {
  const ids = Array.from({ length: READ_MODEL_CHUNK * 2 + 5 }, (_, index) => `offer-${index}`);
  const database = fakeDatabase(ids);
  const model = await loadChannelReadModel(GENERATION, database.read);
  assert.equal(model.generationId, GENERATION);
  assert.deepEqual(database.chunks.map(chunk => chunk.length), [READ_MODEL_CHUNK, READ_MODEL_CHUNK, 5]);
  assert.deepEqual(model.offers.map(offer => offer.id), ids.filter(id => id !== "offer-3"));
  assert.equal(database.peak(), 1, "chunks run one after another");
});

test("a generation with no offers keeps its identity and reads no chunk", async () => {
  const database = fakeDatabase([]);
  assert.deepEqual(await loadChannelReadModel(GENERATION, database.read), { generationId: GENERATION, offers: [] });
  assert.equal(database.chunks.length, 0);
  assert.deepEqual(await loadChannelReadModel(null, database.read), { generationId: null, offers: [] });
});

test("one failed chunk fails the load instead of caching part of the catalogue", async () => {
  const database = fakeDatabase(Array.from({ length: READ_MODEL_CHUNK * 3 }, (_, index) => `offer-${index}`), { failChunk: 1 });
  await assert.rejects(loadChannelReadModel(GENERATION, database.read), /statement timeout/);
});

function offer(index: number, overrides: Partial<CatalogOffer> = {}): CatalogOffer {
  return { generation_id: GENERATION, id: `offer-${String(index).padStart(6, "0")}`, product_slug: "chatgpt-plus", product_name: "ChatGPT Plus",
    platform: "OpenAI", category: "chatgpt", is_resource: false, merchant_slug: `shop-${index % 50}`, merchant_name: `Shop ${index % 50}`,
    merchant_host: null, raw_title: `ChatGPT Plus ${index}`, offer_mode: "recharge", duration_days: 30, region: null, account_ownership: "buyer",
    warranty_type: "none", warranty_hours: null, currency: "CNY", price: String(100 + index % 100), stock_state: "in_stock", stock_count: null,
    verified_at: new Date(1_800_000_000_000 - index), available: true, risk_facts: [], spec_key: "spec", ...overrides };
}

test("a price under a tenth of the product's median is not offered as its lowest price", () => {
  const offers = [offer(0, { price: "100" }), offer(1, { price: "120" }), offer(2, { price: "140" }), offer(3, { price: "5" })];
  const merged = buildChannelCatalog({ generationId: GENERATION, offers }, parseChannelFilters({}));
  assert.equal(merged.rows.length, 1);
  assert.equal(merged.rows[0]!.price, "100");
  assert.equal(merged.rows[0]!.offer_count, 4);
});

test("one product with thousands of offers does not hold the server's thread for seconds", () => {
  // ChatGPT Plus had 13,332 offers in December 2026. With the median sorted again for every offer
  // each view took about four seconds, and nothing else on the server ran meanwhile.
  const offers = Array.from({ length: 20_000 }, (_, index) => offer(index));
  const model = { generationId: GENERATION, offers };
  for (const raw of [{}, { group: "expanded" }, { view: "merchants" }]) {
    const started = performance.now();
    const catalog = buildChannelCatalog(model, parseChannelFilters(raw));
    const elapsed = performance.now() - started;
    assert.equal(catalog.offerCount, 20_000);
    assert.ok(elapsed < 1_500, `view ${JSON.stringify(raw)} took ${Math.round(elapsed)} ms`);
  }
});
