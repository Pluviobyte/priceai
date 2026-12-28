// Pay-as-you-go API list prices, read by hand from each vendor's own pricing page on the date
// below (standard tier: not batch, not priority, base context tier). US dollars per million
// tokens. Re-check against the source link before changing a figure; a model the vendor has
// retired should be removed, not left with its last price.

export const API_PRICES_CHECKED_ON = "2026-12-16";

export type ApiVendor = "openai" | "anthropic" | "google" | "xai";

export interface ApiModelPrice {
  vendor: ApiVendor;
  id: string;
  name: string;
  input: number;
  /** Price of input tokens served from the prompt cache. */
  cachedInput: number;
  output: number;
  /** A condition under which the vendor charges more than the figures above. */
  surcharge?: string;
  /** Who can buy the model, when not every API account can. */
  availability?: string;
}

export const API_PRICE_SOURCES: Readonly<Record<ApiVendor, { label: string; subscription: string; url: string }>> = {
  openai: { label: "OpenAI", subscription: "ChatGPT", url: "https://developers.openai.com/api/docs/pricing" },
  anthropic: { label: "Anthropic", subscription: "Claude", url: "https://platform.claude.com/docs/en/about-claude/pricing" },
  google: { label: "Google", subscription: "Gemini", url: "https://aistudio.google.com/docs/pricing" },
  xai: { label: "xAI", subscription: "Grok", url: "https://docs.x.ai/developers/models" },
};

const OPENAI_LONG = "单次输入超过 27.2 万 token 时单价更高";
const XAI_LONG = "单次输入达到 20 万 token 时整次请求按 2 倍计价";

export const API_MODEL_PRICES: readonly ApiModelPrice[] = [
  // GPT-6.2 Astra is still sold at the same price; the newer version stands in for both.
  { vendor: "openai", id: "gpt-6.3-astra", name: "GPT-6.3 Astra", input: 8, cachedInput: 0.4, output: 40, surcharge: OPENAI_LONG },
  { vendor: "openai", id: "gpt-6.2-sol", name: "GPT-6.2 Sol", input: 2, cachedInput: 0.1, output: 10, surcharge: OPENAI_LONG },
  { vendor: "openai", id: "gpt-6.1-terra", name: "GPT-6.1 Terra", input: 1, cachedInput: 0.05, output: 5, surcharge: OPENAI_LONG },
  { vendor: "openai", id: "gpt-6-luna", name: "GPT-6 Luna", input: 0.1, cachedInput: 0.01, output: 0.5, surcharge: OPENAI_LONG },
  { vendor: "anthropic", id: "claude-fable-5-2", name: "Claude Fable 5.2", input: 8, cachedInput: 0.2, output: 40 },
  { vendor: "anthropic", id: "claude-opus-5-5", name: "Claude Opus 5.5", input: 4, cachedInput: 0.2, output: 20 },
  { vendor: "anthropic", id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", input: 2, cachedInput: 0.1, output: 10 },
  { vendor: "anthropic", id: "claude-haiku-5-5", name: "Claude Haiku 5.5", input: 0.1, cachedInput: 0.01, output: 0.5, surcharge: "单次输入超过 10 万 token 时按 5 倍计价" },
  // Listed after the general models so it is never the calculator's default choice.
  { vendor: "anthropic", id: "claude-mythos-5-2", name: "Claude Mythos 5.2", input: 8, cachedInput: 0.2, output: 40, availability: "只开放给通过 Anthropic 认证的机构" },
  { vendor: "google", id: "gemini-4-carbon", name: "Gemini 4 Carbon", input: 4, cachedInput: 0.2, output: 20 },
  { vendor: "google", id: "gemini-4-neon", name: "Gemini 4 Neon", input: 3, cachedInput: 0.15, output: 15 },
  { vendor: "google", id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", input: 1.5, cachedInput: 0.075, output: 7.5 },
  // Introductory price through 2026-12-31; doubles on 2027-01-01 UTC.
  { vendor: "google", id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", input: 0.75, cachedInput: 0.075, output: 3.75, surcharge: "2027 年 1 月 1 日起单价翻倍（输入 $1.50、输出 $7.50）" },
  { vendor: "google", id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", input: 0.3, cachedInput: 0.03, output: 2.5 },
  { vendor: "xai", id: "grok-4.7", name: "Grok 4.7", input: 2, cachedInput: 0.5, output: 6, surcharge: XAI_LONG },
  { vendor: "xai", id: "grok-4.5", name: "Grok 4.5", input: 2, cachedInput: 0.3, output: 6, surcharge: XAI_LONG },
  { vendor: "xai", id: "grok-4.3", name: "Grok 4.3", input: 1.25, cachedInput: 0.2, output: 2.5, surcharge: XAI_LONG },
];

const GEMINI_38_FLASH_STANDARD_EFFECTIVE_MS = Date.UTC(2027, 0, 1, 0, 0, 0);

/** Returns API list prices active at `now`, applying scheduled published rate changes. */
export function getApiModelPrices(now = new Date()): readonly ApiModelPrice[] {
  if (now.getTime() < GEMINI_38_FLASH_STANDARD_EFFECTIVE_MS) return API_MODEL_PRICES;
  return API_MODEL_PRICES.map((model) =>
    model.id === "gemini-3.8-flash"
      ? { vendor: model.vendor, id: model.id, name: model.name, input: 1.5, cachedInput: 0.15, output: 7.5 }
      : model,
  );
}
