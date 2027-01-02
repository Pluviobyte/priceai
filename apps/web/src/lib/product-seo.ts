import { commonPriceRange, type DeliveryLandingStats } from "./delivery-landing";

export interface ProductSeoConfig {
  /** Preferred name users actually search for, placed at the start of the title. */
  searchName?: string;
  /** Secondary alias shown once in the title/description. */
  alt?: string;
  /** "account" for finished-account/email goods where users search "购买", "subscription" otherwise. */
  intent?: "account" | "subscription";
}

export const PRODUCT_SEO_CONFIG: Readonly<Record<string, ProductSeoConfig>> = {
  "gemini-account": { searchName: "Gemini 账号", alt: "Google Gemini 成品号", intent: "account" },
  "claude-account": { searchName: "Claude 账号", alt: "Claude 成品号", intent: "account" },
  "chatgpt-account": { searchName: "ChatGPT 账号", alt: "GPT 成品号", intent: "account" },
  "resource-gmail": { searchName: "Google 邮箱 / Gmail 账号", alt: "谷歌邮箱成品号", intent: "account" },
  "chatgpt-go": { searchName: "ChatGPT Go", alt: "GPT Go" },
  "chatgpt-plus": { searchName: "ChatGPT Plus", alt: "GPT Plus" },
  "chatgpt-pro-5x": { searchName: "ChatGPT Pro 5x", alt: "GPT Pro 100 刀档" },
  "chatgpt-pro-20x": { searchName: "ChatGPT Pro 20x", alt: "GPT Pro 200 刀档" },
  "chatgpt-team": { searchName: "ChatGPT Team", alt: "GPT Team 车位" },
  "codex-credits": { searchName: "Codex 额度", alt: "Codex 代充与充值" },
  "claude-max-20x": { searchName: "Claude Ultra", alt: "Claude Max 20x" },
  "gemini-pro": { searchName: "Gemini Pro", alt: "Google AI Pro" },
  "google-ai-ultra": { searchName: "Gemini Ultra 20x", alt: "Google AI Ultra" },
  "google-ai-ultra-5x": { searchName: "Gemini Ultra 5x", alt: "Google AI Ultra 5x" },
  "supergrok": { searchName: "SuperGrok", alt: "Grok Premium" },
  "supergrok-heavy": { searchName: "Grok Ultra", alt: "SuperGrok Heavy" },
};

export interface ProductSeoFacts {
  available: number;
  shops?: number;
  rechargeStats?: DeliveryLandingStats | null;
  accountStats?: DeliveryLandingStats | null;
}

export interface ProductSeoSubject {
  slug: string;
  name: string;
  family?: string;
}

function resolveNames(subject: ProductSeoSubject) {
  const cfg = Object.hasOwn(PRODUCT_SEO_CONFIG, subject.slug) ? PRODUCT_SEO_CONFIG[subject.slug]! : null;
  const lead = cfg?.searchName ?? subject.name;
  const candidateAlt = cfg?.alt ?? (lead !== subject.name ? subject.name : undefined);
  const alt = candidateAlt && candidateAlt !== lead ? candidateAlt : undefined;
  const isAccount = cfg?.intent === "account" || subject.family === "account" || subject.family === "email";
  return { lead, alt, isAccount };
}

export function productTitle(subject: ProductSeoSubject, facts?: ProductSeoFacts | null): string {
  const { lead, alt, isAccount } = resolveNames(subject);
  const rechargeRange = facts?.rechargeStats ? commonPriceRange(facts.rechargeStats) : null;
  const accountRange = facts?.accountStats ? commonPriceRange(facts.accountStats) : null;

  if (isAccount) {
    const badge = facts && facts.available > 0 ? `（现货 ${facts.available} 条）` : "";
    return `${lead}购买与价格对比${badge}：${alt ? `${alt}实时报价` : "卡网成品号实时报价"} | PriceAI`;
  }

  if (rechargeRange) {
    return `${lead} 价格对比（代充月付 ${rechargeRange}）：${alt ? `${alt} ` : ""}代充与成品号报价 | PriceAI`;
  }
  if (accountRange) {
    return `${lead} 价格对比（成品号 ${accountRange}）：${alt ? `${alt} ` : ""}渠道报价 | PriceAI`;
  }
  if (facts && facts.available > 0) {
    return `${lead} 价格对比（现货 ${facts.available} 条）：${alt ? `${alt} ` : ""}渠道报价 | PriceAI`;
  }
  return `${lead} 价格对比：${alt ? `${alt} ` : ""}渠道报价 | PriceAI`;
}

export function productDescription(subject: ProductSeoSubject, facts?: ProductSeoFacts | null): string {
  const { lead, alt, isAccount } = resolveNames(subject);
  const also = alt ? `（${alt}）` : "";
  const rechargeRange = facts?.rechargeStats ? commonPriceRange(facts.rechargeStats) : null;
  const accountRange = facts?.accountStats ? commonPriceRange(facts.accountStats) : null;

  const liveParts: string[] = [];
  if (facts && facts.available > 0) {
    const shopPrefix = facts.shops && facts.shops > 0 ? `${facts.shops} 家卡网 ` : "";
    liveParts.push(`实时收录 ${shopPrefix}${facts.available} 条 ${lead} 现货报价`);
  }
  if (rechargeRange) liveParts.push(`代充月付常见价 ${rechargeRange}`);
  if (accountRange) liveParts.push(`成品号月付常见价 ${accountRange}`);

  const liveSentence = liveParts.length ? `${liveParts.join("，")}。` : "";
  if (isAccount) {
    return `${liveSentence}汇总 ${lead}${also} 在各卡网渠道的成品账号实时公开报价，支持按库存、质保与接码状态筛选，并可回溯原店铺与核验时间。`;
  }
  return `${liveSentence}汇总 ${lead}${also} 在各卡网渠道的代充、成品账号与兑换码实时公开报价，支持按交付方式、库存状态、质保与接码筛选，并可回溯商家原站与最近核验时间。`;
}
