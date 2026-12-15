import { officialPriceHref } from "./official-subscription-links";
import { CHATGPT_LISTING_GLOSSARY, type ListingGlossary } from "./listing-glossary";
import { commonPriceRange, isIndexableLanding, landingPath, landingProduct, type DeliveryKey, type DeliveryLandingStats } from "./delivery-landing";

// "gpt会员", "chatgpt价格" and "gpt pro价格" ask what every tier of one product costs. A product
// page answers for one tier, a landing page for one tier bought one way, an official page for one
// tier across regions. A brand hub puts the tiers side by side and links down to those pages.
//
// Brands without a hub keep the plain product list, out of the index: a page per brand would be
// thin wherever the brand sells one plan or nobody searches its price.

export interface HubTier {
  /** The product page slug; also the key of its delivery stats. */
  slug: string;
  /** The official plan the tier is sold as. */
  official: { vendor: string; planCode: string };
  name: string;
  /** What sets the tier apart, in one sentence. */
  summary: string;
}

export interface BrandHub {
  /** The path segment: /brands/<key>. */
  key: string;
  /** The name people search by, which is not always the company's. */
  platform: string;
  /** The vendor as product rows store it, for the "other products" list. */
  brand: string;
  /** Another spelling searched for the same thing. */
  alias: string;
  tiers: readonly HubTier[];
  /** How to choose, one line per situation. */
  choose: readonly string[];
  /** Where the full official description lives. */
  officialNote: string;
  guide?: { href: string; label: string };
  /** The words this brand's listings use, for buyers reading a shop title. */
  glossary?: ListingGlossary;
}

export const BRAND_HUBS: Readonly<Record<string, BrandHub>> = {
  openai: {
    key: "openai",
    platform: "ChatGPT",
    brand: "OpenAI",
    alias: "GPT 会员",
    tiers: [
      { slug: "chatgpt-go", official: { vendor: "openai", planCode: "chatgpt-go-monthly" }, name: "ChatGPT Go", summary: "入门付费档，额度比免费版高，适合轻度使用。" },
      { slug: "chatgpt-plus", official: { vendor: "openai", planCode: "chatgpt-plus-monthly" }, name: "ChatGPT Plus", summary: "最常见的个人套餐，也叫 GPT Plus。" },
      { slug: "chatgpt-pro-5x", official: { vendor: "openai", planCode: "chatgpt-pro-5x-monthly" }, name: "ChatGPT Pro 5x", summary: "Pro 的 100 美元档，官方标注 5x 用量，也叫 GPT Pro 100 刀档。" },
      { slug: "chatgpt-pro-20x", official: { vendor: "openai", planCode: "chatgpt-pro-20x-monthly" }, name: "ChatGPT Pro 20x", summary: "Pro 的 200 美元档，官方标注 20x 用量，也叫 GPT Pro 200 刀档。" },
      { slug: "chatgpt-pro-500", official: { vendor: "openai", planCode: "chatgpt-pro-500-monthly" }, name: "ChatGPT Pro 500", summary: "Pro 的 500 美元档，用量最高的一档。" },
    ],
    choose: [
      "偶尔用、想先付费试试：Go。",
      "日常主力使用：Plus。",
      "Plus 的用量经常不够：再看 Pro 5x；20x 和 500 是给全天高强度使用的。",
      "长期使用优先自己官方订阅或自己账号代充，成品号适合短期、明确知道可能失效的场景。",
    ],
    officialNote: "各档的具体额度和功能以 OpenAI 官方说明为准，官方价格页附每条价格的来源链接。",
    guide: { href: "/guides/chatgpt-subscription-options", label: "ChatGPT 怎么买：代充、成品号、Team 车位" },
    glossary: CHATGPT_LISTING_GLOSSARY,
  },
};

export function brandHub(key: string): BrandHub | null {
  const normalized = key.toLowerCase();
  return Object.hasOwn(BRAND_HUBS, normalized) ? BRAND_HUBS[normalized]! : null;
}

export function brandHubPath(hub: Pick<BrandHub, "key">): string {
  return `/brands/${hub.key}`;
}

