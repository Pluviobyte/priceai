import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getProductSummaries, type PublicProductSummary } from "@/lib/public-catalog";
import {
  BRAND_HUBS, brandHub, brandHubPath, hubDeliveryCell, hubDescription, hubHeading, hubSummary, hubTierLandingHref, hubTierOffers, hubTierOfficialHref, hubTitle,
  isIndexableHub, yuan, type BrandHub, type HubTierFacts,
} from "@/lib/brand-hub";
import { getBrandHubFacts } from "@/lib/brand-hub-data";
import type { ListingGlossary } from "@/lib/listing-glossary";
import { commonPriceMethod, type DeliveryLandingStats } from "@/lib/delivery-landing";
import { SiteFooter } from "../../site-footer";
import styles from "./brand-hub.module.css";

export const dynamic = "force-dynamic";

type Params = Promise<{ brand: string }>;

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const NOT_FOUND: Metadata = { title: "页面未找到 | PriceAI", robots: { index: false, follow: true } };

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const key = decode((await params).brand);
  const hub = brandHub(key);
  if (hub) {
    const facts = await getBrandHubFacts(hub).catch(() => null);
    return {
      title: hubTitle(hub, facts),
      description: hubDescription(hub, facts),
      alternates: { canonical: brandHubPath(hub) },
      ...(isIndexableHub(hub, facts) ? {} : { robots: { index: false, follow: true } }),
    };
  }
  // Other brands keep a plain list for the product pages that link to it, out of the index.
  const products = await getProductSummaries(key).catch(() => null);
  if (products && !products.length) return NOT_FOUND;
  const label = products?.[0]?.platform ?? key;
  return { title: `${label} 相关商品报价 | PriceAI`, description: `浏览 ${label} 相关的 AI 订阅商品和渠道报价。`, robots: { index: false, follow: true } };
}

export default async function BrandPage({ params }: { params: Params }) {
  const key = decode((await params).brand);
  const hub = brandHub(key);
  if (hub) return <BrandHubPage hub={hub} />;
  const products = await getProductSummaries(key);
  if (!products.length) notFound();
  const label = products[0]!.platform;
  return <main><section className="listing-shell"><span className="section-kicker">平台分类</span><h1>{label}</h1><p className="listing-lead">按标准权益产品浏览，不把交付方式不同的商品混为同一个最低价。</p><div className="catalog-grid">{products.map((product) => <a className="catalog-card" href={`/products/${product.slug}`} key={product.slug}><span>{product.platform}</span><h2>{product.name}</h2><dl><div><dt>有效报价</dt><dd>{product.offerCount}</dd></div><div><dt>最低价</dt><dd>{product.lowestPrice ? `¥${Number(product.lowestPrice).toFixed(2)}` : "—"}</dd></div><div><dt>有质保最低</dt><dd>{product.warrantyLowestPrice ? `¥${Number(product.warrantyLowestPrice).toFixed(2)}` : "—"}</dd></div></dl></a>)}</div></section></main>;
}

