import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getProductIdentity, getPublicProductListing, type PublicOfferDetail } from "@/lib/public-catalog";
import {
  commonPriceMethod, commonPriceRange, deliveryKind, isIndexableLanding, landingDescription, landingDisplayName, landingHeading, landingOfficialHref,
  landingPath, landingProduct, landingSecondaryName, landingSummary, landingTitle, DELIVERY_KINDS, type DeliveryLandingStats,
} from "@/lib/delivery-landing";
import { getDeliveryLandingStats, landingStatsKey, type DeliveryLandingStatsBySlug } from "@/lib/delivery-landing-data";
import { SiteFooter } from "../../../site-footer";
import styles from "./delivery.module.css";

export const dynamic = "force-dynamic";

const platformNames: Record<string, string> = { OpenAI: "ChatGPT", Anthropic: "Claude", Google: "Gemini", xAI: "Grok" };
const NO_OFFERS: DeliveryLandingStats = { total: 0, available: 0, shops: 0, compared: 0, lowerQuartile: null, median: null, upperQuartile: null, latest: null };

type Params = Promise<{ slug: string; delivery: string }>;

function relative(value: Date | null): string {
  if (!value) return "未记录";
  const minutes = Math.max(1, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 60) return `${minutes}分钟前`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}小时前` : `${Math.round(hours / 24)}天前`;
}

function knownFor(value: Date | null): string {
  if (!value) return "收录时间未记录";
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000);
  return days < 1 ? "今天收录" : `收录 ${days} 天`;
}

function terms(offer: PublicOfferDetail): string {
  const duration = offer.durationDays ? `${offer.durationDays} 天` : "按原站规格";
  const warranty = offer.warrantyType === "subscription_period" ? "订阅期质保" : offer.warrantyHours ? `质保 ${offer.warrantyHours} 小时` : "售后见原站";
  return `${duration} · ${warranty}`;
}

/** A page exists for a listed product and a known delivery mode; anything else is a 404. */
async function resolve(params: Params) {
  const { slug, delivery } = await params;
  const kind = deliveryKind(delivery);
  const landing = landingProduct(slug);
  if (!kind || !landing) return null;
  const product = await getProductIdentity(slug);
  return product ? { kind, landing, product } : null;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const page = await resolve(params);
  if (!page) return { title: "页面未找到 | PriceAI", robots: { index: false, follow: true } };
  const { kind, landing, product } = page;
  // A failed read says nothing about the page: only a publication that really holds too few
  // offers takes it out of the index.
  const all = await getDeliveryLandingStats().catch(() => null);
  const stats = all ? all.get(landingStatsKey(product.slug, kind.key)) ?? NO_OFFERS : null;
  return {
    title: landingTitle(product.name, kind, landing, stats),
    description: landingDescription(product.name, kind, landing, stats),
    alternates: { canonical: landingPath(product.slug, kind.key) },
    ...(stats && !isIndexableLanding(stats) ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function DeliveryLandingPage({ params }: { params: Params }) {
  const page = await resolve(params);
  if (!page) notFound();
  const { kind, landing, product } = page;
  const [listing, all] = await Promise.all([
    getPublicProductListing(product.slug, { mode: kind.mode, stock: "available", sort: "default" }, 1),
    getDeliveryLandingStats().catch((): DeliveryLandingStatsBySlug => new Map()),
  ]);
  if (!listing) notFound();
  const stats = all.get(landingStatsKey(product.slug, kind.key)) ?? NO_OFFERS;
  const offers = listing.offers;
  const range = commonPriceRange(stats);
  const method = commonPriceMethod(stats);
  const platform = platformNames[product.brand] ?? product.brand;
  const fullListHref = `/products/${product.slug}?mode=${kind.mode}`;
  const otherKinds = Object.values(DELIVERY_KINDS).filter(other => other.key !== kind.key
    && isIndexableLanding(all.get(landingStatsKey(product.slug, other.key))));
  const siblings = [...all.values()].filter(entry => entry.key === kind.key && entry.slug !== product.slug
    && entry.brand === product.brand && isIndexableLanding(entry)).sort((a, b) => b.available - a.available);

  const leadName = landingDisplayName(product.name, landing);
  const secondaryName = landingSecondaryName(product.name, landing);
  return <div className="priceai-page priceai-product-page"><main className="priceai-product-shell">
    <Link className="priceai-product-back" href={`/products/${product.slug}`}>←　返回 {product.name} 全部报价</Link>
    <section className="priceai-product-hero">
      <div className="priceai-product-tags"><span>{platform}</span><span>{kind.label}</span></div>
      <h1>{landingHeading(product.name, kind, landing)}</h1>
      <p>{landingSummary(leadName, kind, stats)}{secondaryName ? `${leadName} 也常被叫做 ${secondaryName}。` : ""}下单前请核验原始商品名、交付方式和售后规则。</p>
      {stats.available > 0 && <dl className={styles.facts}>
        <div><dt>有货报价</dt><dd>{stats.available.toLocaleString("zh-CN")} 条</dd></div>
        <div><dt>店铺</dt><dd>{stats.shops.toLocaleString("zh-CN")} 家</dd></div>
        {range && <div><dt>月付常见价</dt><dd>{range}</dd></div>}
        <div><dt>最近记录</dt><dd>{relative(stats.latest)}</dd></div>
      </dl>}
    </section>

    <section className="priceai-product-heading">
      <div><h2>{kind.label}报价表</h2><p>最近采集到的排在前面，再按价格从低到高 · 显示 {offers.length} 条，共 {listing.total.toLocaleString("zh-CN")} 条</p></div>
      <Link className={styles.all} href={fullListHref}>查看全部并筛选　›</Link>
    </section>
    {offers.length ? <div className="priceai-product-table-wrap"><table className="priceai-product-table">
      <thead><tr><th>库存</th><th>渠道</th><th>原始商品名</th><th>价格</th><th>更新时间</th><th>风险</th><th>操作</th></tr></thead>
      <tbody>{offers.map(offer => <tr key={offer.id}>
        <td><em className={offer.stockState === "out_of_stock" ? "sold" : "stock"}>{offer.stockState === "out_of_stock" ? "缺货" : "有货"}</em><small>{offer.stockCount === null ? "库存未知" : `库存 ${offer.stockCount}`}</small></td>
        <td><Link href={`/merchants/${offer.merchantSlug}`}><span className="priceai-merchant-mark">{offer.merchantName.slice(0, 1)}</span><span><b>{offer.merchantName}</b><small>{knownFor(offer.sourceFirstSeenAt)}</small></span></Link></td>
        <td><b>{offer.rawTitle}</b><small>{terms(offer)}</small></td>
        <td><strong>{offer.currency === "CNY" ? "¥" : `${offer.currency} `}{Number(offer.price).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}</strong>{offer.durationDays && <small>{offer.durationDays}天</small>}</td>
        <td>{relative(offer.verifiedAt)}</td>
        <td><div className="priceai-product-risks">{offer.riskFacts.slice(0, 2).map(fact => <em key={fact}>{fact}</em>)}</div></td>
        <td><a className="priceai-row-button" href={`/out/${offer.id}`} target="_blank" rel="noopener noreferrer nofollow">前往购买　↗</a></td>
      </tr>)}</tbody>
    </table></div> : <div className="empty-state">当前没有有货的 {product.name} {kind.label}报价。</div>}
    {listing.total > offers.length && <Link className="priceai-product-load" href={fullListHref}>查看全部 {listing.total.toLocaleString("zh-CN")} 条 {product.name} {kind.label}报价　›</Link>}

    <div className={styles.explain}>
      <section>
        <h2>{product.name} {kind.label}是什么</h2>
        <p>{kind.what(product.name)}</p>
        <p>这里的价格来自各店铺公开的商品页，PriceAI 只采集和整理，不卖货、不代收款，也没有逐一验证店铺是否可靠。</p>
        {method && <p>{method}表里特别便宜的报价常常是试用资格、短期或限定资格的商品，不在这个区间的统计里。</p>}
      </section>
      <section>
        <h2>下单前核对</h2>
        <ul>{kind.checks.map(check => <li key={check}>{check}</li>)}</ul>
      </section>
    </div>

    <section className={styles.related}>
      <h2>相关价格</h2>
      <nav>
        {otherKinds.map(other => <Link key={other.key} href={landingPath(product.slug, other.key)}>{landingHeading(product.name, other, landing)}</Link>)}
        {siblings.map(entry => <Link key={entry.slug} href={landingPath(entry.slug, entry.key)}>{landingHeading(entry.name, kind, landingProduct(entry.slug))}</Link>)}
        {landingOfficialHref(landing) && <Link href={landingOfficialHref(landing)!}>{product.name} 官方各地区价格</Link>}
        <Link href={`/products/${product.slug}`}>{product.name} 全部交付方式</Link>
      </nav>
    </section>

    <p className="priceai-product-disclaimer">免责声明：本站仅聚合公开采集或审核通过的报价信息，不参与交易。实际价格、库存、质保和售后规则以原平台为准。</p>
  </main><SiteFooter /></div>;
}
