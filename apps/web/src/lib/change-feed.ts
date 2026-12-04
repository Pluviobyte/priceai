import { regionDisplayName } from "@price-radar/price-channels/storefront-catalog";
import { formatChangePercent, formatOfficialAmount, type OfficialPriceChange } from "./official-price-changes";
import { officialPriceHref } from "./official-subscription-links";
import { OFFER_MODE_NAMES, type PublicPriceDrop } from "./price-drops";

export interface FeedItem {
  guid: string;
  title: string;
  link: string;
  description: string;
  publishedAt: Date;
}

export interface FeedChannel {
  title: string;
  link: string;
  selfLink: string;
  description: string;
  items: readonly FeedItem[];
}

const CHANNEL_NAMES: Readonly<Record<string, string>> = { web: "官网", app_store: "iOS Store", google_play: "Google Play" };

/** Characters XML 1.0 forbids are dropped: one in a shop's title would make the whole feed unreadable. */
export function escapeXml(value: string): string {
  return value
    .replace(/[^\u0009\u000A\u000D -퟿-�\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

const yuan = (value: number) => `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;

export function priceDropItem(drop: PublicPriceDrop, origin: string): FeedItem {
  const fall = drop.price / drop.previousPrice - 1;
  const mode = OFFER_MODE_NAMES[drop.offerMode] ?? OFFER_MODE_NAMES.unknown!;
  return {
    // The observation time is part of the identity: the same offer can drop again next week.
    guid: `drop:${drop.offerId}:${drop.observedAt.toISOString()}`,
    title: `${drop.productName} 降价 ${formatChangePercent(fall).slice(1)}：${yuan(drop.previousPrice)} → ${yuan(drop.price)}（${drop.merchantName}）`,
    link: `${origin}/products/${encodeURIComponent(drop.productSlug)}`,
    description: `${drop.merchantName} 的一条有货报价从 ${yuan(drop.previousPrice)} 降到 ${yuan(drop.price)}，交付方式：${mode}。降价可能伴随时长、质保或交付方式的调整，下单前请在商品页核对同规格报价，价格与库存以原店铺为准。`,
    publishedAt: drop.observedAt,
  };
}

export function officialChangeItem(change: OfficialPriceChange, origin: string): FeedItem {
  const where = `${regionDisplayName(change.countryCode)} ${CHANNEL_NAMES[change.channel] ?? change.channel}`;
  const step = `${formatOfficialAmount(change.currency, change.previousAmount)} → ${formatOfficialAmount(change.currency, change.amount)}`;
  return {
    guid: `official:${change.id}`,
    title: `${change.planName} ${where}标价${change.change < 0 ? "下调" : "上调"} ${formatChangePercent(change.change).slice(1)}：${step}`,
    link: `${origin}${officialPriceHref({ vendor: change.vendor, planCode: change.planCode })}`,
    description: `${change.planName} 在${where}的官方标价由 ${step}（${formatChangePercent(change.change)}）。这是同一条官方报价前后两次采集到的金额变化，可能是调价，也可能是促销结束或含税口径调整；实际扣款以官方结算页为准。`,
    publishedAt: change.observedAt,
  };
}

/** Newest first, capped: a reader keeps what it has seen, so the feed only needs the recent tail. */
export function mergeFeedItems(groups: readonly (readonly FeedItem[])[], limit: number): FeedItem[] {
  return groups.flat().sort((left, right) => right.publishedAt.getTime() - left.publishedAt.getTime() || left.guid.localeCompare(right.guid)).slice(0, limit);
}

export function renderRss(channel: FeedChannel, now = new Date()): string {
  const newest = channel.items[0]?.publishedAt ?? now;
  const items = channel.items.map(item => `    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.link)}</link>
      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>
      <pubDate>${item.publishedAt.toUTCString()}</pubDate>
      <description>${escapeXml(item.description)}</description>
    </item>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(channel.title)}</title>
    <link>${escapeXml(channel.link)}</link>
    <atom:link href="${escapeXml(channel.selfLink)}" rel="self" type="application/rss+xml" />
    <description>${escapeXml(channel.description)}</description>
    <language>zh-CN</language>
    <lastBuildDate>${newest.toUTCString()}</lastBuildDate>
    <ttl>30</ttl>
${items}
  </channel>
</rss>
`;
}
