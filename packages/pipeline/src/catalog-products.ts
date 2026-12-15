import { sql } from "drizzle-orm";
import { canonicalProducts, type Database } from "@price-radar/database";

// Which shelf each product sits on. Stated here, once, rather than inferred later from
// brand and slug: that inference needed a negative rule for 其他 ("everything that is
// not OpenAI, not a mailbox, not …"), so a newly collected mailbox would have landed in
// 其他 silently. Adding a product to a category is now one word on its own line.
const PRODUCTS = [
  ["OpenAI", "chatgpt-plus", "ChatGPT Plus", "ChatGPT Plus", "chatgpt", "subscription"],
  ["OpenAI", "chatgpt-pro", "ChatGPT Pro", "ChatGPT Pro", "chatgpt", "subscription"],
  ["OpenAI", "chatgpt-team", "ChatGPT Team", "ChatGPT Team", "chatgpt", "subscription"],
  ["OpenAI", "chatgpt-go", "ChatGPT Go", "ChatGPT Go", "chatgpt", "subscription"],
  ["OpenAI", "codex-credits", "Codex Credits", "Codex Credits", "chatgpt", "api"],
  ["Anthropic", "claude-pro", "Claude Pro", "Claude Pro", "claude", "subscription"],
  ["Anthropic", "claude-max-5x", "Claude Max 5x", "Claude Max", "claude", "subscription"],
  // Anthropic sells the $200 tier as "Ultra" since 2026-10; shops list it as both. The slug keeps its history.
  ["Anthropic", "claude-max-20x", "Claude Ultra", "Claude Max", "claude", "subscription"],
  ["Google", "gemini-pro", "Google AI Pro", "Google AI Pro", "gemini", "subscription"],
  ["Google", "google-ai-ultra", "Google AI Ultra", "Google AI Ultra", "gemini", "subscription"],
  ["Google", "google-ai-ultra-5x", "Google AI Ultra 5x", "Google AI Ultra", "gemini", "subscription"],
  ["Anthropic", "claude-team", "Claude Team 席位", "Claude Team", "claude", "subscription"],
  // xAI's 2026-10-12 tiers. The slug "supergrok" keeps its history and is now Premium.
  ["xAI", "grok-plus", "Grok Plus", "Grok", "grok", "subscription"],
  ["xAI", "supergrok", "Grok Premium（原 SuperGrok）", "Grok", "grok", "subscription"],
  ["xAI", "grok-super", "Grok Super", "Grok", "grok", "subscription"],
  ["Anysphere", "cursor-pro", "Cursor Pro", "Cursor Pro", "other", "subscription"],
  ["Perplexity", "perplexity-pro", "Perplexity Pro", "Perplexity Pro", "other", "subscription"],
  ["X", "x-premium", "X Premium", "X Premium", "grok", "subscription"],
] as const;

