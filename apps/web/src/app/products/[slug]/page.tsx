import { DeliveryLandingLinks } from "../delivery-landing-links";
import { FavoriteButton } from "../../favorite-button";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getProductIdentity, getPublicProductListing, type OfferFilters, type PublicOfferDetail } from "@/lib/public-catalog";
import { landingProduct } from "@/lib/delivery-landing";
import { getDeliveryLandingStats, landingStatsKey } from "@/lib/delivery-landing-data";
import { productDescription, productTitle, type ProductSeoFacts } from "@/lib/product-seo";
import { deliveryModeTabs } from "@/lib/delivery-modes";
import { SiteFooter } from "../../site-footer";
import { PriceFollowSection } from "./price-follow";

export const dynamic = "force-dynamic";

const platformNames: Record<string, string> = { OpenAI: "ChatGPT", Anthropic: "Claude", Google: "Gemini", xAI: "Grok" };
const familyNames: Record<string, string> = { subscription: "订阅会员", account: "成品账号", api: "API 额度", email: "邮箱账号", phone: "接码验证", tool: "工具账号" };

function first(value: string | string[] | undefined): string | undefined { return Array.isArray(value) ? value[0] : value; }

function relative(value: Date | null): string {
  if (!value) return "未记录";
  const minutes = Math.max(1, Math.round((Date.now() - value.getTime()) / 60000));
  if (minutes < 60) return `${minutes}分钟前`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}小时前` : `${Math.round(hours / 24)}天前`;
}

// How long the shop has been on record, the nearest thing to a track record a buyer can check.
function knownFor(value: Date | null): string {
  if (!value) return "收录时间未记录";
  const days = Math.floor((Date.now() - value.getTime()) / 86_400_000);
  return days < 1 ? "今天收录" : `收录 ${days} 天`;
}

function stockLabel(offer: PublicOfferDetail): string {
  return offer.stockState === "out_of_stock" ? "缺货" : "有货";
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProductIdentity(slug);
  if (!product) return { title: "产品未找到 | PriceAI" };
  let facts: ProductSeoFacts | null = null;
  if (landingProduct(slug)) {
    const all = await getDeliveryLandingStats().catch(() => null);
    if (all) {
      const rechargeStats = all.get(landingStatsKey(slug, "recharge")) ?? null;
      const accountStats = all.get(landingStatsKey(slug, "account")) ?? null;
      const available = (rechargeStats?.available ?? 0) + (accountStats?.available ?? 0);
      const shops = Math.max(rechargeStats?.shops ?? 0, accountStats?.shops ?? 0);
      facts = { available, shops, rechargeStats, accountStats };
    }
  } else {
    // Reuses the same 5-minute publication-keyed cache entry that the page renders from.
    const listing = await getPublicProductListing(slug, { stock: "available", sort: "default" }, 1).catch(() => null);
    if (listing) facts = { available: listing.overview.available };
  }
  const subject = { slug: product.slug, name: product.name, family: product.family };
  return {
    title: productTitle(subject, facts),
    description: productDescription(subject, facts),
    alternates: { canonical: `/products/${product.slug}` },
  };
}

export default async function ProductPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const raw = await searchParams;
  const q = first(raw.q);
  const mode = first(raw.mode);
  const warranty = first(raw.warranty);
  const sort = first(raw.sort);
  const phone = first(raw.phone);
  const filters: OfferFilters = {
    ...(q ? { q } : {}),
    ...(mode ? { mode } : {}),
    ...(phone === "yes" || phone === "no" ? { phoneBound: phone } : {}),
    ...(warranty ? { warranty } : {}),
    ...(first(raw.stock) === "all" ? { stock: "all" as const } : { stock: "available" as const }),
    ...(sort === "freshness" || sort === "price" || sort === "stock" ? { sort } : { sort: "default" as const }),
  };
  const product = await getPublicProductListing(slug, filters, Number(first(raw.page)));
  if (!product) notFound();
  const offers = product.offers;
  const { available, latest } = product.overview;
  const pages = Math.max(1, Math.ceil(product.total / product.pageSize));
  const modeTabs = deliveryModeTabs(product.modes);
  // Switching delivery mode keeps the other filters and starts again from the first page.
  const modeHref = (selected?: string) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(raw)) {
      const kept = first(value);
      if (key !== "page" && key !== "mode" && kept) params.set(key, kept);
    }
    if (selected) params.set("mode", selected);
    const query = params.toString();
    return `/products/${product.slug}${query ? `?${query}` : ""}`;
  };
  const pageHref = (page: number) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(raw)) {
      const selected = first(value);
      if (key !== "page" && selected) params.set(key, selected);
    }
    if (page > 1) params.set("page", String(page));
    return `/products/${product.slug}?${params}`;
  };
  const platform = platformNames[product.brand] ?? product.brand;
  // `family` says what kind of good this is; `planFamily` groups tiers of one plan and
  // was never a key of this table, so the lookup always fell through to the plan's own
  // name and the page printed it twice.
  const family = familyNames[product.family] ?? familyNames.subscription!;

  return <div className="priceai-page priceai-product-page"><main className="priceai-product-shell"><Link className="priceai-product-back" href="/channels">←　返回卡网订阅</Link><section className="priceai-product-hero"><div className="priceai-product-tags"><span>{platform}</span><span>{family}</span><span>{product.billingPeriod === "month" ? "月付" : "普通账号"}</span></div><h1>{product.name}</h1><FavoriteButton kind="product" slug={product.slug} /><p>{product.name}、{family}及各渠道公开报价。下单前请核验原始商品名、交付方式和售后规则。</p></section><section className="priceai-product-heading"><div><h2>渠道报价表</h2><p>{product.overview.total} 条报价 · {available} 有货 · 按有货优先和低价排序</p></div><span>◷　最近记录 {relative(latest)}</span></section>{modeTabs.length > 1 && <nav className="priceai-product-modes" aria-label="按交付方式查看"><Link href={modeHref()} aria-current={mode ? undefined : "page"}><b>全部方式</b><small>{product.overview.available} 条有货</small></Link>{modeTabs.map((tab) => <Link key={tab.mode} href={modeHref(tab.mode)} aria-current={mode === tab.mode ? "page" : undefined}><b>{tab.label}{tab.lowestCny !== null && <em>¥{tab.lowestCny.toLocaleString("zh-CN", { maximumFractionDigits: 2 })} 起</em>}</b><small>{tab.note} · {tab.available} 条有货</small></Link>)}</nav>}<nav className="priceai-product-filters" aria-label="报价快捷筛选"><Link href={`/products/${product.slug}`}>▽　筛选</Link><span>{product.total} 条报价</span><Link href={`/products/${product.slug}?sort=stock`}>♧　库存 ≥50</Link><Link href={`/products/${product.slug}?sort=freshness`}>◷　1小时内更新</Link><Link href={`/products/${product.slug}?phone=yes`}>已接码</Link><Link href={`/products/${product.slug}?phone=no`}>未接码</Link><Link href={`/products/${product.slug}?warranty=subscription_period`}>长期质保</Link><a href="#price-follow">◷　30 天走势</a></nav>{offers.length ? <div className="priceai-product-table-wrap"><table className="priceai-product-table"><thead><tr><th>库存</th><th>渠道</th><th>原始商品名</th><th>价格</th><th>更新时间</th><th>风险</th><th>操作</th><th>反馈</th></tr></thead><tbody>{offers.map((offer) => <tr key={offer.id}><td><em className={offer.stockState === "out_of_stock" ? "sold" : "stock"}>{stockLabel(offer)}</em><small>{offer.stockCount === null ? "库存未知" : `库存 ${offer.stockCount}`}</small></td><td><Link href={`/merchants/${offer.merchantSlug}`}><span className="priceai-merchant-mark">{offer.merchantName.slice(0, 1)}</span><span><b>{offer.merchantName}</b><small>{knownFor(offer.sourceFirstSeenAt)}</small></span></Link></td><td><b>{offer.rawTitle}</b><small>{offer.durationDays ? `${offer.durationDays} 天` : "按原站规格"} · {offer.warrantyType === "subscription_period" ? "订阅期质保" : offer.warrantyHours ? `质保 ${offer.warrantyHours} 小时` : "售后见原站"}</small></td><td><strong>{offer.currency === "CNY" ? "¥" : `${offer.currency} `}{Number(offer.price).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}</strong>{offer.durationDays && <small>{offer.durationDays}天</small>}</td><td>{relative(offer.verifiedAt)}</td><td><div className="priceai-product-risks">{offer.riskFacts.slice(0, 2).map((fact) => <em key={fact}>{fact}</em>)}</div></td><td><a className="priceai-row-button" href={`/out/${offer.id}`} target="_blank" rel="noopener noreferrer nofollow">前往购买　↗</a></td><td><details><summary>{offer.riskFacts.length ? `${offer.riskFacts.length} 条` : "⚑"}</summary><form action="/api/reports" method="post"><input type="hidden" name="targetType" value="offer" /><input type="hidden" name="targetId" value={offer.id} /><input type="hidden" name="returnTo" value={`/products/${product.slug}`} /><select name="reportType" defaultValue="wrong_price"><option value="wrong_price">价格错误</option><option value="out_of_stock">已缺货</option><option value="delisted">已下架</option></select><textarea name="details" placeholder="请说明发现的问题" required /><button type="submit">提交</button></form></details></td></tr>)}</tbody></table></div> : <div className="empty-state">没有匹配当前条件的有效报价。</div>}{pages > 1 && <nav className="priceai-product-filters" aria-label="报价分页">
    {product.page > 1 && <Link href={pageHref(product.page - 1)}>← 上一页</Link>}
    <span>第 {product.page} / {pages} 页 · 每页最多 {product.pageSize} 条</span>
    {product.page < pages && <Link href={pageHref(product.page + 1)}>下一页 →</Link>}
  </nav>}<PriceFollowSection productId={product.id} productSlug={product.slug} productName={product.name} monthly={product.billingPeriod === "month"} /><DeliveryLandingLinks slug={product.slug} name={product.name} /><aside className="priceai-product-guide"><div><small>买前指南</small><b>想先弄清 {platform} 各种获取方式？</b><p>可以先看平台价格页和新手指南，再回到这里核验具体渠道报价。</p></div><nav><Link href={`/brands/${product.brand.toLowerCase()}`}>平台页　›</Link><Link href="/guides/chatgpt-subscription-options">指南　›</Link></nav></aside><p className="priceai-product-disclaimer">免责声明：本站仅聚合公开采集或审核通过的报价信息，不参与交易。实际价格、库存、质保和售后规则以原平台为准。</p></main><SiteFooter /></div>;
}
