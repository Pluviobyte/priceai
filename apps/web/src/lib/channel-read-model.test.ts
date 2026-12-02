import assert from "node:assert/strict";
import test from "node:test";
import type { QueryResultRow } from "pg";
import { READ_MODEL_CHUNK, loadChannelReadModel } from "./channel-read-model";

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
  assert.deepEqual(database.chunks.map(chunk => chunk.length).sort((a, b) => b - a), [READ_MODEL_CHUNK, READ_MODEL_CHUNK, 5]);
  assert.deepEqual(model.offers.map(offer => offer.id), ids.filter(id => id !== "offer-3"));
  assert.ok(database.peak() <= 2, "no more than two statements run at once");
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
