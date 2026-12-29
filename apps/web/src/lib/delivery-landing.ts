import type { OfferMode } from "@price-radar/schema";
import { officialPriceHref } from "./official-subscription-links";

// People search for a way of buying, not for a plan: "gpt plus代充" and "chatgpt 成品号" are
// separate searches, and the product page answers neither by name. Each landing page is one
// product narrowed to one delivery mode, with its own URL, title and heading.

export type DeliveryKey = "recharge" | "account";

export interface DeliveryKind {
  key: DeliveryKey;
  mode: OfferMode;
  /** How buyers name it. */
  label: string;
  /** The second phrase people search it by, used once in the title. */
  searchPhrase: string;
  what: (product: string) => string;
  checks: readonly string[];
}

export const DELIVERY_KINDS: Readonly<Record<DeliveryKey, DeliveryKind>> = {
  recharge: {
    key: "recharge",
    mode: "recharge",
    label: "代充",
    searchPhrase: "充值渠道报价",
    what: product => `${product} 代充是商家把订阅开到你自己的账号上：账号还是你的，聊天记录和登录方式都不变，买的只是这一期的订阅。`,
    checks: [
      "充值方式：要不要提供账号密码或登录链接，还是只给邮箱就行。",
      "开通来源：官方正价、低价区、礼品卡还是试用资格，决定了到期后能不能自己续费。",
      "质保：订阅中途失效时补不补、补多久，以原站商品页写的为准。",
      "到账时间：自动发货还是人工处理，急用时差别很大。",
    ],
  },
  account: {
    key: "account",
    mode: "finished_account",
    label: "成品号",
    searchPhrase: "账号购买渠道报价",
    what: product => `${product} 成品号是商家已经注册好、订阅也已开通的账号，买到后直接登录使用，不用自己注册和付款。`,
    checks: [
      "账号归属：能不能改密码、换绑邮箱和手机号，改不了就随时可能被收回。",
      "是否独享：有没有其他人同时在用同一个账号。",
      "质保：封号或订阅失效后补不补号、补多久，以原站商品页写的为准。",
      "剩余时长：订阅还剩多少天，到期后能不能自己续费。",
    ],
  },
};

export interface LandingProduct {
  /** Another name the same plan is searched by. */
  alias?: string;
  official?: { vendor: string; planCode: string };
}

/** The products that get landing pages. A product with too few offers still drops out on its own. */
export const LANDING_PRODUCTS: Readonly<Record<string, LandingProduct>> = {
  "chatgpt-go": { alias: "GPT Go", official: { vendor: "openai", planCode: "chatgpt-go-monthly" } },
  "chatgpt-plus": { alias: "GPT Plus", official: { vendor: "openai", planCode: "chatgpt-plus-monthly" } },
  "chatgpt-pro-5x": { alias: "GPT Pro 100 刀档", official: { vendor: "openai", planCode: "chatgpt-pro-5x-monthly" } },
  "chatgpt-pro-20x": { alias: "GPT Pro 200 刀档", official: { vendor: "openai", planCode: "chatgpt-pro-20x-monthly" } },
  "chatgpt-pro-500": { official: { vendor: "openai", planCode: "chatgpt-pro-500-monthly" } },
  "chatgpt-team": { alias: "GPT Team 车位" },
  "codex-credits": { alias: "Codex 额度" },
  "claude-pro": { official: { vendor: "anthropic", planCode: "claude-pro-monthly" } },
  "claude-max-5x": { official: { vendor: "anthropic", planCode: "claude-max-5x-monthly" } },
  "claude-max-20x": { alias: "Claude Max 20x", official: { vendor: "anthropic", planCode: "claude-max-20x-monthly" } },
  "gemini-pro": { alias: "Gemini Pro", official: { vendor: "google", planCode: "google-ai-pro-monthly" } },
  "google-ai-ultra": { alias: "Gemini Ultra 20x", official: { vendor: "google", planCode: "google-ai-ultra-monthly" } },
  "google-ai-ultra-5x": { alias: "Gemini Ultra 5x", official: { vendor: "google", planCode: "google-ai-ultra-5x-monthly" } },
  "grok-plus": { alias: "Grok 8 刀档", official: { vendor: "xai", planCode: "grok-plus-monthly" } },
  "supergrok": { alias: "Grok 会员", official: { vendor: "xai", planCode: "supergrok-monthly" } },
  "supergrok-heavy": { alias: "Grok Ultra", official: { vendor: "xai", planCode: "grok-ultra-monthly" } },
};

