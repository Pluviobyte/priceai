import assert from "node:assert/strict";
import test from "node:test";
import { guides } from "../app/guides/guide-content";
import { PAGE_UPDATED, sitemapStaticPaths, staticLastModified } from "./sitemap-lastmod";

const published = new Date("2026-12-16T02:00:00Z");
const officialVerified = new Date("2026-12-15T04:00:00Z");
const sources = { published, officialVerified };

test("every fixed sitemap page carries a lastmod and excludes internal search", () => {
  const paths = sitemapStaticPaths();
  assert.ok(!paths.includes("/search"), "/search is noindex and must stay out of sitemap");
  for (const path of [...paths, "/sponsors"]) {
    const date = staticLastModified(path, sources);
    assert.ok(date && Number.isFinite(date.getTime()), path);
    assert.ok(date <= published, `${path} is dated after the last publication`);
  }
});

test("price pages follow the data, hand-written pages their own day", () => {
  assert.equal(staticLastModified("", sources), published);
  assert.equal(staticLastModified("/channels", sources), published);
  assert.equal(staticLastModified("/official-prices", sources), officialVerified);
  assert.equal(staticLastModified("/guides/chatgpt-subscription-options", sources)?.toISOString(), "2026-12-14T16:00:00.000Z");
  assert.equal(staticLastModified("/guides", sources)?.getTime(), Math.max(...Object.values(guides).map((guide) => new Date(`${guide.updatedAt}T00:00:00+08:00`).getTime())));
  // Without the database the price pages say nothing rather than guess.
  assert.equal(staticLastModified("", { published: null, officialVerified: null }), undefined);
  assert.equal(staticLastModified("/no-such-page", sources), undefined);
});

test("hand-kept dates are real days", () => {
  for (const [path, value] of Object.entries({ ...PAGE_UPDATED, ...Object.fromEntries(Object.entries(guides).map(([slug, guide]) => [`/guides/${slug}`, guide.updatedAt])) })) {
    assert.match(value, /^\d{4}-\d{2}-\d{2}$/, path);
    assert.ok(Number.isFinite(new Date(`${value}T00:00:00+08:00`).getTime()), path);
  }
});
