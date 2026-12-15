import assert from "node:assert/strict";
import test from "node:test";
import { guides } from "../app/guides/guide-content";
import { brandHub } from "./brand-hub";
import { CHATGPT_LISTING_GLOSSARY } from "./listing-glossary";
import { LIMITED_OFFER_PATTERN } from "./delivery-landing";

test("the ChatGPT hub carries the listing glossary", () => {
  assert.equal(brandHub("openai")?.glossary, CHATGPT_LISTING_GLOSSARY);
});

test("the worked example decodes pieces of its own title", () => {
  const { title, parts } = CHATGPT_LISTING_GLOSSARY.example;
  for (const [piece] of parts) {
    for (const word of piece.split(" · ")) assert.ok(title.includes(word), `${word} is not in the example title`);
  }
});

test("every glossary term says what it means and what to check", () => {
  const seen = new Set<string>();
  for (const group of CHATGPT_LISTING_GLOSSARY.groups) {
    assert.ok(group.terms.length > 0, group.id);
    for (const term of group.terms) {
      assert.ok(!seen.has(term.term), `${term.term} is listed twice`);
      seen.add(term.term);
      assert.ok(term.meaning.length > 0 && term.check.length > 0, term.term);
    }
  }
});

test("the half-price row matches the words the common price leaves out", () => {
  const row = CHATGPT_LISTING_GLOSSARY.groups.flatMap(group => group.terms).find(term => term.term === "半价资格号");
  for (const word of ["半价", "资格", "首月", "试用"]) {
    assert.ok(new RegExp(LIMITED_OFFER_PATTERN).test(word), `${word} is no longer excluded`);
    assert.ok(row?.priceai?.includes(word), `${word} is not named on the page`);
  }
});

test("guide tables have a cell for every column", () => {
  for (const [slug, guide] of Object.entries(guides)) {
    for (const [id, , , , extra] of guide.sections) {
      if (!extra?.table) continue;
      const { head, rows } = extra.table;
      assert.ok(rows.length > 0, `${slug}#${id}`);
      for (const row of rows) assert.equal(row.length, head.length, `${slug}#${id}: ${row[0]}`);
      assert.equal(new Set(rows.map(row => row[0])).size, rows.length, `${slug}#${id} repeats a row key`);
    }
  }
});