/** What the page shows for one tier: its official prices and what the shops charge for it. */
export interface HubTierFacts {
  /** US list price as the vendor's own site quotes it, e.g. "$20"; null when not on record. */
  usPrice: string | null;
  usCny: number | null;
  /** The cheapest region that can honestly be compared, or null with fewer than two regions. */
  lowest: { region: string; cny: number; viaStore: boolean } | null;
  recharge: DeliveryLandingStats | null;
  account: DeliveryLandingStats | null;
}

export function hubTierOfficialHref(tier: HubTier): string {
  return officialPriceHref(tier.official);
}

/** The landing page for a tier bought one way, when there is one worth linking to. */
export function hubTierLandingHref(tier: HubTier, key: DeliveryKey, stats: DeliveryLandingStats | null): string | null {
  return landingProduct(tier.slug) && isIndexableLanding(stats) ? landingPath(tier.slug, key) : null;
}

export function yuan(value: number): string {
  return `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: value >= 100 ? 0 : 2 })}`;
}

/** In-stock offers across both deliveries: how much the shops list for the tier. */
export function hubTierOffers(facts: HubTierFacts): number {
  return (facts.recharge?.available ?? 0) + (facts.account?.available ?? 0);
}

/** The common price of one delivery, or a dash: too few comparable offers say little. */
export function hubDeliveryCell(stats: DeliveryLandingStats | null): string {
  return stats ? commonPriceRange(stats) ?? "—" : "—";
}

export function hubHeading(hub: BrandHub): string {
  return `${hub.platform} 会员价格：${tierList(hub)} 各档多少钱`;
}

export function hubTitle(hub: BrandHub): string {
  return `${hub.platform} 会员价格对比：${tierList(hub)} 各档官方价、代充价 | PriceAI`;
}

/** "Go、Plus、Pro": the tier names without the brand, Pro's sizes folded into one. */
function tierList(hub: BrandHub): string {
  const names = hub.tiers.map(tier => tier.name.replace(`${hub.platform} `, "").split(" ")[0]!);
  return [...new Set(names)].join("、");
}

/** One sentence with the headline figures, for the page and its search snippet. */
export function hubSummary(hub: BrandHub, facts: ReadonlyMap<string, HubTierFacts>): string {
  const parts = hub.tiers.flatMap(tier => {
    const tierFacts = facts.get(tier.slug);
    if (!tierFacts) return [];
    const official = tierFacts.usPrice ? `官网 ${tierFacts.usPrice}/月` : null;
    const recharge = tierFacts.recharge ? commonPriceRange(tierFacts.recharge) : null;
    const pieces = [official, recharge ? `代充常见 ${recharge}` : null].filter(Boolean);
    return pieces.length ? [`${tier.name.replace(`${hub.platform} `, "")} ${pieces.join("，")}`] : [];
  });
  return parts.length ? `${parts.slice(0, 3).join("；")}。` : "";
}

export function hubDescription(hub: BrandHub, facts: ReadonlyMap<string, HubTierFacts> | null): string {
  const live = facts ? hubSummary(hub, facts) : "";
  return `${hub.platform}（${hub.alias}）各档价格一览：${tierList(hub)} 的美国官网价、最便宜的官方地区价、代充和成品号常见价。${live}`;
}

/** Tiers with enough to show: an official price on record or a delivery with a common price. */
export function hubTiersWithData(hub: BrandHub, facts: ReadonlyMap<string, HubTierFacts>): number {
  return hub.tiers.filter(tier => {
    const tierFacts = facts.get(tier.slug);
    return Boolean(tierFacts && (tierFacts.usPrice || tierFacts.lowest || hubDeliveryCell(tierFacts.recharge) !== "—" || hubDeliveryCell(tierFacts.account) !== "—"));
  }).length;
}

/** A side-by-side of fewer than three tiers is not much of a comparison. */
export const MIN_INDEXABLE_TIERS = 3;

export function isIndexableHub(hub: BrandHub, facts: ReadonlyMap<string, HubTierFacts> | null): boolean {
  // A failed read says nothing about the page; only data that is really missing takes it out.
  return facts === null || hubTiersWithData(hub, facts) >= MIN_INDEXABLE_TIERS;
}