/** Fewer in-stock offers, or fewer shops behind them, is a table too thin to be worth a search result. */
export const MIN_INDEXABLE_OFFERS = 5;
export const MIN_INDEXABLE_SHOPS = 3;

// The common price compares like with like: a month of the plan, open to any account.
/** Offers the shop labels as about a month. Unlabelled ones are where trials and odd lots hide. */
export const COMPARABLE_DAYS = [28, 31] as const;
/** Titles that sell a discount only some accounts qualify for, or a trial. Read by Postgres as a regex. */
export const LIMITED_OFFER_PATTERN = "半价|资格|优惠号|限优惠|首月|试用|体验|免费|0\\s*元购|零元";
/** Below this many comparable offers the quartiles say little, and no range is shown. */
export const MIN_COMPARABLE_OFFERS = 8;

export interface DeliveryLandingStats {
  total: number;
  available: number;
  shops: number;
  /** How many in-stock offers are comparable: a month, no eligibility limit, repeats of one listing counted once. */
  compared: number;
  /** Quartiles of the comparable yuan prices; null when there are none. */
  lowerQuartile: number | null;
  median: number | null;
  upperQuartile: number | null;
  latest: Date | null;
}

export function deliveryKind(key: string): DeliveryKind | null {
  return Object.hasOwn(DELIVERY_KINDS, key) ? DELIVERY_KINDS[key as DeliveryKey] : null;
}

export function landingProduct(slug: string): LandingProduct | null {
  return Object.hasOwn(LANDING_PRODUCTS, slug) ? LANDING_PRODUCTS[slug]! : null;
}

export function landingPath(slug: string, key: DeliveryKey): string {
  return `/products/${slug}/${key}`;
}

export function landingOfficialHref(product: LandingProduct): string | null {
  return product.official ? officialPriceHref(product.official) : null;
}

export function isIndexableLanding(stats: Pick<DeliveryLandingStats, "available" | "shops"> | null | undefined): boolean {
  return (stats?.available ?? 0) >= MIN_INDEXABLE_OFFERS && (stats?.shops ?? 0) >= MIN_INDEXABLE_SHOPS;
}

export function landingHeading(productName: string, kind: DeliveryKind): string {
  return `${productName} ${kind.label}价格对比`;
}

export function landingTitle(productName: string, kind: DeliveryKind, product: LandingProduct): string {
  return `${landingHeading(productName, kind)}：${product.alias ? `${product.alias} ` : ""}${kind.searchPhrase} | PriceAI`;
}

function yuan(value: number): string {
  return `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: value >= 100 ? 0 : 2 })}`;
}

/**
 * The middle half of the comparable prices. The single lowest price is a poor headline: it is
 * usually a trial, a deposit or a one-day rental, while the quartiles barely move.
 */
export function commonPriceRange(stats: DeliveryLandingStats): string | null {
  if (stats.compared < MIN_COMPARABLE_OFFERS || stats.lowerQuartile === null || stats.upperQuartile === null) return null;
  const low = yuan(stats.lowerQuartile);
  const high = yuan(stats.upperQuartile);
  return low === high ? low : `${low}–${high}`;
}

export function landingSummary(productName: string, kind: DeliveryKind, stats: DeliveryLandingStats): string {
  if (stats.available <= 0) return `当前没有有货的 ${productName} ${kind.label}报价。`;
  const range = commonPriceRange(stats);
  return `当前收录 ${stats.shops} 家店铺的 ${productName} ${kind.label}报价，有货 ${stats.available} 条${range ? `，月付常见价 ${range}` : ""}。`;
}

export function landingDescription(productName: string, kind: DeliveryKind, product: LandingProduct, stats: DeliveryLandingStats | null): string {
  const alias = product.alias ? `（也叫 ${product.alias} ${kind.label}）` : "";
  const live = stats && stats.available > 0 ? landingSummary(productName, kind, stats) : "";
  return `对比各渠道的 ${productName} ${kind.label}价格${alias}。${live}每条报价附原始商品名、库存、质保和更新时间。`;
}

/** What the common price counts, in words, for the page that shows it. */
export function commonPriceMethod(stats: DeliveryLandingStats): string | null {
  if (commonPriceRange(stats) === null) return null;
  return `常见价只统计标明 30 天左右、没有资格限制的有货报价，同一商品同一价格只算一次，共 ${stats.compared.toLocaleString("zh-CN")} 条，取中间一半的价格区间。`;
}

export function allLandings(): Array<{ slug: string; key: DeliveryKey }> {
  return Object.keys(LANDING_PRODUCTS).flatMap(slug => (Object.keys(DELIVERY_KINDS) as DeliveryKey[]).map(key => ({ slug, key })));
}