function relative(value: Date | null): string {
  if (!value) return "未记录";
  const minutes = Math.max(1, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 60) return `${minutes}分钟前`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}小时前` : `${Math.round(hours / 24)}天前`;
}

function DeliveryCell({ stats, href }: { stats: DeliveryLandingStats | null; href: string | null }) {
  const range = hubDeliveryCell(stats);
  if (range === "—") return <span className={styles.muted}>—{stats?.available ? <small>有货 {stats.available} 条，可比的太少</small> : null}</span>;
  const body = <><span className={styles.price}>{range}</span><small>有货 {stats!.available.toLocaleString("zh-CN")} 条 · {stats!.shops} 家店</small></>;
  return href ? <Link href={href}>{body}</Link> : <span>{body}</span>;
}

function GlossarySection({ platform, glossary }: { platform: string; glossary: ListingGlossary }) {
  const { example } = glossary;
  return <section className={styles.glossary} aria-labelledby="listing-words">
    <h2 id="listing-words">看懂 {platform} 商品标题</h2>
    <p className={styles.glossaryIntro}>{glossary.intro}</p>
    <figure className={styles.example}>
      <figcaption>先看一条真实标题</figcaption>
      <blockquote>{example.title}</blockquote>
      <dl>{example.parts.map(([piece, meaning]) => <div key={piece}><dt>{piece}</dt><dd>{meaning}</dd></div>)}</dl>
      <p>{example.verdict}</p>
    </figure>
    {glossary.groups.map(group => <section key={group.id} className={styles.termGroup} aria-labelledby={`words-${group.id}`}>
      <h3 id={`words-${group.id}`}>{group.question}</h3>
      <div className={styles.termTable}><table>
        <thead><tr><th>标题里写</th><th>意思</th><th>买前看什么</th><th>PriceAI 怎么处理</th></tr></thead>
        <tbody>{group.terms.map(term => <tr key={term.term}>
          <th scope="row">{term.term}</th>
          <td data-label="意思">{term.meaning}</td>
          <td data-label="买前看什么">{term.check}</td>
          <td data-label="PriceAI 怎么处理">{term.priceai ?? <span className={styles.muted}>—</span>}</td>
        </tr>)}</tbody>
      </table></div>
    </section>)}
    <p className={styles.note}>词和数字来自 PriceAI 收录的 {glossary.counted.toLocaleString("zh-CN")} 条在售 {platform} 报价（{glossary.countedOn} 统计），只是统计，不代表 PriceAI 为哪家店担保。{glossary.more && <> <Link href={glossary.more.href}>{glossary.more.label} ›</Link></>}</p>
  </section>;
}

async function BrandHubPage({ hub }: { hub: BrandHub }) {
  const [facts, products] = await Promise.all([
    getBrandHubFacts(hub).catch(() => null),
    getProductSummaries(hub.brand).catch((): PublicProductSummary[] => []),
  ]);
  const tierFacts = (slug: string): HubTierFacts => facts?.get(slug) ?? { usPrice: null, usCny: null, lowest: null, recharge: null, account: null };
  const tierSlugs = new Set(hub.tiers.map(tier => tier.slug));
  const others = products.filter(product => !tierSlugs.has(product.slug) && product.offerCount > 0).sort((a, b) => b.offerCount - a.offerCount);
  const totalOffers = hub.tiers.reduce((sum, tier) => sum + hubTierOffers(tierFacts(tier.slug)), 0);
  const latest = hub.tiers.flatMap(tier => [tierFacts(tier.slug).recharge?.latest, tierFacts(tier.slug).account?.latest])
    .filter((value): value is Date => Boolean(value)).sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null;
  const summary = facts ? hubSummary(hub, facts) : "";
  // The method is the same for every tier; any tier with a range can word it.
  const method = hub.tiers.map(tier => tierFacts(tier.slug).recharge).map(stats => stats ? commonPriceMethod(stats) : null).find(Boolean);

  return <div className="priceai-page priceai-product-page"><main className="priceai-product-shell">
    <section className="priceai-product-hero">
      <div className="priceai-product-tags"><span>{hub.platform}</span><span>会员价格</span></div>
      <h1>{hubHeading(hub)}</h1>
      <p>{hub.platform} 会员也常被叫做 {hub.alias}。这里把各档的美国官网价、最便宜的官方地区价，以及代充、成品号的常见价放在一张表里。{summary}</p>
      <dl className={styles.facts}>
        <div><dt>会员档位</dt><dd>{hub.tiers.length} 档</dd></div>
        {totalOffers > 0 && <div><dt>有货报价</dt><dd>{totalOffers.toLocaleString("zh-CN")} 条</dd></div>}
        <div><dt>最近记录</dt><dd>{relative(latest)}</dd></div>
      </dl>
    </section>

    <section className="priceai-product-heading"><div><h2>各档价格一览</h2><p>点价格进入对应页面：官方价看各地区，代充、成品号看全部报价</p></div></section>
    <div className={styles.tableWrap}><table className={styles.table}>
      <thead><tr><th>档位</th><th>美国官网价</th><th>官方最低地区价</th><th>代充月付常见价</th><th>成品号月付常见价</th><th>全部报价</th></tr></thead>
      <tbody>{hub.tiers.map(tier => {
        const tierData = tierFacts(tier.slug);
        const offers = hubTierOffers(tierData);
        return <tr key={tier.slug}>
          <td className={styles.tierCell}><Link className={styles.tier} href={`/products/${tier.slug}`}><b>{tier.name}</b></Link><small>{tier.summary}</small></td>
          <td data-label="美国官网价">{tierData.usPrice ? <Link href={hubTierOfficialHref(tier)}><span className={styles.price}>{tierData.usPrice}/月</span>{tierData.usCny ? <small>约 {yuan(tierData.usCny)}</small> : null}</Link> : <span className={styles.muted}>—</span>}</td>
          <td data-label="官方最低地区价">{tierData.lowest ? <Link href={hubTierOfficialHref(tier)}><span className={styles.price}>约 {yuan(tierData.lowest.cny)}</span><small>{tierData.lowest.region}{tierData.lowest.viaStore ? "（应用商店）" : ""}</small></Link> : <span className={styles.muted}>—</span>}</td>
          <td data-label="代充月付常见价"><DeliveryCell stats={tierData.recharge} href={hubTierLandingHref(tier, "recharge", tierData.recharge)} /></td>
          <td data-label="成品号月付常见价"><DeliveryCell stats={tierData.account} href={hubTierLandingHref(tier, "account", tierData.account)} /></td>
          <td data-label="全部报价"><Link className={styles.all} href={`/products/${tier.slug}`}>{offers > 0 ? `${offers.toLocaleString("zh-CN")} 条有货` : "查看"}　›</Link></td>
        </tr>;
      })}</tbody>
    </table></div>
    <p className={styles.note}>官方价是标价，按最新汇率折算成人民币作参考，不含税费，实际扣款以结算页为准；最低地区价只比较近期核验过、周期明确的价格。{method ?? "常见价只统计标明 30 天左右、没有资格限制的有货报价，取中间一半的价格区间；可比报价太少时不显示。"}</p>

    <div className={styles.explain}>
      <section>
        <h2>{hub.platform} 各档有什么区别</h2>
        <ul>{hub.tiers.map(tier => <li key={tier.slug}><b>{tier.name}</b>：{tier.summary}</li>)}</ul>
        <p>{hub.officialNote}</p>
      </section>
      <section>
        <h2>怎么选</h2>
        <ul>{hub.choose.map(line => <li key={line}>{line}</li>)}</ul>
        <p>代充是把订阅开到你自己的账号上；成品号是商家注册好、已开通的账号。两者价格不能直接比，质保和风险也不同。PriceAI 只采集和整理公开报价，不卖货，也没有逐一验证店铺是否可靠。</p>
      </section>
    </div>

    {hub.glossary && <GlossarySection platform={hub.platform} glossary={hub.glossary} />}

    {others.length > 0 && <section className={styles.others}>
      <h2>其他 {hub.platform} 相关商品</h2>
      <p>这些不是会员档位，价格不能和上表直接比较。</p>
      <ul>{others.map(product => <li key={product.slug}><Link href={`/products/${product.slug}`}><span>{product.name}</span><small>{product.offerCount} 条报价</small></Link></li>)}</ul>
    </section>}

    <section className={styles.related}>
      <h2>相关页面</h2>
      <nav>
        {hub.guide && <Link href={hub.guide.href}>{hub.guide.label}</Link>}
        {Object.values(BRAND_HUBS).filter(other => other.key !== hub.key).map(other => (
          <Link key={other.key} href={brandHubPath(other)}>{other.platform} 会员价格</Link>
        ))}
        <Link href="/official-prices">各家官方订阅价格</Link>
        <Link href="/official-prices/regions">官方地区价横向对照</Link>
        <Link href="/channels">卡网订阅比价</Link>
        <Link href="/calculator">订阅还是 API 计算器</Link>
      </nav>
    </section>

    <p className="priceai-product-disclaimer">免责声明：本站仅聚合公开采集或审核通过的报价信息，不参与交易。实际价格、库存、质保和售后规则以原平台为准。</p>
  </main><SiteFooter /></div>;
}
