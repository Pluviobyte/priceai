import assert from "node:assert/strict";
import test from "node:test";
import { buildIndexNowPayload, INDEXNOW_KEY } from "./indexnow";

test("buildIndexNowPayload normalizes relative paths, deduplicates, and rejects off-host URLs", () => {
  const payload = buildIndexNowPayload("https://priceai.io", [
    "/",
    "/brands/google",
    "https://priceai.io/brands/google",
    "https://priceai.io/brands/anthropic",
    "https://evil.example/brands/openai",
    "not a url",
  ]);
  assert.equal(payload.host, "priceai.io");
  assert.equal(payload.key, INDEXNOW_KEY);
  assert.equal(payload.keyLocation, `https://priceai.io/${INDEXNOW_KEY}.txt`);
  assert.deepEqual(payload.urlList, [
    "https://priceai.io/",
    "https://priceai.io/brands/google",
    "https://priceai.io/brands/anthropic",
  ]);
});
