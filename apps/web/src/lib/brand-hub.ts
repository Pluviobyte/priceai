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
  google: {
    key: "google",
    platform: "Gemini",
    brand: "Google",
    alias: "Google AI 会员",
    tiers: [
      { slug: "google-ai-plus", official: { vendor: "google", planCode: "google-ai-plus-monthly" }, name: "Google AI Plus", summary: "入门付费档，含 400 GB 云空间和基础 Gemini 付费额度。" },
      { slug: "gemini-pro", official: { vendor: "google", planCode: "google-ai-pro-monthly" }, name: "Google AI Pro", summary: "最常见个人档（原 Gemini Advanced），含 5 TB 空间，也常叫 Gemini Pro。" },
      { slug: "google-ai-ultra-5x", official: { vendor: "google", planCode: "google-ai-ultra-5x-monthly" }, name: "Google AI Ultra 5x", summary: "高配 5x 用量档，含 20 TB 云空间，适合高频调用高级模型与视频生成。" },
      { slug: "google-ai-ultra", official: { vendor: "google", planCode: "google-ai-ultra-monthly" }, name: "Google AI Ultra 20x", summary: "最高配 20x 用量档，含 30 TB 云空间，面向重度专业与创作用户。" },
    ],
    choose: [
      "轻度体验或顺带买云盘：Plus。",
      "日常主力用 Gemini、NotebookLM 和编程辅助：Pro。",
      "经常触发限额或重度用 Veo 视频生成：再看 Ultra 5x / 20x。",
      "Google 官网各地区价差很大，先看官方地区价再对比卡网代充与成品号，注意区分学生/首月优惠号与常规月付。",
    ],
    officialNote: "各档云空间与模型额度以 Google One / Gemini 官方订阅页为准，官方价格页附各国家页面来源链接。",
    guide: { href: "/guides/how-to-subscribe-ai-officially", label: "怎么自己官方订阅 AI 会员（Apple ID / Google Play / 官网）" },
  },
  anthropic: {
    key: "anthropic",
    platform: "Claude",
    brand: "Anthropic",
    alias: "Claude 会员",
    tiers: [
      { slug: "claude-pro", official: { vendor: "anthropic", planCode: "claude-pro-monthly" }, name: "Claude Pro", summary: "标准个人月付档，官网 $20/月，适合日常对话、写作与轻中度编程。" },
      { slug: "claude-max-5x", official: { vendor: "anthropic", planCode: "claude-max-5x-monthly" }, name: "Claude Max 5x", summary: "Max $100/月档，官方标注 Pro 的 5 倍用量，适合高频 Claude Code 开发者。" },
      { slug: "claude-max-20x", official: { vendor: "anthropic", planCode: "claude-max-20x-monthly" }, name: "Claude Ultra", summary: "原 Max 20x（$200/月），更高周额度且取消 5 小时窗口限制，适合全天重度编程。" },
    ],
    choose: [
      "日常对话、文档与轻度写代码：Pro。",
      "每天重度用 Claude Code、Pro 经常触顶：Max 5x。",
      "不想受 5 小时窗口限制、全天高并发开发：Ultra（原 Max 20x）。",
      "Claude 风控较严，长期写代码强烈建议官方直付或可靠渠道自己账号代充；成品号务必问清是否已接码、质保周期及封号赔付。",
    ],
    officialNote: "Claude 各档窗口限制与周额度以 Anthropic 官方定价页为准，官方价格页附来源链接。",
    guide: { href: "/guides/are-ai-subscription-card-shops-reliable", label: "卡网靠谱吗：先看懂商品标题、质保和售后再下单" },
  },
  xai: {
    key: "xai",
    platform: "Grok",
    brand: "xAI",
    alias: "SuperGrok 会员",
    tiers: [
      { slug: "grok-plus", official: { vendor: "xai", planCode: "grok-plus-monthly" }, name: "Grok Plus", summary: "入门付费档，官网 $8/月，适合轻度体验实时联网与 Grok 图像生成。" },
      { slug: "supergrok", official: { vendor: "xai", planCode: "supergrok-monthly" }, name: "Grok Premium", summary: "最常见个人主力档（原 SuperGrok），官网 $30/月，配更高模型额度与深度搜索。" },
      { slug: "grok-super", official: { vendor: "xai", planCode: "supergrok-plus-monthly" }, name: "Grok Super", summary: "高配 $100/月档（原 SuperGrok Plus），面向高频推理与多任务工作流。" },
      { slug: "supergrok-heavy", official: { vendor: "xai", planCode: "grok-ultra-monthly" }, name: "Grok Ultra", summary: "最高配 $200/月档（原 SuperGrok Heavy），提供最高用量上限与最新高阶模型。" },
    ],
    choose: [
      "轻度尝鲜或预算有限：Plus（$8/月）。",
      "日常主力用 Grok 对话、实时搜索和生图：Premium（原 SuperGrok，$30/月）。",
      "高频深度推理或重度多代理任务：再看 Super（$100/月）与 Ultra（$200/月）。",
      "买卡网代充或成品号前核清是独立 grok.com 会员还是 X 平台捆绑订阅，并确认是否支持续费与质保天数。",
    ],
    officialNote: "Grok 各档最新权益与命名以 grok.com/pricing 官方说明为准，官方价格页附核验时间与来源链接。",
    guide: { href: "/guides/how-to-subscribe-ai-officially", label: "怎么自己官方订阅 AI 会员（Apple ID / Google Play / 官网）" },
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

const HUB_FLAGSHIP_TIER: Readonly<Record<string, string>> = {
  openai: "chatgpt-plus",
  google: "gemini-pro",
  anthropic: "claude-pro",
  xai: "supergrok",
};

export function hubTitle(hub: BrandHub, facts?: ReadonlyMap<string, HubTierFacts> | null): string {
  if (facts) {
    const flagshipSlug = HUB_FLAGSHIP_TIER[hub.key];
    const flagshipTier = hub.tiers.find(tier => tier.slug === flagshipSlug) ?? hub.tiers[0];
    const flagshipFacts = flagshipTier ? facts.get(flagshipTier.slug) : undefined;
    const range = flagshipFacts?.recharge ? commonPriceRange(flagshipFacts.recharge) : null;
    if (flagshipTier && range) {
      return `${hub.platform} 会员价格（${tierShortName(hub, flagshipTier)} 代充 ${range}）：${tierList(hub)} 官方与卡网比价 | PriceAI`;
    }
  }
  return `${hub.platform} 会员价格对比：${tierList(hub)} 各档官方价、代充价 | PriceAI`;
}

function tierShortName(hub: BrandHub, tier: HubTier): string {
  return tier.name
    .replace(new RegExp(`^${hub.platform}\\s+`, "i"), "")
    .replace(/^Google AI\s+/i, "");
}

/** "Go、Plus、Pro": the tier names without the brand, Pro/Ultra sizes folded into one. */
function tierList(hub: BrandHub): string {
  const names = hub.tiers.map(tier => tierShortName(hub, tier).split(" ")[0]!);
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
    return pieces.length ? [`${tierShortName(hub, tier)} ${pieces.join("，")}`] : [];
  });
  return parts.length ? `${parts.slice(0, 3).join("；")}。` : "";
}

export function hubDescription(hub: BrandHub, facts: ReadonlyMap<string, HubTierFacts> | null): string {
  const live = facts ? hubSummary(hub, facts) : "";
  return `${live}${hub.platform}（${hub.alias}）各档价格一览：${tierList(hub)} 的美国官网价、最便宜的官方地区价、代充和成品号常见价。`;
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
