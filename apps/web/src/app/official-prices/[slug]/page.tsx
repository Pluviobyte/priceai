import { officialPageUrl, officialPriceHref } from "@/lib/official-subscription-links";
import { OfficialSourceLink } from "../source-link";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OFFICIAL_SUBSCRIPTION_PLAN_CATALOG } from "@price-radar/price-channels/subscription-catalog";
import { regionDisplayName } from "@price-radar/price-channels/storefront-catalog";
import { getCachedOfficialSubscriptionPrices, getOfficialSubscriptionPriceStatus, hasVerifiedSubscriptionBilling, sortCollectedSubscriptionPrices, type OfficialSubscriptionPrice } from "@/lib/public-pricing";
import { summarizeOfficialRegions, type OfficialRegionSummary } from "@/lib/official-region-summary";
import { formatChangePercent, formatOfficialAmount, getOfficialPriceChanges, OFFICIAL_CHANGE_WINDOW_DAYS } from "@/lib/official-price-changes";
import { SiteFooter } from "../../site-footer";
import { ChannelMark } from "../../channel-mark";

export const dynamic = "force-dynamic";

const vendorMap: Record<string, string> = { chatgpt: "openai", claude: "anthropic", gemini: "google", grok: "xai" };
const companyNames: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", xai: "xAI" };
const channelNames: Record<string, string> = { web: "官网直购", app_store: "iOS Store", google_play: "Google Play" };
const periodNames: Record<string, string> = { month: "月付", year: "年付", one_time: "一次性" };
const periodUnits: Record<string, string> = { month: "/月", year: "/年" };
const countryNames: Record<string, string> = {
  AR: "阿根廷", AU: "澳大利亚", BO: "玻利维亚", BR: "巴西", CA: "加拿大", CL: "智利", CN: "中国大陆",
  CO: "哥伦比亚", EG: "埃及", GB: "英国", HK: "中国香港", ID: "印度尼西亚", IN: "印度", JP: "日本",
  KR: "韩国", MX: "墨西哥", MY: "马来西亚", NG: "尼日利亚", NZ: "新西兰", PH: "菲律宾", PK: "巴基斯坦",
  SG: "新加坡", TH: "泰国", TR: "土耳其", TW: "中国台湾", US: "美国", VN: "越南", ZA: "南非",
};

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function resolveSlug(slug: string) {
  const [vendorAlias, planSlug] = decodeURIComponent(slug).split("__");
  const vendor = vendorMap[vendorAlias ?? ""] ?? vendorAlias ?? "";
  return { vendor, planSlug: planSlug ?? "" };
}

function priceDate(value: Date): string {
  return new Date(value).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
}

function originalPrice(row: OfficialSubscriptionPrice): string {
  const number = (value: string) => Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  if (row.priceKind === "exact" && row.amount !== null) return `${row.currency} ${number(row.amount)}`;
  if (row.priceKind === "range" && row.lowerAmount !== null && row.upperAmount !== null) {
    return `${row.currency} ${number(row.lowerAmount)}–${number(row.upperAmount)}`;
  }
  return "未公开精确价";
}

