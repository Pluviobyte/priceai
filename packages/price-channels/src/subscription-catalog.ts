export type OfficialSubscriptionBillingPeriod = "month" | "year" | "one_time";

export interface OfficialSubscriptionPlanCatalogItem {
  vendor: string;
  planCode: string;
  displayName: string;
  billingPeriod: OfficialSubscriptionBillingPeriod;
  officialUrl: string;
}

export interface OfficialSubscriptionRegionCatalogItem {
  countryCode: string;
  storefront: string;
  displayName: string;
  currency: string;
}

/**
 * 官方订阅采集与前台目录共享的套餐定义。
 * 价格不放在这里：金额只能来自带证据和核验时间的价格记录。
 */
export const OFFICIAL_SUBSCRIPTION_PLAN_CATALOG: readonly OfficialSubscriptionPlanCatalogItem[] = [
  { vendor: "openai", planCode: "chatgpt-go-monthly", displayName: "ChatGPT Go", billingPeriod: "month", officialUrl: "https://help.openai.com/en/articles/11989085-what-is-chatgpt-go" },
  { vendor: "openai", planCode: "chatgpt-plus-monthly", displayName: "ChatGPT Plus", billingPeriod: "month", officialUrl: "https://help.openai.com/en/articles/6950777-what-is-chatgpt-plus" },
  { vendor: "openai", planCode: "chatgpt-pro-5x-monthly", displayName: "ChatGPT Pro 5x", billingPeriod: "month", officialUrl: "https://help.openai.com/en/articles/9793128-what-is-chatgpt-pro" },
  { vendor: "openai", planCode: "chatgpt-pro-20x-monthly", displayName: "ChatGPT Pro 20x", billingPeriod: "month", officialUrl: "https://help.openai.com/en/articles/9793128-what-is-chatgpt-pro" },
  // OpenAI's own name for the $500 plan; the checkout config calls it "promax".
  { vendor: "openai", planCode: "chatgpt-pro-500-monthly", displayName: "ChatGPT Pro 500", billingPeriod: "month", officialUrl: "https://help.openai.com/en/articles/9793128-what-is-chatgpt-pro" },
  { vendor: "anthropic", planCode: "claude-pro-monthly", displayName: "Claude Pro", billingPeriod: "month", officialUrl: "https://support.claude.com/en/articles/11049762-choosing-a-claude-ai-plan" },
  { vendor: "anthropic", planCode: "claude-pro-annual", displayName: "Claude Pro Annual", billingPeriod: "year", officialUrl: "https://support.claude.com/en/articles/11049762-choosing-a-claude-ai-plan" },
  { vendor: "anthropic", planCode: "claude-max-5x-monthly", displayName: "Claude Max 5x", billingPeriod: "month", officialUrl: "https://support.claude.com/en/articles/11049762-choosing-a-claude-ai-plan" },
  { vendor: "anthropic", planCode: "claude-max-20x-monthly", displayName: "Claude Ultra（原 Max 20x）", billingPeriod: "month", officialUrl: "https://support.claude.com/en/articles/11049762-choosing-a-claude-ai-plan" },
  { vendor: "google", planCode: "google-ai-plus-monthly", displayName: "Google AI Plus (400 GB)", billingPeriod: "month", officialUrl: "https://gemini.google/subscriptions/" },
  { vendor: "google", planCode: "google-ai-pro-monthly", displayName: "Google AI Pro (5 TB)", billingPeriod: "month", officialUrl: "https://gemini.google/subscriptions/" },
  { vendor: "google", planCode: "google-ai-ultra-5x-monthly", displayName: "Google AI Ultra 5x (20 TB)", billingPeriod: "month", officialUrl: "https://gemini.google/subscriptions/" },
  { vendor: "google", planCode: "google-ai-ultra-monthly", displayName: "Google AI Ultra 20x (30 TB)", billingPeriod: "month", officialUrl: "https://gemini.google/subscriptions/" },
  // xAI renamed the tiers on 2026-10-12; the plan codes keep their old identity so price
  // history and App Store aliases (still "SuperGrok"/"SuperGrok Plus") stay attached.
  { vendor: "xai", planCode: "grok-plus-monthly", displayName: "Grok Plus（原 SuperGrok Lite）", billingPeriod: "month", officialUrl: "https://x.ai/pricing" },
  { vendor: "xai", planCode: "supergrok-monthly", displayName: "Grok Premium（原 SuperGrok）", billingPeriod: "month", officialUrl: "https://x.ai/pricing" },
  { vendor: "xai", planCode: "supergrok-plus-monthly", displayName: "Grok Super（原 SuperGrok Plus）", billingPeriod: "month", officialUrl: "https://x.ai/pricing" },
  { vendor: "xai", planCode: "grok-ultra-monthly", displayName: "Grok Ultra（原 SuperGrok Heavy）", billingPeriod: "month", officialUrl: "https://x.ai/pricing" },
];

/** 页面默认展示的重点地区。完整商店与国家目录见 storefront-catalog.ts。 */
export const OFFICIAL_SUBSCRIPTION_REGION_CATALOG: readonly OfficialSubscriptionRegionCatalogItem[] = [
  { countryCode: "US", storefront: "us", displayName: "美国", currency: "USD" },
  { countryCode: "GB", storefront: "gb", displayName: "英国", currency: "GBP" },
  { countryCode: "AU", storefront: "au", displayName: "澳大利亚", currency: "AUD" },
  { countryCode: "CA", storefront: "ca", displayName: "加拿大", currency: "CAD" },
  { countryCode: "JP", storefront: "jp", displayName: "日本", currency: "JPY" },
  { countryCode: "IN", storefront: "in", displayName: "印度", currency: "INR" },
  { countryCode: "TR", storefront: "tr", displayName: "土耳其", currency: "TRY" },
  { countryCode: "BR", storefront: "br", displayName: "巴西", currency: "BRL" },
  { countryCode: "TW", storefront: "tw", displayName: "中国台湾", currency: "TWD" },
  { countryCode: "SG", storefront: "sg", displayName: "新加坡", currency: "SGD" },
  { countryCode: "PH", storefront: "ph", displayName: "菲律宾", currency: "PHP" },
  { countryCode: "ID", storefront: "id", displayName: "印度尼西亚", currency: "IDR" },
];