const ADDITIONAL_PRODUCTS = [
  ['OpenAI','chatgpt-pro-5x','ChatGPT Pro 5x','chatgpt','subscription'],
  ['OpenAI','chatgpt-pro-20x','ChatGPT Pro 20x','chatgpt','subscription'],
  // The $500 plan. Shops call it 25x, 50x or Pro Max, so the price names it.
  ['OpenAI','chatgpt-pro-500','ChatGPT Pro 500 刀档','chatgpt','subscription'],
  ['Google','google-ai-plus','Google AI Plus','gemini','subscription'],
  ['Anthropic','claude-team-premium','Claude Team Premium 席位','claude','subscription'],
  // Passing Anthropic's identity check is sold as a service, at ¥150–500 a time.
  ['Anthropic','resource-claude-kyc','Claude KYC 认证','claude','tool'],
  ['Google','gemini-account','Gemini 账号（套餐待确认）','gemini','account'],
  ['OpenAI','chatgpt-account','ChatGPT 普通账号','chatgpt','account'],
  // An account that may buy Plus at half price. Sold for ¥3–10, it is not Plus.
  ['OpenAI','chatgpt-plus-eligibility','ChatGPT Plus 半价资格号','chatgpt','account'],
  ['Anthropic','claude-account','Claude 普通账号 / 兑换号','claude','account'],
  ['xAI','grok-account','Grok 普通账号 / 体验号','grok','account'],
  ['xAI','supergrok-heavy','Grok Ultra（原 SuperGrok Heavy）','grok','subscription'],
  ['Anysphere','cursor-account','Cursor 账号（套餐待确认）','other','account'],
  ['Amazon','kiro-pro','Kiro Pro / 额度','other','subscription'],
  ['Amazon','kiro-account','Kiro 普通账号','other','account'],
  ['Suno','suno-account','Suno 账号（套餐待确认）','other','account'],
  // Video generation names the category, the model names the product.
  ['ByteDance','dreamina-account','视频生成 · 即梦 Dreamina','video','account'],
  ['Runway','video-runway-max','视频生成 · Runway Max','video','subscription'],
  ['Runway','video-runway-pro','视频生成 · Runway Pro','video','subscription'],
  ['Kuaishou','video-kling','视频生成 · 可灵 Kling','video','subscription'],
  ['Adobe','video-firefly','视频生成 · Adobe Firefly','video','account'],
  // Design and office tools the shops resell alongside the AI plans.
  ['Canva','design-canva','设计办公 · Canva 可画','design','subscription'],
  ['Figma','design-figma','设计办公 · Figma','design','account'],
  ['Notion','design-notion','设计办公 · Notion AI','design','subscription'],
  // Domestic models, sold as unlimited-use day and week cards.
  ['DeepSeek','domestic-deepseek','国产模型 · DeepSeek','domestic','subscription'],
  ['ByteDance','domestic-doubao','国产模型 · 豆包 Doubao','domestic','subscription'],
  ['Google','resource-gmail','Gmail / Google 邮箱','mail','email'],
  ['Microsoft','resource-outlook','Outlook / Hotmail 邮箱','mail','email'],
  ['Apple','resource-icloud','iCloud 邮箱','mail','email'],
  ['Education','resource-education-email','教育邮箱','mail','email'],
  ['Mail','resource-email','其他邮箱','mail','email'],
  ['Apple','resource-apple-account','Apple ID / 苹果账号','other','account'],
  ['OpenAI','resource-openai-verification','OpenAI / ChatGPT 验证服务','verification','phone'],
  ['Google','resource-google-verification','Google / Gemini 验证服务','verification','phone'],
  ['Anthropic','resource-claude-verification','Claude / Anthropic 接码','verification','phone'],
  ['Anysphere','resource-cursor-verification','Cursor 接码','verification','phone'],
  ['Meta','resource-meta-verification','Meta / Muse 接码','verification','phone'],
  ['Meta','resource-instagram-verification','Instagram / Threads 接码','verification','phone'],
  ['PayPal','resource-paypal-verification','PayPal 接码','verification','phone'],
  // A number sold for no platform in particular, or for several at once.
  ['Verification','resource-phone-verification','通用接码','verification','phone'],
  ['Verification','resource-identity-verification','真人 / KYC 验证','verification','tool'],
  ['Telegram','resource-telegram-premium','Telegram Premium','other','subscription'],
  // Shops sell guides and helper tools alongside subscriptions. They are real goods,
  // so they get their own entries instead of being dropped from the catalog.
  ['Guide','resource-tutorial','使用教程 / 攻略','other','tool'],
  ['Tool','resource-tool','账号工具 / 助手','other','tool'],
  // A relay's prepaid balance names every model it proxies; it is none of their plans.
  ['Relay','api-transit-credit','API 中转额度 / 卡密','other','api'],
  ['Meta','muse-ai','Muse AI 账号','other','account'],
  // Goods the same shops sell beside AI plans. They are listed so a shopper finds them,
  // and they never count towards a shop being an AI shop (see isAiRelevantProduct).
  ['Codeium','windsurf-account','Windsurf 账号','other','account'],
  ['Duolingo','duolingo-super','多邻国 Super 会员','other','subscription'],
  ['Telegram','resource-telegram-account','Telegram 账号','other','account'],
  ['X','resource-x-account','X / 推特账号','other','account'],
  ['Social','resource-social-account','社媒账号','other','account'],
  ['Card','resource-virtual-card','虚拟卡','other','tool'],
  ['Card','resource-gift-card','礼品卡','other','tool'],
  ['Other','resource-other','其他商品','other','tool'],
] as const;

export async function seedCanonicalProducts(db: Database): Promise<number> {
  await db
    .insert(canonicalProducts)
    .values(
      PRODUCTS.map(([brand, slug, displayName, planFamily, category, family]) => ({
        brand,
        slug,
        displayName,
        planFamily,
        category,
        family,
        billingPeriod: "month",
        baseDurationDays: 30,
      })),
    )
    // The category has to reach rows that already exist, exactly as the display name
    // does. These were seeded long ago, so insert-only would have left every one of them
    // on the default shelf 其他 for ever, and SuperGrok under the name xAI dropped on
    // 2026-10-12. Billing fields stay untouched.
    .onConflictDoUpdate({
      target: canonicalProducts.slug,
      set: { displayName: sql`excluded.display_name`, planFamily: sql`excluded.plan_family`,
        category: sql`excluded.category`, family: sql`excluded.family` },
    });
  // This list is the naming authority. Renaming here has to reach a catalogue that
  // already holds the row, or 即梦 keeps its old name while the siblings created beside
  // it carry the category prefix. Checked before switching: every published display name
  // already matched this list exactly, so updating overwrites nothing anyone chose.
  await db.insert(canonicalProducts).values(ADDITIONAL_PRODUCTS.map(([brand,slug,displayName,category,family]) => ({
    brand,slug,displayName,category,family,planFamily:displayName,
  }))).onConflictDoUpdate({
    target: canonicalProducts.slug,
    set: { displayName: sql`excluded.display_name`, planFamily: sql`excluded.plan_family`,
      category: sql`excluded.category`, family: sql`excluded.family` },
  });
  return PRODUCTS.length + ADDITIONAL_PRODUCTS.length;
}
