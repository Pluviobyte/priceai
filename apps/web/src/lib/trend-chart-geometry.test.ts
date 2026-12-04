import test from "node:test";
import assert from "node:assert/strict";
import { chartGeometry, nearestIndex, niceStep } from "./trend-chart-geometry";

test("gridlines land on round prices that bracket the data", () => {
  assert.deepEqual([niceStep(52), niceStep(9), niceStep(0.6), niceStep(0)], [20, 5, 0.2, 1]);
  const geometry = chartGeometry([{ label: "代充", values: [130.85, 131.2, 132] }, { label: "成品账号", values: [92, 88, 80] }], 3);
  assert.deepEqual(geometry.ticks.map(tick => tick.value), [80, 100, 120, 140]);
  assert.equal(geometry.y(80), geometry.plot.bottom);
  assert.equal(geometry.y(140), geometry.plot.top);
  assert.equal(geometry.x(0), geometry.plot.left);
  assert.equal(geometry.x(2), geometry.plot.right);
});

test("a line skips days without a point and ends at its last one", () => {
  const geometry = chartGeometry([{ label: "代充", values: [100, null, 110, null] }], 4);
  assert.equal(geometry.paths[0]!.split("L").length, 2);
  assert.equal(geometry.ends[0]!.value, 110);
  assert.equal(geometry.ends[0]!.x, geometry.x(2));
  // A flat line still has a band to sit in.
  const flat = chartGeometry([{ label: "代充", values: [100, 100] }], 2);
  assert.ok(flat.ticks.length >= 2 && flat.y(100) > flat.plot.top && flat.y(100) <= flat.plot.bottom);
});

test("end labels of two lines that finish together do not overlap", () => {
  const geometry = chartGeometry([{ label: "a", values: [100, 120] }, { label: "b", values: [140, 121] }], 2);
  const [first, second] = geometry.ends;
  assert.ok(Math.abs(first!.labelY - second!.labelY) >= 16);
  // The higher price keeps the upper label.
  assert.ok(second!.labelY < first!.labelY);
});

test("the pointer snaps to the nearest day and stays inside the range", () => {
  const geometry = chartGeometry([{ label: "a", values: Array.from({ length: 30 }, (_, index) => 100 + index) }], 30);
  assert.equal(nearestIndex(0, geometry, 30), 0);
  assert.equal(nearestIndex(geometry.width, geometry, 30), 29);
  assert.equal(nearestIndex(geometry.x(12) + 2, geometry, 30), 12);
  assert.equal(nearestIndex(300, geometry, 1), 0);
});
