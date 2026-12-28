import test from "node:test";
import assert from "node:assert/strict";
import { buildTrendSeries, loadProductPriceTrend, trendDateBounds, trendMove, type TrendRow } from "./product-price-trend";

test("trendDateBounds computes Asia/Shanghai 30-day calendar window", () => {
  const bounds = trendDateBounds(new Date("2026-12-28T06:00:00Z"), 30);
  assert.deepEqual(bounds, { today: "2026-12-28", firstDay: "2026-11-29", firstDayIso: "2026-11-29T00:00:00+08:00" });
});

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

test("loadProductPriceTrend skips sparse modes and queries snapshots + history per active mode", async () => {
  const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
  const fakeRead = async (sql: string, values: readonly unknown[] = []) => {
    calls.push({ sql, values });
    if (sql.includes("from offers o")) {
      return [
        ...Array.from({ length: 10 }, (_, i) => ({
          id: `00000000-0000-0000-0000-0000000000${String(i).padStart(2, "0")}`,
          latest_raw_snapshot_id: `10000000-0000-0000-0000-0000000000${String(i).padStart(2, "0")}`,
          offer_mode: "recharge",
          seen_until: "2026-12-29 00:00:00+00",
        })),
        {
          id: "00000000-0000-0000-0000-000000000099",
          latest_raw_snapshot_id: "10000000-0000-0000-0000-000000000099",
          offer_mode: "web_mirror",
          seen_until: "2026-12-29 00:00:00+00",
        },
      ];
    }
    if (sql.includes("from raw_offer_snapshots ros")) {
      const ids = values[0] as string[];
      assert.equal(ids.length, 10, "sparse web_mirror mode should be excluded before snapshot lookup");
      return ids.map((id, i) => ({ id, title_key: 1000 + i, comparable: true }));
    }
    if (sql.includes("from offer_price_history oph")) {
      assert.equal(values[7], "recharge");
      return recharge;
    }
    throw new Error(`unexpected query: ${sql}`);
  };

  const trend = await loadProductPriceTrend("prod-1", true, fakeRead as never);
  assert.equal(calls.length, 3);
  assert.equal(trend.series.length, 1);
  assert.equal(trend.series[0]!.mode, "recharge");
  assert.equal(trend.series[0]!.comparable, true);
});
