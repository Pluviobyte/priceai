import { Suspense } from "react";
import { formatChangePercent } from "@/lib/official-price-changes";
import { getProductPriceTrend, TREND_DAYS, trendMove, type TrendSeries } from "@/lib/product-price-trend";
import { priceAlertsEnabled } from "@/lib/site-features";
import { MIN_COMPARABLE_OFFERS } from "@/lib/delivery-landing";
import { AlertForm } from "./alert-form";
import { PriceTrendChart } from "./price-trend-chart";

const yuan = (value: number) => `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: value < 100 ? 2 : 0 })}`;
const shortDay = (day: string) => `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;

function moveSentence(series: TrendSeries): string {
  const { first, last, change } = trendMove(series);
  const moved = Math.abs(change) >= 0.005 ? `，${shortDay(first.day)}为 ${yuan(first.median)}（${formatChangePercent(change)}）` : `，与${shortDay(first.day)}基本持平`;
  return `${series.label}中位价 ${yuan(last.median)}${moved}`;
}

async function PriceTrend({ productId, productName, monthly }: { productId: string; productName: string; monthly: boolean }) {
  const trend = await getProductPriceTrend(productId, monthly);
  if (!trend?.series.length) {
    return <p className="priceai-follow-empty">{trend ? `有货报价还不够画出走势：每天至少要有 ${MIN_COMPARABLE_OFFERS} 个不同价格，并且连续一周以上。` : "价格走势暂时无法计算，稍后刷新再看。"}</p>;
  }
  const { days, series } = trend;
  const strict = series.filter(item => item.comparable).map(item => item.label);
  const mixed = series.filter(item => !item.comparable).map(item => item.label);
  return <>
    <p className="priceai-follow-summary">{series.map(moveSentence).join("；")}。</p>
    <PriceTrendChart
      title={`${productName} 近 ${TREND_DAYS} 天有货报价中位价走势`}
      days={days}
      series={series.map((item) => {
        const byDay = new Map(item.points.map(point => [point.day, point]));
        return { label: item.label, values: days.map(day => byDay.get(day)?.median ?? null), counts: days.map(day => byDay.get(day)?.compared ?? null) };
      })}
    />
    <small className="priceai-follow-method">
      中位价是当天结束时全部有货报价从低到高排在正中间的那个价格，多家店转卖的同一商品同一价格只算一次。
      {strict.length ? `${strict.join("、")}只统计 28–31 天、没有资格限制的报价。` : ""}
      {mixed.length ? `${mixed.join("、")}没有区分时长和规格，只能看大致方向。` : ""}
      归类规则调整时曲线会出现台阶，它反映的是市场常见价，不是任何一家店的报价。
    </small>
  </>;
}

/** Below the offer table: where the price has been, and how to hear when it moves. */
export function PriceFollowSection({ productId, productSlug, productName, monthly }: { productId: string; productSlug: string; productName: string; monthly: boolean }) {
  const alerts = priceAlertsEnabled();
  return <section className="priceai-follow" id="price-follow" aria-labelledby="price-follow-title">
    <div className="priceai-follow-trend">
      <h2 id="price-follow-title">近 {TREND_DAYS} 天价格走势</h2>
      <Suspense fallback={<p className="priceai-follow-empty" role="status">正在计算近 {TREND_DAYS} 天走势…</p>}>
        <PriceTrend productId={productId} productName={productName} monthly={monthly} />
      </Suspense>
    </div>
    <aside className="priceai-follow-notify">
      <h3>降价时通知我</h3>
      {alerts ? <AlertForm productSlug={productSlug} productName={productName} /> : null}
      <p><a href={`/changes/rss.xml?product=${encodeURIComponent(productSlug)}`}>RSS 订阅这个商品的降价</a><span>有货报价降价 10% 以上时更新，可以用任意 RSS 阅读器订阅。</span></p>
      <p><a href="/changes">查看全站价格异动</a><span>最近 24 小时、7 天、30 天的价格与库存变化，以及官方地区标价变化。</span></p>
    </aside>
  </section>;
}
