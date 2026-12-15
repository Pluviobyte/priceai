import assert from "node:assert/strict";
import test from "node:test";
import { findEvidence, officialEvidenceLines } from "./official-evidence";
import type { OfficialSubscriptionCheck, OfficialSubscriptionPrice } from "./public-pricing";

const price: OfficialSubscriptionPrice = {
  id: "us", vendor: "openai", planCode: "chatgpt-plus-monthly", planName: "ChatGPT Plus", billingPeriod: "month",
  channel: "web", countryCode: "US", currency: "USD", priceKind: "exact", amount: "20", lowerAmount: null, upperAmount: null,
  cnyEstimate: "140", rawPlanName: "ChatGPT Plus", appId: null, evidenceUrl: "https://chatgpt.com/pricing/",
  verifiedAt: new Date("2026-12-14T06:00:00Z"), exchangeRateDate: "2026-12-14", exchangeRateUrl: "https://example.com/rates", historyCount: 1,
  evidence: { billingEvidenceUrl: "https://help.openai.com/plus", billingEvidenceMethod: "official_page_explicit_period", taxTreatment: "exclusive" },
};
const check: OfficialSubscriptionCheck = {
  vendor: "openai", planCode: "chatgpt-plus-monthly", channel: "web", countryCode: "US",
  status: "ok", reason: "页面列出按月价格", evidenceUrl: "https://chatgpt.com/pricing/", checkedAt: new Date("2026-12-14T06:05:00Z"), evidence: {},
};

test("a priced cell cites its verification time, plan page, sources and the collector's check", () => {
  const lines = officialEvidenceLines(price, check);
  assert.deepEqual(lines[0], { kind: "text", text: "价格核验：", time: { iso: "2026-12-14T06:00:00.000Z", label: "2026/12/14 14:00:00" } });
  assert.deepEqual(lines.filter(line => line.kind === "link").map(line => [line.text, line.href, line.external]), [
    ["查看套餐详情与官方入口 ›", "/official-prices/openai__chatgpt-plus-monthly#quote-us", false],
    ["官方价格来源 ↗", "https://chatgpt.com/pricing/", true],
    ["汇率日期 2026-12-14 ↗", "https://example.com/rates", true],
    ["官网页面明示按月 ↗", "https://help.openai.com/plus", true],
    ["被检查的官方页面 ↗", "https://chatgpt.com/pricing/", true],
  ]);
  const text = lines.filter(line => line.kind === "text").map(line => line.text);
  assert.ok(text.includes("原始内购名称：ChatGPT Plus"));
  assert.ok(text.includes("标价不含税"));
  assert.ok(text.includes("页面列出按月价格"));
  assert.ok(text.includes("采集检查：2026/12/14 14:05:00"));
});

test("a collector endpoint is marked as evidence only, never as a page to subscribe on", () => {
  const lines = officialEvidenceLines({ ...price, evidenceUrl: "https://chatgpt.com/backend-anon/checkout_pricing_config" }, undefined);
  assert.deepEqual(lines.find(line => line.kind === "interface"), { kind: "interface", href: "https://chatgpt.com/backend-anon/checkout_pricing_config" });
  assert.ok(!lines.some(line => line.kind === "link" && line.text.startsWith("官方价格来源")));
});

test("a cell nothing was collected for says so instead of implying the plan is free or unavailable", () => {
  assert.deepEqual(officialEvidenceLines(undefined, undefined), [{ kind: "text", text: "没有本地区、套餐与渠道的采集检查记录；不代表免费或不能购买。" }]);
  const failed = officialEvidenceLines(undefined, { ...check, status: "range_only", reason: "只公开区间", evidence: { lowerText: "$19.99", upperText: "$199.99" } });
  assert.equal(failed[0]?.kind === "text" && failed[0].text, "应用内购买区间：$19.99 – $199.99");
});

test("the cell resolves to the newest stored price for exactly that plan, channel and region", () => {
  const older = { ...price, id: "old", verifiedAt: new Date("2026-12-01T00:00:00Z") };
  const elsewhere = { ...price, id: "jp", countryCode: "JP", verifiedAt: new Date("2026-12-15T00:00:00Z") };
  const found = findEvidence({ vendor: "openai", planCode: "chatgpt-plus-monthly", channel: "web", countryCode: "US" }, [older, price, elsewhere], [check]);
  assert.equal(found.row?.id, "us");
  assert.equal(found.check, check);
  assert.deepEqual(findEvidence({ vendor: "openai", planCode: "chatgpt-plus-monthly", channel: "web", countryCode: "BR" }, [price], null), { row: undefined, check: undefined });
});
