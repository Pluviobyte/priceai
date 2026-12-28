import assert from "node:assert/strict";
import test from "node:test";
import { normalizeRawRetentionOptions, pruneExpiredRawSnapshots } from "./raw-snapshot-retention.js";

test("normalizeRawRetentionOptions clamps retainDays, maxRows, and batchSize safely", () => {
  assert.deepEqual(normalizeRawRetentionOptions(), { retainDays: 7, maxRows: 10_000, batchSize: 1_000 });
  assert.deepEqual(normalizeRawRetentionOptions({ retainDays: 0, maxRows: 50, batchSize: 5_000 }), {
    retainDays: 2,
    maxRows: 100,
    batchSize: 100,
  });
  assert.deepEqual(normalizeRawRetentionOptions({ retainDays: 30, maxRows: 500_000, batchSize: 2_000 }), {
    retainDays: 30,
    maxRows: 100_000,
    batchSize: 2_000,
  });
});

test("pruneExpiredRawSnapshots loops in bounded batches and stops when a batch is partial", async () => {
  const counts = [1_000, 1_000, 350];
  let calls = 0;
  const fakeDb = {
    execute: async () => ({ rows: [{ deleted: counts[calls++] ?? 0 }] }),
  } as unknown as Parameters<typeof pruneExpiredRawSnapshots>[0];

  const result = await pruneExpiredRawSnapshots(fakeDb, { retainDays: 7, maxRows: 5_000, batchSize: 1_000 });
  assert.deepEqual(result, { deletedRows: 2_350, batches: 3, moreRemaining: false });
  assert.equal(calls, 3);
});

test("pruneExpiredRawSnapshots reports moreRemaining when maxRows budget is exhausted", async () => {
  let calls = 0;
  const fakeDb = {
    execute: async () => {
      calls += 1;
      return { rows: [{ deleted: 1_000 }] };
    },
  } as unknown as Parameters<typeof pruneExpiredRawSnapshots>[0];

  const result = await pruneExpiredRawSnapshots(fakeDb, { retainDays: 7, maxRows: 2_000, batchSize: 1_000 });
  assert.deepEqual(result, { deletedRows: 2_000, batches: 2, moreRemaining: true });
  assert.equal(calls, 2);
});
