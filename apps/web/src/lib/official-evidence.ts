import { isPricingInterface, officialPriceHref } from "./official-subscription-links";
import type { OfficialSubscriptionCheck as Check, OfficialSubscriptionPrice as Price } from "./public-pricing";

/**
 * What a comparison cell shows once its "来源与核验" is opened. The comparison table holds some
 * 450 cells and the lines below were two thirds of its markup, all of it collapsed, so the table
 * renders the closed disclosure alone and a cell asks for its lines when a visitor opens it.
 */
export type EvidenceLine =
  | { kind: "text"; text: string; time?: { iso: string; label: string } }
  | { kind: "link"; text: string; href: string; external: boolean }
  /** A collector endpoint: evidence for the price, but not a page a visitor can subscribe on. */
  | { kind: "interface"; href: string };

export type EvidenceCell = { vendor: string; planCode: string; channel: string; countryCode: string };

const billingMethods: Record<string, string> = {
  explicit_sku_name: "内购名称明示周期",
  official_plan_document: "标准套餐周期依据（未验证账户结算）",
  same_country_vendor_page_match: "与同国官网金额一致（不能单独证明周期）",
  official_page_explicit_period: "官网页面明示按月",
  official_checkout_config_interval: "官网结算配置明示按月",
};
const taxLabels: Record<string, string> = { inclusive: "标价含税", exclusive: "标价不含税", checkout_required: "税费以结算页为准" };
const date = (value: Date) => value.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
const source = (url: string, label = "官方价格来源"): EvidenceLine =>
  isPricingInterface(url) ? { kind: "interface", href: url } : { kind: "link", text: `${label} ↗`, href: url, external: true };

export const evidenceCellKey = (cell: EvidenceCell) => `${cell.vendor}:${cell.planCode}:${cell.channel}:${cell.countryCode}`;

/** The newest stored price and the collector's check for one plan, channel and region. */
export function findEvidence(cell: EvidenceCell, rows: readonly Price[], checks: readonly Check[] | null) {
  const key = evidenceCellKey(cell);
  let row: Price | undefined;
  for (const candidate of rows) {
    if (evidenceCellKey(candidate) === key && (!row || candidate.verifiedAt > row.verifiedAt)) row = candidate;
  }
  return { row, check: checks?.find(candidate => evidenceCellKey(candidate) === key) };
}

export function officialEvidenceLines(row: Price | undefined, check: Check | undefined): EvidenceLine[] {
  const lines: EvidenceLine[] = [];
  if (row) {
    const announcement = row.evidenceUrl.includes("/introducing-chatgpt-go/");
    lines.push({ kind: "text", text: `${announcement ? "公告日期" : "价格核验"}：`, time: { iso: row.verifiedAt.toISOString(), label: date(row.verifiedAt) } });
    lines.push({ kind: "text", text: `原始内购名称：${row.rawPlanName}` });
    lines.push({ kind: "link", text: "查看套餐详情与官方入口 ›", href: officialPriceHref(row), external: false });
    lines.push(source(row.evidenceUrl));
    if (row.exchangeRateDate && row.exchangeRateUrl) lines.push({ kind: "link", text: `汇率日期 ${row.exchangeRateDate} ↗`, href: row.exchangeRateUrl, external: true });
  }
  const evidence = row?.evidence;
  if (typeof evidence?.billingEvidenceUrl === "string") lines.push(source(evidence.billingEvidenceUrl, billingMethods[String(evidence.billingEvidenceMethod)] ?? "计费周期依据"));
  if (typeof evidence?.taxTreatment === "string" && taxLabels[evidence.taxTreatment]) lines.push({ kind: "text", text: taxLabels[evidence.taxTreatment]! });
  if (evidence?.rolloutGated === true) lines.push({ kind: "text", text: "本币定价处于灰度，部分用户仍可能看到美元或欧元价" });
  if (Array.isArray(evidence?.duplicateOf) && evidence.duplicateOf.length > 0) lines.push({ kind: "text", text: `同名候选金额与 ${evidence.duplicateOf.join("、")} 相同，尚不能确认是重复项` });
  if (evidence?.resolvedBy === "vendor_monthly_amount" && Array.isArray(evidence.listedAmounts)) {
    lines.push({ kind: "text", text: `同名内购项列出 ${evidence.listedAmounts.map(String).join(" / ")}，旧记录曾按同国官网金额选择，现已撤回此周期推断` });
  }
  if (check?.status === "range_only" && typeof check.evidence?.lowerText === "string") {
    lines.push({ kind: "text", text: `应用内购买区间：${String(check.evidence.lowerText)} – ${String(check.evidence.upperText ?? "")}` });
  }
  if (check) {
    lines.push({ kind: "text", text: check.reason });
    lines.push({ kind: "text", text: `采集检查：${date(check.checkedAt)}` });
    lines.push(source(check.evidenceUrl, "被检查的官方页面"));
  } else {
    lines.push({ kind: "text", text: "没有本地区、套餐与渠道的采集检查记录；不代表免费或不能购买。" });
  }
  return lines;
}
