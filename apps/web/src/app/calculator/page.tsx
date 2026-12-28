import type { Metadata } from "next";
import Link from "next/link";
import { OFFICIAL_SUBSCRIPTION_PLAN_CATALOG } from "@price-radar/price-channels/subscription-catalog";
import { regionDisplayName } from "@price-radar/price-channels/storefront-catalog";
import { API_PRICE_SOURCES, API_PRICES_CHECKED_ON, getApiModelPrices, type ApiVendor } from "@/lib/api-price-reference";
import { officialPriceHref } from "@/lib/official-subscription-links";
import { summarizeOfficialRegions } from "@/lib/official-region-summary";
import { getCachedOfficialSubscriptionPrices, type OfficialSubscriptionPrice } from "@/lib/public-pricing";
import { SiteFooter } from "../site-footer";
import { SubscriptionCalculator, type CalculatorPlan, type CalculatorVendor } from "./calculator";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  alternates: { canonical: "/calculator" },
  title: "AI 订阅还是按量 API 更划算？按用量计算 | PriceAI",
  description: "输入每月的 token 用量，对比 ChatGPT、Claude、Gemini、Grok 官方订阅月费与官方 API 按量计费，看哪种更省、用量到多少才打平。",
};

const storeNames: Record<string, string> = { app_store: "iOS Store", google_play: "Google Play" };
const VENDORS: readonly ApiVendor[] = ["openai", "anthropic", "google", "xai"];

function planOption(plan: (typeof OFFICIAL_SUBSCRIPTION_PLAN_CATALOG)[number], rows: OfficialSubscriptionPrice[]): CalculatorPlan | null {
  const summary = summarizeOfficialRegions(rows);
  const baseline = summary?.baseline;
  if (!summary || !baseline || baseline.amount === null || baseline.cnyEstimate === null) return null;
  const lowest = summary.lowest.id !== baseline.id && summary.lowest.countryCode !== "US" ? summary.lowest : null;
  return {
    name: plan.displayName,
    href: officialPriceHref(plan),
    usLabel: `${baseline.currency} ${Number(baseline.amount).toLocaleString("en-US", { maximumFractionDigits: 2 })}`,
    usChannel: storeNames[baseline.channel] ?? null,
    usCny: Number(baseline.cnyEstimate),
    lowest: lowest && lowest.cnyEstimate !== null
      ? { cny: Number(lowest.cnyEstimate), region: regionDisplayName(lowest.countryCode), channel: storeNames[lowest.channel] ?? null }
      : null,
  };
}

export default async function CalculatorPage() {
  let prices: OfficialSubscriptionPrice[] = [];
  let available = true;
  try {
    prices = await getCachedOfficialSubscriptionPrices();
  } catch {
    available = false;
  }
  // Dollars to yuan at the rate the official prices on this site were converted with today.
  const dollarRow = prices.find(row => row.currency === "USD" && row.countryCode === "US" && row.amount !== null && row.cnyEstimate !== null && Number(row.amount) > 0 && row.eligibleForComparison);
  const usdCny = dollarRow ? Number(dollarRow.cnyEstimate) / Number(dollarRow.amount) : null;
  const activeModelPrices = getApiModelPrices();
  const vendors: CalculatorVendor[] = VENDORS.map((key) => ({
    key,
    label: API_PRICE_SOURCES[key].subscription,
    apiLabel: API_PRICE_SOURCES[key].label,
    sourceUrl: API_PRICE_SOURCES[key].url,
    models: activeModelPrices.filter(model => model.vendor === key),
    plans: OFFICIAL_SUBSCRIPTION_PLAN_CATALOG
      .filter(plan => plan.vendor === key && plan.billingPeriod === "month")
      .flatMap((plan) => planOption(plan, prices.filter(row => row.vendor.toLowerCase() === key && row.planCode === plan.planCode)) ?? [])
      .sort((left, right) => left.usCny - right.usCny),
  })).filter(vendor => vendor.plans.length > 0);

  return <div className="priceai-page priceai-calc-page">
    <main className="priceai-detail-shell">
      <Link className="priceai-detail-back" href="/official-prices">← 返回官方订阅</Link>
      <section className="priceai-calc-hero">
        <span>计算器</span>
        <h1>AI 订阅还是按量 API，哪个更划算？</h1>
        <p>订阅是固定月费，API 按 token 计费。把你每月的用量填进去，这里用官方 API 标准单价算出按量费用，再和同一厂商各档订阅的月费放在一起比较。</p>
      </section>

      {vendors.length && usdCny ? <SubscriptionCalculator vendors={vendors} usdCny={usdCny} />
        : <section className="priceai-official-detail-empty" role="status"><span aria-hidden="true">⌁</span><div><h2>{available ? "官方订阅价暂时不足以比较" : "价格数据库暂时未连接"}</h2><p>计算器需要当天核验过的官方订阅价和汇率，请稍后刷新再试。</p></div><Link href="/official-prices">查看官方订阅价　›</Link></section>}

      <section className="priceai-calc-notes" aria-labelledby="calc-notes-title">
        <h2 id="calc-notes-title">怎么读这个结果</h2>
        <ul>
          <li><b>订阅的额度不是按 token 公布的。</b>厂商给的是“5 小时窗口”“每周上限”“Pro 的若干倍”这类说法，没有官方的 token 数。“订阅更省”只在你的用量没有超出套餐限额时成立，超出后会被限速或要求升级。</li>
          <li><b>订阅和 API 不能互相替代。</b>订阅用于厂商自己的应用和编程工具，不能当作 API 密钥接到自己的程序里；API 则没有网页会员的功能。先确认用途，再比较价格。</li>
          <li><b>按量费用只算了 token。</b>联网搜索、代码执行等工具调用另行计费；写入缓存、长上下文、批处理和加速档的单价不同，这里都按标准档估算。</li>
          <li><b>订阅价是官方公开标价。</b>人民币金额按当天汇率折算，不含税费和银行卡汇差；最低地区价不代表你的账号可以在该地区购买。各地区价格见 <Link href="/official-prices">官方订阅地区价</Link>。</li>
        </ul>
        <small>API 单价于 {API_PRICES_CHECKED_ON} 逐项核对自各厂商官方价格页：{VENDORS.map((key, index) => <span key={key}>{index ? "、" : ""}<a href={API_PRICE_SOURCES[key].url} target="_blank" rel="noopener noreferrer nofollow">{API_PRICE_SOURCES[key].label}</a></span>)}。订阅价每天采集，口径同官方订阅页。</small>
      </section>
    </main>
    <SiteFooter />
  </div>;
}
