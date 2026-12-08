import assert from "node:assert/strict";
import test from "node:test";
import { COMPLETED_SWEEP_STATUSES, sweepIsDue } from "./subscription-runner.js";
test("a partial sweep counts as the day's sweep and a failed one does not", () => {
  assert.deepEqual([...COMPLETED_SWEEP_STATUSES], ["success", "partial"]);
  assert.equal((COMPLETED_SWEEP_STATUSES as readonly string[]).includes("failed"), false);
});
test("full-sweep timing uses the last completed sweep and retries failures after an hour", () => {
  const now = Date.now(), day=86_400_000;
  assert.equal(sweepIsDue(null,null,now,day),true);
  assert.equal(sweepIsDue(new Date(now-day+60000),null,now,day),false);
  assert.equal(sweepIsDue(new Date(now-day-60000),new Date(now-3600001),now,day),true);
  assert.equal(sweepIsDue(null,new Date(now-60000),now,day),false);
});
