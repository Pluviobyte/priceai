import test from "node:test";
import assert from "node:assert/strict";
import { buildTrendSeries, trendMove, type TrendRow } from "./product-price-trend";

const day = (index: number) => `2026-11-${String(index + 5).padStart(2, "0")}`;
const rows = (mode: string, count: number, at: (index: number) => Partial<TrendRow>): TrendRow[] =>
  Array.from({ length: count }, (_, index) => ({ day: day(index), offer_mode: mode, compared: 0, median: null, compared_all: 0, median_all: null, ...at(index) }));

// Shaped like ChatGPT Plus on 2026-12-04: month-long recharge near the official price,
// finished accounts well under it, and a long tail of modes too thin to draw.
const recharge = rows("recharge", 10, index => ({ compared: 1100 + index, median: String(130 + index * 0.2), compared_all: 1500, median_all: "131" }));
const accounts = rows("finished_account", 10, index => ({ compared: 940, median: String(92 - index), compared_all: 2150, median_all: "75" }));
const mirrors = rows("web_mirror", 10, () => ({ compared: 6, median: "30.5", compared_all: 37, median_all: "15.4" }));
const shared = rows("shared_account", 10, () => ({ compared: 280, median: "77", compared_all: 395, median_all: "78" }));

test("a subscription is drawn from month-long offers, two delivery modes at most", () => {
  const trend = buildTrendSeries([...mirrors, ...shared, ...accounts, ...recharge], true);
  assert.deepEqual(trend.series.map(series => [series.mode, series.label, series.comparable]), [["recharge", "代充", true], ["finished_account", "成品账号", true]]);
  assert.equal(trend.days.length, 10);
  const move = trendMove(trend.series[1]!);
  assert.deepEqual([move.first.median, move.last.median, Math.round(move.change * 100)], [92, 83, -10]);
});

test("a thin month-long sample falls back to all offers of that mode and is marked", () => {
  const trend = buildTrendSeries(mirrors, true);
  assert.deepEqual(trend.series.map(series => [series.mode, series.comparable, series.points[0]!.median, series.points[0]!.compared]), [["web_mirror", false, 15.4, 37]]);
  // A product that is not sold by the month never uses the month-long sample.
  assert.equal(buildTrendSeries(recharge, false).series[0]!.comparable, false);
});

test("days with too few distinct prices are skipped, and a line needs a week of them", () => {
  const sparse = rows("recharge", 10, index => ({ compared_all: index < 4 ? 3 : 20, median_all: "100" }));
  const trend = buildTrendSeries(sparse, false);
  assert.equal(trend.series.length, 0);
  const enough = rows("recharge", 12, index => ({ compared_all: index < 4 ? 3 : 20, median_all: "100" }));
  assert.equal(buildTrendSeries(enough, false).series[0]!.points.length, 8);
  assert.deepEqual(buildTrendSeries([], true), { days: [], series: [] });
});