const regionName = (countryCode: string) => countryNames[countryCode] ?? regionDisplayName(countryCode);
const yuan = (value: number, digits = 2) => `¥${value.toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

/** "低 35%", "高 4%", or null when the two prices round to the same percentage. */
function versusBaseline(difference: number): string | null {
  const percent = Math.round(Math.abs(difference) * 100);
  return percent ? `${difference < 0 ? "低" : "高"} ${percent}%` : null;
}

function lowestRegionLabel(summary: OfficialRegionSummary): string {
  const name = regionName(summary.lowest.countryCode);
  const region = summary.lowestRegionCount > 1 ? `${name}等 ${summary.lowestRegionCount} 个地区` : name;
  // A store price is not the vendor's own: say so wherever the lowest is named.
  return summary.lowest.channel === "web" ? region : `${region}（${channelNames[summary.lowest.channel] ?? summary.lowest.channel}）`;
}

/** One sentence that answers "which region is cheapest", for the page and for its search snippet. */
function lowestRegionAnswer(planName: string, summary: OfficialRegionSummary, digits: number): string {
  const { lowest, baseline, differenceFromBaseline } = summary;
  const unit = periodUnits[lowest.billingPeriod] ?? "";
  const price = `${originalPrice(lowest)}${unit}，约 ${yuan(Number(lowest.cnyEstimate), digits)}`;
  const versus = baseline && differenceFromBaseline !== null && lowest.countryCode !== "US" ? versusBaseline(differenceFromBaseline) : null;
  const comparison = versus && baseline
    ? `，比美国${baseline.channel === "web" ? "官网价" : "标价"}（${originalPrice(baseline)}，约 ${yuan(Number(baseline.cnyEstimate), digits)}）${versus}`
    : "";
  return `${planName} 目前官方标价最低的是${lowestRegionLabel(summary)}：${price}${comparison}。`;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const { vendor, planSlug } = resolveSlug(slug);
  const plan = OFFICIAL_SUBSCRIPTION_PLAN_CATALOG.find((item) => item.vendor === vendor && normalize(item.planCode) === planSlug);
  let summary: OfficialRegionSummary | null = null;
  if (plan) {
    try {
      summary = summarizeOfficialRegions((await getCachedOfficialSubscriptionPrices()).filter((row) => row.vendor.toLowerCase() === vendor && normalize(row.planCode) === planSlug));
    } catch {
      // Without the database the page still renders its catalogue entry; describe it in general terms.
    }
  }
  return {
    title: plan
      ? summary
        ? `${plan.displayName} 哪个地区最便宜？（最低约 ${yuan(Number(summary.lowest.cnyEstimate), 0)}）官方各区价格 | PriceAI`
        : `${plan.displayName} 价格｜官方订阅各地区多少钱 | PriceAI`
      : "官方订阅地区价 | PriceAI",
    description: plan
      // Whole yuan: the figure moves with the exchange rate every day, and a snippet should not.
      ? summary ? `${lowestRegionAnswer(plan.displayName, summary, 0)}对比 ${summary.regionCount} 个地区的官方订阅标价，附原币金额、汇率日期和证据链接。`
        : `查看 ${plan.displayName} 的官方订阅渠道、地区价格和证据链接。`
      : "查看 AI 官方订阅渠道、地区价格和证据链接。",
    // `chatgpt__…` and `openai__…` open the same plan; search engines were splitting it across both.
    ...(plan ? { alternates: { canonical: officialPriceHref(plan) } } : {}),
  };
}

export default async function OfficialPriceDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { vendor, planSlug } = resolveSlug(slug);
  const catalogPlan = OFFICIAL_SUBSCRIPTION_PLAN_CATALOG.find((item) => item.vendor === vendor && normalize(item.planCode) === planSlug);

  let databaseAvailable = true;
  let allRows: OfficialSubscriptionPrice[] = [];
  try {
    allRows = await getCachedOfficialSubscriptionPrices();
  } catch {
    databaseAvailable = false;
  }
  const rows = allRows.filter((row) => row.vendor.toLowerCase() === vendor && normalize(row.planCode) === planSlug);
  if (!rows.length && !catalogPlan) notFound();

  const sample = rows[0];
  const planName = sample?.planName ?? catalogPlan!.displayName;
  const billingPeriod = sample?.billingPeriod ?? catalogPlan!.billingPeriod;
  const officialUrl = catalogPlan?.officialUrl ?? officialPageUrl(sample!.evidenceUrl);
  const sorted = sortCollectedSubscriptionPrices(rows);
  const summary = summarizeOfficialRegions(rows);
  const versus = summary?.baseline && summary.differenceFromBaseline !== null && summary.lowest.countryCode !== "US" ? versusBaseline(summary.differenceFromBaseline) : null;
  // The change list is an addition to the page: when it cannot be read the prices still show.
  const planChanges = (await getOfficialPriceChanges().catch((error: unknown) => { console.error("official_price_changes_failed", error); return []; }))
    .filter((change) => change.vendor.toLowerCase() === vendor && normalize(change.planCode) === planSlug);
  const shownChanges = planChanges.slice(0, 6);

  return <div className="priceai-page priceai-official-detail-page">

    <main className="priceai-detail-shell">
      <Link className="priceai-detail-back" href="/official-prices">← 返回官方订阅</Link>
      <section className="priceai-detail-hero">
        <div><span>官方订阅地区参考</span><h1>{planName}</h1><p>各币种按各自最新有效汇率折算，缺少有效汇率时保留历史换算及其日期；按显示的人民币金额由低到高排列，同币种、同原币金额且换算价相同时官网优先，缺少精确价格或换算的记录置后。周期待核验的内购金额不能直接当作标准月费；税费与购买资格以结算页为准。</p></div>
        <dl><div><dt>厂商</dt><dd>{companyNames[vendor] ?? vendor}</dd></div><div><dt>价格记录</dt><dd>{rows.length || "待接入"}</dd></div><div><dt>目录周期</dt><dd>{periodNames[billingPeriod] ?? billingPeriod}</dd></div></dl>
      </section>

      <div className="priceai-detail-region-link"><a href={officialUrl} target="_blank" rel="noopener noreferrer nofollow">前往官方 ↗</a><span>想直接比较同一套餐在各地区的价格？</span><Link href={`/official-prices/regions?plan=${encodeURIComponent(catalogPlan?.planCode ?? sample!.planCode)}`}>打开地区横向对照　›</Link></div>

      {summary ? <section className="priceai-detail-lowest" aria-labelledby="lowest-region-title">
        <div>
          <h2 id="lowest-region-title">{planName} 哪个地区最便宜？</h2>
          <p>{lowestRegionAnswer(planName, summary, 2)}</p>
          <small>只比较 48 小时内核验过、计费周期明确、有当前汇率的精确标价：共 {summary.quoteCount} 条，覆盖 {summary.regionCount} 个地区。{summary.heldBack ? `另有 ${summary.heldBack} 条金额明显偏低的记录待核验，未计入。` : ""}标价不含税费，也不代表你的账号可以在该地区购买。</small>
        </div>
        <dl>
          <div className="is-lowest"><dt>最低地区价</dt><dd>≈ {yuan(Number(summary.lowest.cnyEstimate))}</dd><span>{lowestRegionLabel(summary)} · {originalPrice(summary.lowest)}{summary.lowestUsd !== null && summary.lowest.currency !== "USD" ? ` · ≈ $${summary.lowestUsd.toFixed(2)}` : ""}</span><a href={`#quote-${summary.lowest.id}`}>查看这条报价　↓</a></div>
          {summary.baseline && summary.lowest.countryCode !== "US" ? <div><dt>美国{channelNames[summary.baseline.channel] ?? ""}</dt><dd>≈ {yuan(Number(summary.baseline.cnyEstimate))}</dd><span>{originalPrice(summary.baseline)}</span><a href={`#quote-${summary.baseline.id}`}>查看这条报价　↓</a></div> : null}
          {summary.baseline && summary.lowest.countryCode !== "US" ? <div><dt>与美国相比</dt><dd>{versus ?? "持平"}</dd><span>{versus ? `每${summary.lowest.billingPeriod === "year" ? "年" : "月"}相差约 ${yuan(Math.abs(Number(summary.baseline.cnyEstimate) - Number(summary.lowest.cnyEstimate)))}` : "折算后与美国标价相同"}</span></div> : null}
        </dl>
      </section> : null}

      {shownChanges.length ? <section className="priceai-detail-changes" aria-labelledby="plan-changes-title">
        <div>
          <h2 id="plan-changes-title">近 {OFFICIAL_CHANGE_WINDOW_DAYS} 天标价变化</h2>
          <p>同一地区、同一渠道前后两次采集到的原币金额不同，共 {planChanges.length} 条。日期是发现变化的那次采集；可能是调价，也可能是促销结束或含税口径调整。</p>
          <Link href="/changes?scope=official">全部官方标价变化　›</Link>
        </div>
        <ul>{shownChanges.map((change) => <li key={change.id}>
          <b>{regionName(change.countryCode)}<small>{channelNames[change.channel] ?? change.channel}</small></b>
          <span><s>{formatOfficialAmount(change.currency, change.previousAmount)}</s>{formatOfficialAmount(change.currency, change.amount)}</span>
          <em className={change.change < 0 ? "down" : "up"}>{formatChangePercent(change.change)}</em>
          <time dateTime={change.observedAt.toISOString()}>{priceDate(change.observedAt)}</time>
        </li>)}</ul>
      </section> : null}

      {rows.length ? <div className="priceai-detail-table-wrap"><table>
        <thead><tr><th>地区</th><th>渠道</th><th>原币标价与周期</th><th>人民币估算</th><th>证据状态</th><th>官方证据</th></tr></thead>
        <tbody>{sorted.map((row) => <tr key={row.id} id={`quote-${row.id}`} className={row.id === summary?.lowest.id ? "is-lowest" : undefined}>
          <td><b>{regionName(row.countryCode)}</b><small>{row.countryCode}</small></td>
          <td><ChannelMark channel={row.channel} vendor={vendor} />{channelNames[row.channel] ?? row.channel}</td>
          <td><b>{originalPrice(row)}</b><small>{hasVerifiedSubscriptionBilling(row) ? periodNames[row.billingPeriod] ?? row.billingPeriod : "周期待核验"}</small></td>
          <td><strong>{row.cnyEstimate !== null ? `≈ ¥${Number(row.cnyEstimate).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "换算待补"}</strong><small>{row.exchangeRateDate ? row.exchangeRateUrl ? <a href={row.exchangeRateUrl} target="_blank" rel="noopener noreferrer nofollow">汇率日期 {row.exchangeRateDate}　↗</a> : `汇率日期 ${row.exchangeRateDate}` : "汇率日期待补"}</small></td>
          <td><em>{getOfficialSubscriptionPriceStatus(row)}</em><small>{row.evidenceUrl.includes("/introducing-chatgpt-go/") ? "公告日期" : "价格日期"} {priceDate(row.verifiedAt)}</small></td>
          <td><OfficialSourceLink url={row.evidenceUrl} /><small>{row.rawPlanName}</small></td>
        </tr>)}</tbody>
      </table></div> : <section className="priceai-official-detail-empty" role="status"><span aria-hidden="true">⌁</span><div><h2>{databaseAvailable ? "这项订阅正在等待首条核验报价" : "价格数据库暂时未连接"}</h2><p>套餐目录已经收录，但 PriceAI 不会在缺少证据时填入估算价格。你可以先前往厂商页面查看当前结算金额。</p></div><a href={officialUrl} target="_blank" rel="noopener noreferrer nofollow">查看官方页面　↗</a></section>}

      <aside className="priceai-official-note"><b>购买前再确认</b><p>“公开标价”表示来源页面出现过该金额；“周期待核验”“同名歧义”或“已过期”的记录仅供追溯。人民币估算不包含额外税费、支付手续费或银行卡汇差，也不代表你的账号可以在该地区购买。欧洲央行不公布的币种（如孟加拉塔卡、伊拉克第纳尔）按公开的每日市场汇率折算，采用前先与欧洲央行同日汇率核对；每条换算旁的汇率日期可以点开当日的来源。</p></aside>
    </main>
    <SiteFooter />
  </div>;
}
