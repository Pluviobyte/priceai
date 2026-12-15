import type {
  ClassificationResult,
  OfferAttributes,
  OfferMode,
  RawOfferInput,
} from "@price-radar/schema";

const VERSION = "rules-2026-12-15.2";

interface ProductRule {
  slug: string;
  include: RegExp[];
  exclude?: RegExp[];
  /** Every pattern must also match. Gates brandless plan words on card-shop wording. */
  require?: RegExp[];
  /** A condition a pattern cannot state, such as "names exactly this price tier". */
  test?: (text: string) => boolean;
}

// Card-shop purchase wording. Note: `\b` is defined on [A-Za-z0-9_] and therefore
// never matches beside a Chinese character, so these alternatives carry no `\b`.
const PURCHASE_CONTEXT = /充值|代充|直充|成品|普号|空号|账号|月卡|年卡|季卡|周卡|质保|订阅|卡密|兑换|cdk|秒发|自动发货|车位|席位|拼车|轮转|开票|发票|反代|会员|限制/i;

// Other vendors' plans, and unrelated memberships that also use "plus"/"team".
// Only the brandless rules below consult these; branded rules keep reporting
// cross-vendor matches as conflicts.
const VENDOR_OTHER = /claude|gemini|google\s*ai|grok|cursor|perplexity|kiro|suno|即梦|dreamina|midjourney|sora|runway|kling|可灵|canva|可画|figma|notion|firefly|deepseek|豆包|doubao|windsurf|devin|lovable|manus|copilot|duolingo|多邻国|capcut|augment|elevenlabs|heygen/i;
const NON_AI_BRANDS = /京东|淘宝|拼多多|百度|华为|小米|腾讯|爱奇艺|优酷|芒果|酷狗|网易云|喜马拉雅|剪映|网盘|文库|影视|视频会员|音乐|打车|外卖|粉丝|抖音|快手|美团|饿了么|迅雷|夸克|steam|netflix|spotify|youtube|disney|office|wps/i;

// Another vendor's assistant, often shelved under an OpenAI category by mistake.
// 豆包 and DeepSeek are sold widely enough here to have their own products, so they are
// no longer swept aside as somebody else's assistant. The rest still are: each reaches
// one or two shops, too few to price, and they would otherwise land on an OpenAI shelf.
const OTHER_ASSISTANTS = /文心|通义|讯飞|kimi|智谱|glm|混元/i;

// A phone-verification service is sold per use; 马/🐎 is the common homophone for 码.
// "已接码"/"未接马" instead describes an account that is already verified, so it is an
// attribute of the thing being sold and must never outrank the plan or mailbox it modifies.
// Shops also sell the step itself without the word 接码: "【codex手机号验证】", "Codex过一次性验证".
const VERIFICATION_SERVICE = /(?<![已未带含不])接\s*(?:码|马|🐎)(?!\s*(?:后|之后|可(?!以?二次)|能|即))|(?<![未没不无]绑定?手机)验证码|(?:codex|gpt|openai)\s*手机号(?!\s*已)|(?<![免无需不绑已])手机号\s*验证|一次性验证/i;

// A mailbox bundled with an AI account is an accessory; a mailbox sold in order to
// register one announces itself ("长效微软邮箱注册") and stays a mailbox offer.
const MAILBOX_AS_ITEM = /(?:长效|注册专用|注册用|账密|自助)[^,，。]{0,8}邮箱|空邮箱|隐私邮箱|邮箱[^,，。]{0,6}(?:注册|账密|直登|成品|自助)/i;

// Mentioning Plus is not selling Plus: "非plus" denies it, "可升级plus"/"开plus绑定专用"
// describe what a mailbox can later be used for, and 子邮箱/隐私邮箱 name the mailbox itself.
// A listing that says it is "不是成品Plus" sells a mailbox for Plus accounts, not Plus itself; one
// at ¥1.1 was the cheapest "ChatGPT Plus" offer in November 2026.
const PLUS_NOT_SOLD = /非\s*plus|不是\s*(?:成品\s*)?plus|(?:可|支持|能)\s*升级[^a-z]{0,2}plus|开\s*plus[^。]{0,4}(?:绑定|专用)|子邮箱|隐私邮箱|邮箱\s*母号|free\s*号/i;

// Card shops file tutorials, tools and spare mailboxes under a plan's category, which
// then sets that plan's minimum price. None of these deliver the subscription itself.
// Resource products are exempt: a mailbox or verification listing is its own product.
const NOT_A_SUBSCRIPTION = /教程|橙皮书|破甲|破限|提链|返利|不含\s*(?:plus|账号|会员)/i;
// "gmail free成品号（不含plus）" rules out the subscription, not the free account.
const NOT_A_PRODUCT = /教程|橙皮书|破甲|破限|提链|返利|不含\s*账号/i;

// Naming a plan is not selling it. "（类似于SuperGroK bot）" compares a Muse AI account
// with Grok, and "免kyc可以开pro套餐" says what a free Claude account can be upgraded to.
// Both phrases are cut before the plan rules see the text.
const COMPARISON_PHRASE = /(?:类似于?|对标|媲美|平替|同款|堪比|替代)[^）)】\]，,。|｜]{0,30}/gi;
const UPGRADE_PHRASE = /(?:可以|可|能|支持)\s*(?:开通|开|升级|升)\s*(?:pro|plus|max|team)(?:\s*(?:套餐|会员))?/gi;

// "Claude注册 手机号接码（codex不要拍）" names Codex only to turn its buyers away.
const TURNED_AWAY = /[（(【][^）)】]{0,12}(?:不要拍|勿拍|别拍|不支持)[^）)】]{0,8}[）)】]/g;

function stripNonSaleMentions(text: string): string {
  return text.replace(COMPARISON_PHRASE, " ").replace(UPGRADE_PHRASE, " ").replace(TURNED_AWAY, " ");
}

// A title that calls the goods a free or basic account sells the account, not the plan
// on whose shelf it sits ("G free普号 … 专为team车优化" under "PLUS/Team").
const ACCOUNT_SIGNAL = /普号|普通号|普通账号|空号|白号|\bfree\b(?!\s*(?:trial|试用))/i;
// "Claude Pro 代充…也可提供已过kyc的普号" sells the plan and offers an account as an extra.
const PLAN_PURCHASE = /代[充冲]|直[充冲]|官[充冲]|充值(?!专用)|月卡|订阅/;
const PLAN_ACCOUNT: Record<string, string> = {
  "chatgpt-plus": "chatgpt-account", "chatgpt-pro": "chatgpt-account", "chatgpt-pro-5x": "chatgpt-account",
  "chatgpt-pro-20x": "chatgpt-account", "chatgpt-pro-500": "chatgpt-account", "chatgpt-team": "chatgpt-account", "chatgpt-go": "chatgpt-account",
  "chatgpt-plus-eligibility": "chatgpt-account",
  "claude-pro": "claude-account", "claude-max-5x": "claude-account", "claude-max-20x": "claude-account",
  "claude-team": "claude-account", "claude-team-premium": "claude-account",
  "gemini-pro": "gemini-account", "google-ai-plus": "gemini-account", "google-ai-ultra": "gemini-account", "google-ai-ultra-5x": "gemini-account",
  "grok-plus": "grok-account", supergrok: "grok-account", "grok-super": "grok-account", "supergrok-heavy": "grok-account",
  "cursor-pro": "cursor-account", "kiro-pro": "kiro-account",
};

// OpenAI sells Pro at $100, $200 and $500 a month, and shops name the tier by its price
// ("Pro200", "500刀", "$500") as often as by its multiple. The multiples moved when the
// $500 tier arrived ("Pro 100｜10X｜原5X", "Pro 25x", "Pro 50x"), so both are read and a
// bare "10x" names no tier. A listing naming two tiers ("x10/200刀 x25/500刀") sells both
// and matches both rules, which reports the conflict instead of guessing.
const USD_UNIT = "(?:刀|美元|美金|美刀|usd|\\$|💲)";
const proTierPrice = (amount: number) => new RegExp(
  `(?<![0-9.])${amount}\\s*${USD_UNIT}|\\$\\s*${amount}(?![0-9])|(?<![a-z])pro\\s*[-·]?\\s*${amount}(?![0-9%x])`, "i");
// "20xPRO" runs the multiple into the plan word; "25x" must not read as "5x". On its own,
// without a brand or the word Pro, a multiple counts only where it starts a word:
// "Max20X" is Claude's.
function multiple(n: string, standalone = false): RegExp {
  return new RegExp(`${standalone ? "(?<![a-z0-9.])" : "(?<![0-9.])"}(?:${n})\\s*x(?:(?![a-z0-9])|(?=pro|cdk))`, "i");
}
const PRO_TIERS: ReadonlyArray<readonly [number, RegExp, RegExp]> = [
  [100, proTierPrice(100), multiple("5")],
  [200, proTierPrice(200), multiple("20")],
  [500, proTierPrice(500), new RegExp(`${multiple("25|50").source}|(?<![a-z])pro\\s*max(?![a-z])`, "i")],
];
function proTiers(text: string): Set<number> {
  return new Set(PRO_TIERS.filter(([, price, name]) => price.test(text) || name.test(text)).map(([tier]) => tier));
}
// "OpenAI Pro 50X 额度｜10美金" sells dollars of API use drawn from a Pro account, at ¥13.
const POOL_CREDIT = /额度\s*[｜|丨]\s*\d+\s*(?:美金|美元|刀|usd)/i;
const sellsProTier = (tier: number) => (text: string) => !POOL_CREDIT.test(text) && proTiers(text).has(tier);
const PRO_TIER_OF: Readonly<Record<string, number>> = { "chatgpt-pro-5x": 100, "chatgpt-pro-20x": 200, "chatgpt-pro-500": 500 };
const OPENAI_NAMED = /chat\s*gpt|gpt|codex|openai/i;
const PRO_WORD = /(?<![a-fh-wyz])pro(?:max)?(?![a-z])/i;

// KYC and face checks are sold as a service on the buyer's own account. An account that
// has already passed ("已过kyc的成品号", "免K") and a recharge that mentions the check are
// still an account and a recharge.
const KYC_SERVICE = /kyc|实名认证|人脸(?:认证|验证|识别)|真人(?:认证|验证)|persona|门户(?:认证|验证)/i;
const KYC_NOT_SOLD = /(?:必须|需要?|须|要求)\s*(?:先|自行|自己)?\s*(?:过|完成|做)?\s*kyc|提取|成品|普号|账号|[代直官]充|充值|月卡|年卡|订阅(?!\s*kyc)|(?:已过?|已完成|已解决|已实名|免|带|含|无需)\s*k(?:yc)?(?![a-z])/i;

// A card is named by its face value or its BIN ("0刀卡", "VISA $0卡4859", "5刀卡(5556卡头)");
// "已过VISA验证" describes an account, not a card for sale.
const VIRTUAL_CARD = /虚拟卡|虛擬卡|虚拟信用卡|[0-9零一]\s*(?:刀|美元|美金)\s*卡(?![密充付网券])|\$\s*[0-9]+\s*(?:试用)?卡|试用卡|卡头|visa\s*虚拟|master\s*card/i;

// An account whose listing mentions how it logs in ("API接码登录") is still an account.
const ACCOUNT_WORD = /账号|账户|成品号|老号|新号|白号|年号|月号|飞机号|电报号|精养|直登|协议号|统一密码|session|tdata/i;
function accountNotCodeService(text: string): boolean {
  return !VERIFICATION_SERVICE.test(text) || ACCOUNT_WORD.test(text);
}

// "附赠 SuperGrok" in a ChatGPT listing gives Grok away; it does not sell it.
const GROK_BUNDLED = /(?:包含|含|附赠|赠送|送)[^。]{0,10}(?:super)?grok/i;

const NOT_CHATGPT_TIER = /(?<![a-z])ultra(?![a-z])/i;

const productRules: ProductRule[] = [
  // xAI renamed its tiers on 2026-10-12: Plus $8 (was SuperGrok Lite), Premium $30 (was
  // SuperGrok), Super $100 (was SuperGrok Plus), Ultra $200 (was SuperGrok Heavy). Shops
  // still sell both names, and "Super" now means two plans three times apart: "旧版 Super
  // 30美元" is Premium, "新版 Super 100$" is Super. A tier word or price decides; a bare
  // "SuperGrok" keeps its old meaning, Premium. These rules lead because a listing that
  // names Grok is never a ChatGPT plan, whatever shelf it sits on.
  {
    slug: "supergrok-heavy",
    include: [/grok[\s\S]*(?:heavy|ultra)|(?:heavy|ultra)[\s\S]*grok/i, /grok[\s\S]{0,20}(?:(?:200|300)\s*(?:刀|美元|美金|\$|usd)|50\s*x)/i],
    exclude: [GROK_BUNDLED],
  },
  {
    slug: "supergrok",
    include: [
      /grok[\s\S]*premium|premium[\s\S]*grok/i,
      /grok[\s\S]{0,20}(?<![0-9])4\s*x(?![a-z0-9])/i,
      /grok[\s\S]{0,30}(?:旧版|(?<![0-9])30\s*(?:刀|美元|美金|\$|usd))|(?:旧版|(?<![0-9])30\s*(?:刀|美元|美金|\$|usd))[\s\S]{0,30}grok/i,
    ],
    exclude: [GROK_BUNDLED, /(?:x[-\s]*twitter|twitter|推特)[^。]{0,8}premium/i],
  },
  {
    slug: "grok-super",
    include: [
      /grok[\s\S]{0,30}(?:(?<![0-9])100\s*(?:刀|美元|美金|\$|usd)|(?<![0-9])15\s*x)/i,
      /cursor\s*super/i,
      /(?:新版|四合一|三合一)[\s\S]{0,30}super|super[\s\S]{0,30}(?:新版|四合一|三合一)/i,
    ],
    require: [/grok/i],
    exclude: [GROK_BUNDLED],
  },
  {
    slug: "grok-plus",
    include: [/grok[\s\S]{0,12}(?:plus|lite)(?![a-z])/i, /grok[\s\S]{0,20}(?<![0-9])8\s*(?:刀|美元|美金|\$|usd)/i],
    exclude: [GROK_BUNDLED],
  },
  {
    slug: "supergrok",
    include: [/supergrok/i, /\bgrok[\s\S]{0,6}super(?![a-z])/i],
    exclude: [GROK_BUNDLED],
  },
  // A relay's prepaid balance ("耀耀中转站 5USD … claude，codex plus/pro大模型API卡密")
  // names every model it proxies, so it has to be caught before any plan rule.
  {
    slug: "api-transit-credit",
    include: [/中转站|中转\s*api|api\s*中转|(?:大模型|模型)\s*api|api\s*(?:卡密|额度|余额)/i],
  },
  {
    slug: "codex-credits",
    // "codex100额度" runs the amount into the name, and "G1000点数官方充值" drops the name.
    include: [/(?<![a-z])codex(?![a-z]).*(?:额度|点数|credits?)/i, /(?<![a-z])g\s*\d+\s*点数/i],
    // "codex12到24小时team相当于plus额度比plus多" compares allowances; it sells a Team seat.
    exclude: [/接马|接码|绑定|手机号|邀请|相当于\s*plus|额度比/i],
  },
  // "Plus半价资格号（不是成品Plus!!!）" is an account that may buy Plus at half price, not
  // Plus. At ¥3–10 it set the Plus minimum for the whole site.
  {
    slug: "chatgpt-plus-eligibility",
    include: [/资格(?:号|账号|账户)|半价[\s\S]{0,8}(?:资格|试用)|(?:资格|试用)[\s\S]{0,8}半价/i],
    require: [/plus|半价/i],
    // "Plus可直接充值，Premium、Super、Ultra确认…半价资格" lists Grok tiers. A half-price
    // top-up "仅限半价资格号购买" sells Plus itself, unless it says it is no finished Plus.
    exclude: [
      VENDOR_OTHER, /premium|super|ultra/i,
      /^(?![\s\S]*(?:不是\s*成品|非成品|只是资格|无代充))[\s\S]*(?:充值|卡充|[直代官实]充|实付|卡密|成品号)/i,
      /(?:仅限|须|搭配|自己准备)[\s\S]{0,6}半价资格/,
    ],
  },
  {
    slug: "chatgpt-team",
    include: [/(?:chat\s*gpt|g[-\s]*p[-\s]*t|openai).*\bteam\b/i, /\bg\s*team\b/i],
  },
  {
    slug: "chatgpt-go",
    // Shops write "Codex Go" as often as "GPT Go"; both are the Go plan, not Team.
    include: [/(?:chat\s*gpt|gpt|codex)[\s\S]{0,8}\bgo\b/i],
  },
  {
    slug: "chatgpt-pro-500",
    include: [OPENAI_NAMED],
    require: [PRO_WORD],
    test: sellsProTier(500),
    exclude: [/教程|免费|free/i],
  },
  {
    slug: "chatgpt-pro-5x",
    include: [OPENAI_NAMED],
    require: [PRO_WORD],
    test: sellsProTier(100),
    exclude: [/教程|免费|free/i],
  },
  {
    slug: "chatgpt-pro-20x",
    include: [OPENAI_NAMED],
    require: [PRO_WORD],
    test: sellsProTier(200),
    exclude: [/教程|免费|free/i],
  },
  {
    slug: "chatgpt-pro",
    include: [
      /\bchat\s*gpt\b.*\bpro(?:\b|(?=\d))/i,
      /\bgpt[-\s]*(?:\d+\s*x)?[-\s]*pro(?:\b|(?=\d))/i,
    ],
    exclude: [/教程|免费|free/i],
    test: (text) => proTiers(text).size === 0,
  },
  {
    slug: "chatgpt-plus",
    include: [
      /\bchat\s*gpt\b.*\bplus\b/i,
      /\bgpt(?:[-\s]+|\s*)plus\b/i,
      /\bgpt\s*(?:[一二三四五六七八九十0-9]+个月|月卡|年卡)\s*plus\b/i,
      /\bg[-\s]*plus\b/i,
      // Bidirectional: "Codex Plus" and "Plus 代充" must both resolve.
      /plus[\s\S]*(?:codex|成品|账号|充值|代充)|(?:codex|成品|账号|充值|代充)[\s\S]*plus/i,
    ],
    exclude: [/\b(?:pro|go|team|k12|free)\b|额度/i, VERIFICATION_SERVICE, PLUS_NOT_SOLD],
  },
  // Sold to people whose own Claude account was asked to verify; ¥60–500 a time, and
  // nothing like the plan whose name it carries.
  {
    slug: "resource-claude-kyc",
    include: [/claude|anthropic/i],
    require: [KYC_SERVICE],
    exclude: [KYC_NOT_SOLD, /教程|提链|代提|代触发/],
  },
  // A Premium seat (6.25x) costs about four Standard seats (1.25x); one "Claude Team"
  // product priced the dearer seat under the cheaper one's minimum.
  {
    slug: "claude-team-premium",
    include: [/claude[\s\S]*(?:premium\s*(?:seat|席位)|高级席位|6\.25\s*x)|(?:高级席位|6\.25\s*x)[\s\S]*claude/i],
  },
  {
    slug: "claude-team",
    include: [/\bclaude\b[\s\S]*(?:\bteam\b|席位)/i],
  },
  {
    slug: "claude-max-20x",
    // "Max20x" runs the word into the multiple, leaving no boundary before the digits.
    include: [/\bclaude\b.*(?:\bmax\s*|\b)20\s*x\b/i],
  },
  {
    slug: "claude-max-5x",
    include: [/\bclaude\b.*(?:\bmax\s*|\b)5\s*x\b/i],
  },
  // Anthropic renamed Max 20x to Ultra in October 2026, and shops followed: "Claude Ultra
  // 成品号", "ClaudeUltra成品号" (no boundary after the name), "Ultra 20X成品号" on a Claude
  // shelf. A listing that also names 5x sells Max 5x ("Max 5x 成品｜max ultra 都有"), and
  // "（普,Pro,Max,ultra)" lists every tier rather than selling this one.
  {
    slug: "claude-max-20x",
    include: [/(?<![a-z])claude(?:\s*|(?![a-z])[\s\S]*(?<![a-z]))ultra(?![a-z])|(?<![a-z])ultra(?![a-z])[\s\S]*(?<![a-z])claude/i],
    exclude: [
      /(?<![0-9])5\s*x(?![a-z0-9])/i,
      /(?:pro|max|普)\s*[,，、/]\s*ultra|ultra\s*[,，、/]\s*(?:pro|max)/i,
      /(?:gemini|google\s*ai|grok|cursor)[\s\S]{0,8}ultra/i,
      /(?<![a-z])vps(?![a-z])|服务器/i,
    ],
  },
  {
    slug: "claude-pro",
    include: [/\bclaude\b.*\bpro\b/i],
    exclude: [/\bmax\b/i],
  },
  // Google AI Plus ($4.99) is the tier below Pro, sold here as 6- and 12-month activation
  // links for ¥6–100. Filed under Pro or as an unnamed Gemini account it undercut both.
  {
    slug: "google-ai-plus",
    include: [/(?:gemini|google\s*(?:ai|one))[\s\S]{0,12}?plus(?![a-z])/i],
    exclude: [/\bultra\b/i, /(?<![a-z])pro(?![a-z])/i],
  },
  // Ultra is sold in two tiers ("Google AI Ultra 5x【家庭组车位】" against the 20x plan);
  // one product would price the smaller under the larger's name.
  {
    slug: "google-ai-ultra-5x",
    // Shops also write the multiple first ("反重力5x Ultra") and leave the brand to the
    // shelf ("一年 ultra 5x" under "Gemini Ultra成品").
    include: [
      /\b(?:google\s*ai|gemini)\b.*\bultra\b[\s\S]{0,6}(?<![0-9])5\s*x/i,
      /^(?=[\s\S]*(?:\b(?:google\s*ai|gemini)\b|google\s*ultra))[\s\S]*(?:(?<![a-z])ultra[\s\S]{0,6}(?<![0-9])5\s*x(?![a-z0-9])|(?<![0-9])5\s*x[\s\S]{0,6}ultra(?![a-z]))/i,
    ],
  },
  {
    slug: "google-ai-ultra",
    // "Ultra 20X正规官方充值" leaves the brand to the shelf ("谷歌Gemini"); "Google Ultra 20x" drops "AI".
    // A loose match must not also name 5x: "Google Ultra 独享反重力100刀月会员 5X" is the smaller tier.
    include: [/\b(?:google\s*ai|gemini)\b.*\bultra\b/i, /^(?![\s\S]*(?<![0-9])5\s*x(?![a-z0-9]))(?=[\s\S]*(?:\b(?:google\s*ai|gemini)\b|google\s*ultra))[\s\S]*(?<![a-z])ultra(?![a-z])/i],
  },
  {
    slug: "gemini-pro",
    include: [
      /\bgemini\b.*pro(?![a-z])/i,
      /\bgemini\s*\d+(?:\.\d+)?\s*pro\b/i,
      /\bgoogle\s*ai\s*pro\b/i,
    ],
    exclude: [/\bultra\b/i],
  },
  {
    slug: "cursor-pro",
    include: [/\bcursor\b.*\bpro\b/i],
  },
  {
    slug: "perplexity-pro",
    include: [/\bperplexity\b.*\bpro\b/i],
  },
  {
    slug: "x-premium",
    include: [/(?:x[-\s]*twitter|twitter|推特).*\bpremium\b/i],
  },
  // Video generation is sold by tier, and the tiers are three times apart: shops quote
  // "RunwayML Pro…对应30美元" against "Max…对应95美元". One "Runway" product would put
  // the cheaper tier's price under the dearer tier's name, so they stay separate.
  {
    slug: "video-runway-max",
    include: [/runway(?:\s*ml)?[\s\S]{0,14}\bmax\b|\bmax\b[\s\S]{0,14}runway/i],
  },
  {
    slug: "video-runway-pro",
    include: [/runway(?:\s*ml)?[\s\S]{0,14}\bpro\b|\bpro\b[\s\S]{0,14}runway/i],
    exclude: [/\bmax\b/i],
  },
  // Kling is Kuaishou's own model and its listings say so ("快手视频图像Ai"). NON_AI_BRANDS
  // carries 快手, so guarding this rule with it would erase the product entirely.
  {
    slug: "video-kling",
    include: [/\bkling\b|可灵/i],
  },
  // Firefly is Adobe's image and video generator, and its own listings advertise
  // 视频生成/图片生成, so it belongs on the video shelf rather than with design tools.
  {
    slug: "video-firefly",
    include: [/\bfirefly\b/i],
  },
  // Design and office tools the shops resell. Canva is written 可画 as often as Canva,
  // Figma reaches this market as an education verification, and Notion is sold as
  // Notion AI 商业版 rather than as plain Notion.
  {
    slug: "design-canva",
    include: [/\bcanva\b|可画/i],
  },
  {
    slug: "design-figma",
    include: [/\bfigma\b/i],
  },
  {
    // No trailing \b: the commonest listing is "NotionAI商业版", where the next character
    // is a word character and \bnotion\b therefore never matches.
    slug: "design-notion",
    include: [/notion/i],
  },
  // Domestic models. Sold as 无限用 day/week/month cards rather than as seats.
  {
    slug: "domestic-deepseek",
    include: [/deepseek/i],
    // 破甲版 and 教程 are a cracked tool and a guide; NOT_A_SUBSCRIPTION keeps both out of
    // plan pricing, and they have their own homes further down.
    exclude: [NOT_A_SUBSCRIPTION],
  },
  {
    slug: "domestic-doubao",
    include: [/豆包|doubao/i],
    // "国际豆包dola视频生成软件" borrows the name for a different product entirely.
    exclude: [/dola/i],
  },
  // Shops routinely drop the brand entirely ("PRO 20X 官方充值月卡", "5X TEAM 轮转号").
  // These sit last so any branded rule wins, and they only fire inside card-shop
  // purchase wording, never for another vendor or an unrelated membership.
  {
    slug: "chatgpt-team",
    // "【头车】10Xteam … 开踢" runs the multiple into the word and speaks of the car, not the seat.
    include: [/(?:^|[^a-z])team(?:[^a-z]|$)/i, /(?<![a-z0-9])\d+\s*x\s*team(?:[^a-z]|$)[\s\S]*(?:头车|发车|开踢|口水车|长效车)|(?:头车|发车|开踢|口水车|长效车)[\s\S]*(?<![a-z0-9])\d+\s*x\s*team(?:[^a-z]|$)/i],
    require: [/充值|代充|直充|成品|普号|空号|账号|月卡|年卡|季卡|周卡|质保|订阅|卡密|兑换|cdk|秒发|自动发货|车位|席位|拼车|轮转|开票|发票|反代|会员|限制|头车|发车|开踢|口水车|长效车/i],
    exclude: [VENDOR_OTHER, NON_AI_BRANDS, /microsoft|teams(?:[^a-z]|$)/i, NOT_CHATGPT_TIER],
  },
  // A bare multiple still names its tier ("20X 月卡"); a bare price needs the word Pro.
  // ChatGPT sells no Ultra: a brandless "Ultra 20X成品号" is Claude's or Gemini's, and the
  // shelf it sits on says which. Until 2026-12 about 40 Gemini Ultra listings sat here.
  {
    slug: "chatgpt-pro-500",
    include: [PRO_WORD, multiple("25|50", true)],
    require: [PURCHASE_CONTEXT],
    test: sellsProTier(500),
    exclude: [VENDOR_OTHER, NON_AI_BRANDS, /(?:^|[^a-z])team(?:[^a-z]|$)|教程|免费|free/i, NOT_CHATGPT_TIER],
  },
  {
    slug: "chatgpt-pro-20x",
    include: [PRO_WORD, multiple("20", true)],
    require: [PURCHASE_CONTEXT],
    test: sellsProTier(200),
    exclude: [VENDOR_OTHER, NON_AI_BRANDS, /(?:^|[^a-z])team(?:[^a-z]|$)|教程|免费|free/i, NOT_CHATGPT_TIER],
  },
  {
    slug: "chatgpt-pro-5x",
    include: [PRO_WORD, multiple("5", true)],
    require: [PURCHASE_CONTEXT],
    test: sellsProTier(100),
    exclude: [VENDOR_OTHER, NON_AI_BRANDS, /(?:^|[^a-z])team(?:[^a-z]|$)|教程|免费|free/i, NOT_CHATGPT_TIER],
  },
  // "G GO 官充 月卡", "埃及 Go 1个月｜自己号直充": the Go plan with the brand dropped.
  {
    slug: "chatgpt-go",
    include: [/(?:^|[^a-z])go(?:[^a-z]|$)/i],
    require: [PURCHASE_CONTEXT],
    exclude: [VENDOR_OTHER, NON_AI_BRANDS, /(?:^|[^a-z])(?:pro|plus|team|k12)(?:[^a-z]|$)|教程|免费|free/i, VERIFICATION_SERVICE, NOT_CHATGPT_TIER],
  },
  {
    slug: "chatgpt-plus",
    include: [/(?:^|[^a-z])plus(?:[^a-z]|$)/i],
    require: [PURCHASE_CONTEXT],
    // 接码/接马 priced as a service must not set a ChatGPT Plus minimum price.
    exclude: [VENDOR_OTHER, NON_AI_BRANDS, /(?:^|[^a-z])(?:pro|go|team|k12)(?:[^a-z]|$)|额度/i, VERIFICATION_SERVICE, PLUS_NOT_SOLD, NOT_CHATGPT_TIER],
  },
];


// Broad account/service categories never impersonate an exact paid plan.
const additionalRules: ProductRule[] = [
  // Guides and helper tools are sold in their own right; NOT_A_SUBSCRIPTION keeps them
  // out of the plan rules, and these two give them a home instead of dropping them.
  { slug: 'resource-tutorial', include: [/教程|橙皮书|攻略/i], exclude: [NON_AI_BRANDS] },
  { slug: 'resource-tool', include: [/提链|破甲|破限|注册机|邀请(?:奖励|码|链接|好友|额度|服务)|自助邀请/i], exclude: [NON_AI_BRANDS] },
  // "Meta/Muse 接马" sells a verification code for ¥1, not the account.
  { slug: 'muse-ai', include: [/\bmuse\b/i], exclude: [VERIFICATION_SERVICE, VIRTUAL_CARD] },
  { slug: 'chatgpt-account', include: [/(?:chat\s*gpt|gpt).*(?:普号|普通号|普通账号|成品老号|空号)/i, /(?:chat\s*gpt|gpt|openai)\s*free[\s\S]{0,6}(?:成品)?号/i, /openai\s*(?:普通账号|普号|白号)/i, /openai[^|｜]{0,40}free\s*成品号/i, /openai\s*free[\s\S]{0,30}(?:账户|账号)/i, /g[-\s]*free.*(?:普号|codex)/i, /codex.*(?:成品|普号|空号)/i, /(?:chat\s*gpt|gpt)\s*free[\s\S]{0,4}账号/i] },
  { slug: 'claude-account', include: [/claude.*(?:普号|普通账号|兑换号|空号)/i, /claude\s*free[\s\S]{0,4}(?:账号|成品号)|claude[\s\S]{0,4}成品账号[\s\S]{0,4}free/i] },
  { slug: 'gemini-account', include: [/gemini.*(?:账号|成品|账户)/i] },
  { slug: 'grok-account', include: [/grok.*(?:普号|体验号|普通账号)/i, /grok[\s\S]{0,6}\bfree\b/i, /grok[\s\S]{0,8}build/i] },
  { slug: 'cursor-account', include: [/cursor.*(?:账号|成品|账户|白号)/i] },
  { slug: 'kiro-pro', include: [/kiro.*(?:pro|额度)/i] },
  { slug: 'kiro-account', include: [/kiro.*(?:普号|free|账号)/i] },
  { slug: 'suno-account', include: [/suno.*(?:账号|会员|pro|成品)/i] },
  { slug: 'windsurf-account', include: [/windsurf/i] },
  { slug: 'duolingo-super', include: [/多邻国|duolingo/i] },
  { slug: 'dreamina-account', include: [/(?:即梦|dreamina).*(?:账号|会员|成品|积分)/i] },
  // Accounts for other platforms, sold by age and country. A code service for the same
  // platform is a verification, unless the listing is plainly an account.
  { slug: 'resource-telegram-account', include: [/telegram|电报|飞机号|纸飞机|(?<![a-z])tg(?![a-z])/i],
    exclude: [/premium|会员|stars?(?![a-z])|星星|星币|拉人|拉群|群发|频道|粉丝|机器人|\bbot\b/i], test: accountNotCodeService },
  { slug: 'resource-x-account', include: [/twitter|推特|(?<![a-z])x\s*(?:账号|老号|号(?!码))/i],
    exclude: [/premium|蓝标|会员|粉丝|点赞|转发/i], test: accountNotCodeService },
  { slug: 'resource-social-account',
    include: [/instagram|(?<![a-z])ins(?![a-z])|threads|facebook|(?<![a-z])fb(?![a-z])|脸书|tik\s*tok|(?<![a-z])tk(?![a-z])|discord|reddit|linkedin|领英|whatsapp|snapchat|pinterest/i],
    exclude: [/涨粉|刷粉|刷量|点赞|播放量|浏览量|评论/i], test: accountNotCodeService },
  { slug: 'resource-virtual-card', include: [VIRTUAL_CARD], exclude: [NON_AI_BRANDS] },
  // Merchants write "Google个人邮箱"/"谷歌 邮箱"; allow a short filler before 邮箱.
  { slug: 'resource-gmail', include: [/(?:gmail|(?:谷歌|google)[^a-z]{0,4}邮箱)/i], exclude: [VERIFICATION_SERVICE] },
  { slug: 'resource-outlook', include: [/(?:outlook|hotmail|微软[^a-z]{0,4}邮箱)/i] },
  { slug: 'resource-icloud', include: [/icloud.*(?:邮箱|邮件)/i] },
  { slug: 'resource-education-email', include: [/(?:教育邮箱|edu\s*邮箱)/i, /(?:大学|学院)[\s\S]{0,8}(?:学生|校友|冷门)?邮箱|(?:学生|校友)邮箱/i] },
  { slug: 'resource-apple-account', include: [/apple\s*id|苹果账号/i] },
  { slug: 'resource-openai-verification', include: [/(?:openai|chat\s*gpt|codex|gpt)/i], require: [VERIFICATION_SERVICE] },
  { slug: 'resource-google-verification', include: [/(?:google|gmail|gemini|谷歌|youtube|油管)/i], require: [VERIFICATION_SERVICE] },
  { slug: 'resource-claude-verification', include: [/claude|anthropic/i], require: [VERIFICATION_SERVICE] },
  { slug: 'resource-cursor-verification', include: [/cursor/i], require: [VERIFICATION_SERVICE] },
  { slug: 'resource-meta-verification', include: [/(?<![a-z])meta(?![a-z])|\bmuse\b/i], require: [VERIFICATION_SERVICE] },
  { slug: 'resource-instagram-verification', include: [/instagram|(?<![a-z])ins(?![a-z])|threads/i], require: [VERIFICATION_SERVICE], exclude: [ACCOUNT_WORD] },
  { slug: 'resource-paypal-verification', include: [/paypal|贝宝/i], require: [VERIFICATION_SERVICE] },
  { slug: 'resource-telegram-premium', include: [/(?:telegram|电报|tg).*(?:premium|会员)/i] },
  { slug: 'resource-gift-card', include: [/礼品卡|gift\s*card|itunes/i], exclude: [NON_AI_BRANDS] },
  { slug: 'resource-identity-verification', include: [KYC_SERVICE], exclude: [KYC_NOT_SOLD, /教程|提链|代提|代触发/] },
];

// Shelves for what no rule above names. They apply only when nothing else matched, so a
// broad word such as 邮箱 or 接码 can never outvote or contradict a specific product.
const OTHER_AI_GOODS = /midjourney|(?<![a-z])mj(?![a-z])|lovable|manus|github|copilot|capcut|jetbrains|google\s*voice|(?<![a-z])gv(?![a-z])|antigravity|反重力|augment|(?<![a-z])trae(?![a-z])|qoder|codebuddy|(?<![a-z])warp(?![a-z])|replit|genspark|flowith|elevenlabs|heygen|(?<![a-z])pika(?![a-z])|seedance|海螺|hailuo|(?<![a-z])vidu(?![a-z])|pixverse|devin|vercel|(?:静态|住宅|代理|动态|原生)\s*ip|socks5?|(?<![a-z])vps(?![a-z])|服务器/i;
const fallbackRules: ProductRule[] = [
  // "【需要自己接马】Plus稳定成品号" is an account that still needs a number, not the number.
  { slug: 'resource-phone-verification', include: [VERIFICATION_SERVICE],
    exclude: [NON_AI_BRANDS, /(?:需要?自己|自行|未|免|已|不用|无需)\s*接\s*(?:马|码|ma)|成品|(?<![a-z])(?:plus|free|pro)(?![a-z])|账号|\.zip|对比|神器|教程/i] },
  { slug: 'resource-other', include: [OTHER_AI_GOODS], exclude: [NON_AI_BRANDS, /(?<![a-z])free(?![a-z])|普号|未接/i] },
  // A mailbox, not an account that happens to say which mailbox it was registered on.
  { slug: 'resource-email', include: [/邮箱|(?<![a-z])e?-?mail(?![a-z])/i], exclude: [NON_AI_BRANDS],
    test: (text) => /邮箱\s*可注册/.test(text) || !/gpt|gqt|openai|codex|claude|gemini|grok|cursor|kiro|team|free|plus|(?<![a-z])pro(?![a-z])|k12|普号|普通账号|成品|白号|已注册|额度|卡密|账号池|注册[机鸡]|接马|接码|人机|(?:谷歌|google)\s*账[户号]|(?<![a-z])车/i.test(text) },
];

const MAIL_SHELVES = ['resource-gmail', 'resource-outlook', 'resource-icloud', 'resource-education-email'];

// A specific product that a broader rule also describes is not in conflict with it:
// every Ultra 5x listing says "Ultra", and every half-price eligibility account says
// "Plus 账号". Counting those as conflicts hid all 162 fresh Ultra 5x offers.
const REFINES: Readonly<Record<string, readonly string[]>> = {
  "google-ai-ultra-5x": ["google-ai-ultra"],
  "chatgpt-plus-eligibility": ["chatgpt-plus"],
  "resource-claude-kyc": ["resource-identity-verification"],
  "claude-team-premium": ["claude-team"],
  "windsurf-account": MAIL_SHELVES,
  // "OpenAI Free白号｜Gmail邮箱注册" is the account; the mailbox is what it was registered with.
  "chatgpt-account": MAIL_SHELVES, "claude-account": MAIL_SHELVES, "grok-account": MAIL_SHELVES,
  "gemini-account": MAIL_SHELVES, "cursor-account": MAIL_SHELVES,
  "resource-telegram-account": MAIL_SHELVES, "resource-x-account": MAIL_SHELVES, "resource-social-account": MAIL_SHELVES,
};

// Shelves that count only when they are what the listing sells. Beside another product
// they are a mention ("礼品卡渠道", "Facebook 运营教程", "支持 Muse 的 0 刀卡"), and reporting
// a conflict would hide offers that were comparable before these shelves existed.
const MENTION_ONLY = new Set([
  'resource-telegram-account', 'resource-x-account', 'resource-social-account', 'resource-virtual-card',
  'resource-gift-card', 'resource-identity-verification', 'resource-claude-verification',
  'resource-cursor-verification', 'resource-meta-verification', 'resource-instagram-verification',
  'resource-paypal-verification', 'windsurf-account', 'duolingo-super',
]);

const VERIFICATION_TARGETS = new Set([
  'resource-openai-verification', 'resource-google-verification', 'resource-claude-verification',
  'resource-cursor-verification', 'resource-meta-verification', 'resource-instagram-verification',
  'resource-paypal-verification',
]);

/** Peripheral goods are products in their own right; plan-only guards do not apply to them. */
const isPeripheral = (slug: string) => slug.startsWith("resource-");

// Shelves this catalogue carries because shops sell them beside AI plans, not because
// they are AI goods. A shop selling nothing else is not an AI shop.
const NOT_AI_GOODS = new Set([
  'resource-telegram-account', 'resource-x-account', 'resource-social-account',
  'resource-virtual-card', 'resource-gift-card', 'resource-email', 'resource-phone-verification',
  'resource-instagram-verification', 'resource-paypal-verification', 'resource-identity-verification',
  'resource-other', 'duolingo-super',
]);
export function isAiRelevantProduct(slug: string | null): boolean {
  return slug !== null && !NOT_AI_GOODS.has(slug);
}

const modeRules: Array<{ mode: OfferMode; patterns: RegExp[] }> = [
  // This market writes 充 as 冲 about as often, and "官方充值" is its commonest
  // wording for recharging the buyer's own account.
  { mode: "recharge", patterns: [/代[充冲]|直[充冲]|官[充冲]|秒[充冲]|官方[充冲]值|充值到.*账号|自己账号|原号/i] },
  // Credentials are written with whatever separator the shop happens to use. "成品"
  // on its own is not added: it appears in descriptions often enough to outrank the
  // delivery the title itself states, turning 日抛 and 直充 offers into stock accounts.
  { mode: "finished_account", patterns: [/成品号|成号|账号\s*[-—|、\/]*\s*密码|账密|独享账号|普号|普通号|空号/i] },
  { mode: "redeem_code", patterns: [/卡密|兑换码|兑换链接|激活码|礼品卡|\bcdk\b/i] },
  { mode: "team_seat", patterns: [/team\s*席位|团队席位|business\s*席位/i] },
  { mode: "shared_account", patterns: [/拼车|合租|共享账号|共享会员|家庭组|家庭版|家庭车位/i] },
  { mode: "web_mirror", patterns: [/镜像|网页共享|仅网页|共享站/i] },
  { mode: "reverse_proxy", patterns: [/反代|号池|逆向/i] },
  { mode: "api_credit", patterns: [/\bapi\b|额度包|token/i] },
  // "速刷" is an account rented for an hour or two of heavy use.
  { mode: "short_term", patterns: [/日抛|(?<![非不无])(?<!不是)速刷|小时号|[1-9]\s*天号/i] },
];

/**
 * Merchants disguise brand names to dodge platform filters ("GP.T", "Gtp", "Gρt",
 * "Co dex", "Super gr0k"). Normalising once here lets every rule benefit instead
 * of each one growing its own alias list.
 */
function normalizeBrandAliases(text: string): string {
  return text
    // Zero-width characters split a brand without showing ("SuperGro\u200bk").
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .replace(/[\u03c1\u0440]/g, "p")
    // Grok is spelt every way the platform filter misses: "gro-k", "Gro——k", "Gro_K",
    // "Gr00k", "G2ok", "Gork", and most often a bare "gro" ("gro普号", "super gro").
    .replace(/\bg\s*r\s*o\s*[-—_.·/\s]+\s*k\b/gi, "grok")
    // "G rok" and "G.r.o.k" also name Cursor or X as included, and were read as Cursor listings.
    .replace(/\bg(?:[-—_.·/\s]*r[-—_.·/\s]*o[-—_.·/\s]*k)(?![a-z])/gi, "grok")
    .replace(/\bgr[o0]{1,2}k\b|\bg2ok\b|\bgork\b|\bgok\b/gi, "grok")
    .replace(/\bgro(?![a-z])/gi, "grok")
    // "Xai Super CDK 100$" and "xAi grk Premium" name the vendor instead of the model.
    .replace(/\bgrk\b|\bx\s*ai\b/gi, "grok")
    // "G🕊rok" hides the name behind one symbol.
    .replace(/\bg[^\sa-z0-9\u4e00-\u9fff]{1,2}rok\b/giu, "grok")
    .replace(/\bgp\s*[-—–]{1,3}\s*t\b/gi, "gpt")
    // "Gp25x", "GP 25x Pro": the bare initials before a Pro multiple.
    .replace(/\bgp(?=\s*\d+\s*x)/gi, "gpt ")
    .replace(/[×✖╳]/g, "x")
    .replace(/\bg\s*[-.+*\u00b7\u30fb]\s*p\s*[-.+*\u00b7\u30fb]?\s*t\b/gi, "gpt")
    .replace(/\bgp\s*\*/gi, "gpt ")
    .replace(/\bg\s*[皮屁]\s*t\b/gi, "gpt")
    // 鸡/🐔 stand in for G: "鸡pt plus", "🐔皮成品", "🐓PT-日抛".
    .replace(/(?:鸡|🐔|🐓|🐥)\s*(?:p\s*t|皮)/giu, "gpt")
    .replace(/\b(?:gtp|gpp|ggt|jpt)\b/gi, "gpt")
    .replace(/\bco\s+dex\b/gi, "codex")
    .replace(/\bcla\s+ude\b/gi, "claude")
    .replace(/\bsuper\s*gr[o0]{1,2}k?(?![a-z])/gi, "supergrok")
    .replace(/\boai\b/gi, "openai")
    // Merchants write 帐密/帐号 as often as 账密/账号; one normalisation serves every rule.
    .replace(/帐/g, "账");
}

function normalizedText(offer: RawOfferInput): string {
  return normalizeBrandAliases([offer.rawTitle, offer.rawDescription, offer.rawCategory]
    .filter((value): value is string => Boolean(value))
    .join(" ")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim());
}

function normalizedProductText(offer: RawOfferInput): string {
  return stripNonSaleMentions(normalizeBrandAliases([offer.rawTitle, offer.rawCategory]
    .filter((value): value is string => Boolean(value))
    .join(" ")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()));
}

// The title alone, for deciding whether the listing names its own plan.
function normalizedTitleText(offer: RawOfferInput): string {
  return stripNonSaleMentions(normalizeBrandAliases(offer.rawTitle
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()));
}

const MAILBOX_SLUGS = new Set(['resource-gmail','resource-outlook','resource-icloud','resource-education-email','resource-email']);
// Mail bundled with an AI account is not a separate mailbox offer.
function mailboxIsAccessory(text: string): boolean {
  return /chat\s*gpt|openai|codex|claude|gemini|grok/i.test(text) && !MAILBOX_AS_ITEM.test(text);
}

function matchProduct(text: string, fallbackOnly = false): {
  slug: string | null;
  matchedRules: string[];
  conflicts: string[];
} {
  const brands = namedBrands(text);
  const eligible = (rule: ProductRule) =>
    brandPermits(rule.slug, brands) &&
    rule.include.some((pattern) => pattern.test(text)) &&
    (rule.require?.every((pattern) => pattern.test(text)) ?? true) &&
    !rule.exclude?.some((pattern) => pattern.test(text)) &&
    (rule.test?.(text) ?? true) &&
    (isPeripheral(rule.slug) || !(rule.slug.endsWith("-account") ? NOT_A_PRODUCT : NOT_A_SUBSCRIPTION).test(text)) &&
    (isPeripheral(rule.slug) || !OTHER_ASSISTANTS.test(text));
  let matches = fallbackOnly ? [] : productRules.filter(eligible);

  if (!matches.length && !fallbackOnly) matches = additionalRules.filter(rule => {
    if (MAILBOX_SLUGS.has(rule.slug) && mailboxIsAccessory(text)) return false;
    return eligible(rule);
  });
  if (fallbackOnly) {
    const fallback = fallbackRules.find(rule => !(MAILBOX_SLUGS.has(rule.slug) && mailboxIsAccessory(text)) && eligible(rule));
    matches = fallback ? [fallback] : [];
  }
  if (matches.length === 0) {
    return { slug: null, matchedRules: [], conflicts: [] };
  }

  const [first] = matches;
  if (!first) {
    return { slug: null, matchedRules: [], conflicts: [] };
  }

  // Two rules naming the same plan agree; only a different plan is a conflict, and a
  // broader rule the first one refines is not a different plan.
  const refined = REFINES[first.slug] ?? [];
  const otherSlugs = [...new Set(matches.map((match) => match.slug))].filter(
    (slug) => slug !== first.slug && !refined.includes(slug)
      && (VERIFICATION_TARGETS.has(first.slug) || !MENTION_ONLY.has(slug)),
  );
  // "OpenAI / Claude 通用接码" serves several platforms: that is the general shelf, not a
  // contradiction between two specific ones.
  if (VERIFICATION_TARGETS.has(first.slug) && otherSlugs.some((slug) => VERIFICATION_TARGETS.has(slug))) {
    const rest = otherSlugs.filter((slug) => !VERIFICATION_TARGETS.has(slug));
    return {
      slug: 'resource-phone-verification',
      matchedRules: ['product:resource-phone-verification'],
      conflicts: rest.map((slug) => `also_matches:${slug}`),
    };
  }
  return {
    slug: first.slug,
    matchedRules: [`product:${first.slug}`],
    conflicts: otherSlugs.map((slug) => `also_matches:${slug}`),
  };
}

// Shops describe one sale twice: "官方直充" beside "自助卡密续费", or "成品号" beside
// "日抛". Treating that as a conflict and voiding the delivery left 82% of subscription
// offers with no delivery, and therefore no comparable price at all. Rank them instead:
// what the buyer receives outranks how it ships, which outranks how long it lasts.
const MODE_PRIORITY: OfferMode[] = [
  "team_seat", "shared_account", "web_mirror",
  "finished_account", "recharge", "redeem_code",
  "api_credit", "reverse_proxy", "short_term",
];

// A listing that states it cannot be logged into is a proxy, whatever else it mentions.
const PROXY_ONLY = /仅反代|无账密|只能反代|不支持登录/i;

// A shelf name listing several categories ("其他（Team，K12，镜像，拼车等）") says nothing
// about this item's delivery, yet its stray words win the match: it turned 额度充值 into
// 拼车 and a 镜像站 into a shared account. A category naming one form still counts.
const SHELF_CATEGORY = /其他|等[）)]/;

function deliveryText(offer: RawOfferInput, fullText: string): string {
  if (!offer.rawCategory || !SHELF_CATEGORY.test(offer.rawCategory)) return fullText;
  return normalizeBrandAliases([offer.rawTitle, offer.rawDescription]
    .filter((value): value is string => Boolean(value))
    .join(" ")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim());
}

function matchOfferMode(text: string): {
  mode: OfferMode;
  matchedRules: string[];
  conflicts: string[];
} {
  const matches = modeRules.filter((rule) =>
    rule.patterns.some((pattern) => pattern.test(text)),
  );

  const [first] = matches;
  if (!first) {
    return { mode: "unknown", matchedRules: [], conflicts: [] };
  }

  const proxyOnly = PROXY_ONLY.test(text)
    ? matches.find((match) => match.mode === "reverse_proxy")
    : undefined;
  const chosen = proxyOnly ?? [...matches].sort(
    (left, right) => MODE_PRIORITY.indexOf(left.mode) - MODE_PRIORITY.indexOf(right.mode),
  )[0] ?? first;

  return {
    mode: chosen.mode,
    matchedRules: [`mode:${chosen.mode}`],
    conflicts: matches.filter((match) => match.mode !== chosen.mode).map((match) => `also_mode:${match.mode}`),
  };
}

function extractDurationDays(text: string): number | undefined {
  // A warranty is a promise about the goods, never their term, so it is dropped first.
  // Shops write it with digits and with characters alike ("质保30天", "质保半年").
  text = text.replace(/质保\s*(?:\d+|半|一|二|两|三|六)\s*(?:小时|天|个月|月|年)/g, " ");
  if (/半年/.test(text)) return 180;
  if (/年卡|年订阅|年付|年费|包年|一年|一整年/.test(text)) return 365;
  if (/季卡|季付|包季|季度|三个月/.test(text)) return 90;
  if (/月卡|月订阅|月付|月费|月权益|月度|包月|一个月|一月/.test(text)) return 30;
  const monthMatch = text.match(/(\d{1,2})\s*(?:个)?月/);
  if (monthMatch?.[1]) {
    return Number(monthMatch[1]) * 30;
  }

  const dayMatch = text.match(/(\d{1,3})\s*天/);
  if (dayMatch?.[1]) {
    return Number(dayMatch[1]);
  }

  const yearMatch = text.match(/(\d{1,2})\s*年/);
  if (yearMatch?.[1]) {
    return Number(yearMatch[1]) * 365;
  }

  return undefined;
}

// Shops almost never write 已接码: on 2026-12-15 six in-stock ChatGPT titles did, against
// 1,266 "已接马", 104 "已接🐎" and 20 "已接馬". 未接 takes 马, 🐎, 玛, 吗 and 麻 as well.
const CODE = "(?:码|碼|马|馬|玛|吗|麻|🐎)";
const PHONE_UNVERIFIED = new RegExp(`(?:未|没)\\s*(?:接|绑)\\s*${CODE}|(?:未|没)\\s*(?:接|绑)[^,，。、|｜]{0,4}手机`, "i");
const PHONE_VERIFIED = new RegExp(`已经?\\s*(?:接|绑)\\s*${CODE}|已经?\\s*(?:接|绑)[^,，。、|｜]{0,4}手机`, "i");

// The title speaks for the listing. A description also carries shop-wide notices and refund
// terms ("KYC 未通过、未绑定手机号、自行取消订阅…不予退款"), so it counts only when the title is
// silent and the description says one thing. A recharge goes onto the buyer's own account, and
// a redeem code's description is mostly those terms, so neither reads its description.
function phoneVerification(title: string, text: string, mode: OfferMode): boolean | undefined {
  if (mode === "recharge") return undefined;
  const scopes = mode === "redeem_code" ? [title] : [title, text];
  for (const scope of scopes) {
    const unverified = PHONE_UNVERIFIED.test(scope);
    const verified = PHONE_VERIFIED.test(scope);
    if (unverified !== verified) return verified;
    if (unverified) return undefined;
  }
  return undefined;
}

function extractRiskFacts(text: string, phoneBound: boolean | undefined): string[] {
  const facts = new Set<string>();

  if (/无质保|不质保/i.test(text)) facts.add("无质保");
  if (/质保首登|只保首登|保首次登录/i.test(text)) facts.add("仅质保首登");
  if (/仅反代|只能反代|不可网页/i.test(text)) facts.add("使用范围受限");
  if (/共享|拼车|合租/i.test(text)) facts.add("共享使用");
  if (/需要.*密码|提供.*账密|账号密码/i.test(text)) facts.add("涉及账号凭据");
  if (/不可囤|不能囤/i.test(text)) facts.add("不可囤积");
  if (/不退不换|不可退款|拒绝退款/i.test(text)) facts.add("不支持退款");
  if (/封号.*不售后|封禁.*不质保/i.test(text)) facts.add("封禁不质保");
  if (/自动重置|定期重置/i.test(text)) facts.add("权益可能重置");
  if (/日抛|小时号/i.test(text)) facts.add("短期商品");
  if (phoneBound === false) facts.add("未完成手机号验证");

  return [...facts];
}

function extractAttributes(text: string, mode: OfferMode, title: string): OfferAttributes {
  const durationDays = extractDurationDays(text);
  const phoneBound = phoneVerification(title, text, mode);
  const riskFacts = extractRiskFacts(text, phoneBound);
  const noWarranty = /无质保|不质保/i.test(text);
  const firstLoginWarranty = /质保首登|只保首登|保首次登录/i.test(text);
  const fixedWarranty = text.match(/质保\s*(\d{1,3})\s*(小时|天)/i);

  let warrantyType: OfferAttributes["warrantyType"] = "unknown";
  let warrantyHours: number | undefined;

  if (noWarranty) {
    warrantyType = "none";
  } else if (firstLoginWarranty) {
    warrantyType = "first_login";
  } else if (fixedWarranty?.[1] && fixedWarranty[2]) {
    warrantyType = "fixed_hours";
    warrantyHours =
      Number(fixedWarranty[1]) * (fixedWarranty[2] === "天" ? 24 : 1);
  } else if (/质保.*订阅|全程质保|订阅期质保/i.test(text)) {
    warrantyType = "subscription_period";
  }

  const attributes: OfferAttributes = {
    offerMode: mode,
    accountOwnership: /自己账号|原号|你的账号|您账号/i.test(text)
      ? "buyer"
      : mode === "shared_account"
        ? "shared"
        : mode === "finished_account"
          ? "merchant"
          : "unknown",
    warrantyType,
    riskFacts,
  };

  const regions = [...new Set([...text.matchAll(/(美|美国|菲|菲律宾|印|印度|日|日本|港|香港|土|土耳其|台|台湾)区/g)].map(m => ({美:"US",美国:"US",菲:"PH",菲律宾:"PH",印:"IN",印度:"IN",日:"JP",日本:"JP",港:"HK",香港:"HK",土:"TR",土耳其:"TR",台:"TW",台湾:"TW"}[m[1]!])) )];
  if (regions.length === 1 && regions[0]) attributes.region = regions[0];
  if (durationDays !== undefined) attributes.durationDays = durationDays;
  if (warrantyHours !== undefined) attributes.warrantyHours = warrantyHours;
  if (phoneBound !== undefined) attributes.phoneBound = phoneBound;
  if (/自动发货|秒发|秒冲/i.test(text)) attributes.autoDelivery = true;
  if (/不可网页|仅反代/i.test(text)) attributes.webAvailable = false;
  if (/网页可用|网页登录|网页直接登/i.test(text)) attributes.webAvailable = true;
  if (/\bapi\b|反代/i.test(text)) attributes.apiAvailable = true;
  if (/共享|拼车|合租/i.test(text)) attributes.shared = true;
  if (/开发票|可开票|发票/i.test(text)) attributes.invoiceAvailable = true;

  return attributes;
}

const TITLE_VENDORS: Record<string, RegExp> = {
  openai: /chat\s*gpt|\bgpt|codex|openai/i,
  anthropic: /claude/i,
  google: /gemini|google\s*(?:ai|one)/i,
  xai: /grok/i,
};

function productVendor(slug: string): string {
  if (/^(?:chatgpt|codex)|openai/.test(slug)) return "openai";
  if (/^claude/.test(slug)) return "anthropic";
  if (/^(?:gemini|google)/.test(slug)) return "google";
  if (/grok/.test(slug)) return "xai";
  return slug;
}

// Every vendor sells a "Plus", a "Pro" or a "Team", and the ChatGPT rules accept the
// bare plan word ("Plus 成品号"), so "Gemini plus 12个月激活链接（非成品号…）", "Microsoft
// Office 365 Plus" and "Grok 一年充值cdk / plus 一年会员" were all filed as ChatGPT Plus.
// The brand a listing names therefore decides whose plan it can be: a plan rule fires
// only when the text names that rule's vendor, or names no brand at all. A listing that
// names both still reaches both rules and is reported as a conflict.
function namedBrands(text: string): string[] {
  const brands = Object.entries(TITLE_VENDORS)
    .filter(([, pattern]) => pattern.test(text)).map(([vendor]) => vendor);
  // Any other AI vendor or consumer brand counts as "someone else's".
  if (VENDOR_OTHER.test(text) || NON_AI_BRANDS.test(text)) brands.push("other");
  return brands;
}

function brandPermits(slug: string, brands: string[]): boolean {
  const vendor = productVendor(slug);
  return !(vendor in TITLE_VENDORS) || brands.length === 0 || brands.includes(vendor);
}

// An account's age ("注册满6个月"), a card's validity and a download link's lifetime are
// not subscription periods.
const NO_TERM_SLUGS = new Set(['resource-gmail','resource-outlook','resource-icloud','resource-education-email','resource-apple-account','resource-tutorial','resource-tool',
  'resource-email','resource-telegram-account','resource-x-account','resource-social-account','resource-virtual-card','resource-gift-card','resource-other']);

export function classifyOffer(offer: RawOfferInput): ClassificationResult {
  const text = normalizedText(offer);
  // A title that names its own plan outranks the category: shops file a Plus listing
  // under a "Pro 20X" category. But a title that only says "account" is not more precise
  // than the category, so it defers unless it calls itself a free or basic account.
  const titleText = normalizedTitleText(offer);
  const titleMatch = matchProduct(titleText);
  const titleIsPrecise = titleMatch.slug !== null
    && (!/-account$/.test(titleMatch.slug) || /free|普号|空号|普通号|半成品/i.test(titleText));
  const fromCategory = titleIsPrecise ? null : matchProduct(normalizedProductText(offer));
  // A title that names its own vendor keeps it, even when it only says "account": a
  // Dreamina account on a Grok shelf is not a Grok plan.
  const namedVendors = namedBrands(titleText);
  const categoryVendor = fromCategory?.slug ? productVendor(fromCategory.slug) : null;
  let matched = !fromCategory ? titleMatch
    : titleMatch.slug && fromCategory.slug && productVendor(titleMatch.slug) !== categoryVendor
      ? titleMatch
      // A title naming only Grok (or Office) on a ChatGPT shelf is not ChatGPT, even
      // when no rule can say which product it is.
      : namedVendors.length > 0 && categoryVendor && categoryVendor in TITLE_VENDORS && !namedVendors.includes(categoryVendor)
        ? { slug: null, matchedRules: [], conflicts: [] }
        : fromCategory;
  // A shelf may list every tier ("G Pro5X 20X代充值") where the title names one ("菲区PRO20X").
  const titleTiers = proTiers(titleText);
  if (matched.slug && matched.slug in PRO_TIER_OF && titleTiers.size === 1
    && matched.conflicts.some((conflict) => conflict.slice("also_matches:".length) in PRO_TIER_OF)) {
    const slug = Object.keys(PRO_TIER_OF).find((key) => PRO_TIER_OF[key] === [...titleTiers][0])!;
    matched = { slug, matchedRules: [`product:${slug}`],
      conflicts: matched.conflicts.filter((conflict) => !(conflict.slice("also_matches:".length) in PRO_TIER_OF)) };
  }
  // The general shelves come last: only when neither the title nor the category names a
  // product, so they can never outrank what a category already says.
  const named = matched.slug ? matched : [titleText, normalizedProductText(offer)]
    .map((candidate) => matchProduct(candidate, true)).find((candidate) => candidate.slug) ?? matched;
  const accountSlug = named.slug ? PLAN_ACCOUNT[named.slug] : undefined;
  const product = accountSlug && ACCOUNT_SIGNAL.test(titleText) && !PLAN_PURCHASE.test(titleText)
    ? { ...named, slug: accountSlug, matchedRules: [`product:${accountSlug}`] }
    : named;
  const mode = matchOfferMode(deliveryText(offer, text));
  const conflictingSignals = [...product.conflicts, ...mode.conflicts];
  const matchedRules = [...product.matchedRules, ...mode.matchedRules];
  const attributes = extractAttributes(text, mode.mode, titleText);
  if (product.slug && NO_TERM_SLUGS.has(product.slug)) {
    // Mailbox registration age and download-link validity are not subscription periods.
    delete attributes.durationDays;
  }

  // Product confidence is independent of delivery metadata. Mixed product
  // identities remain quarantined; unknown/mixed modes cannot win default ranking.
  const confidence = !product.slug ? 0.2 : product.conflicts.length ? 0.6 : 0.9;
  // Neither an overlapping description nor an unconfirmed plan erases the delivery. A
  // "普通账号" product is a finished account by definition, so its delivery is the most
  // certain part of it; voiding it left all 450 account-class offers uncomparable.
  // requiresReview still carries any conflict forward.

  return {
    canonicalProductSlug: product.slug,
    attributes,
    confidence,
    matchedRules,
    conflictingSignals,
    classifierVersion: VERSION,
    requiresReview: !product.slug || confidence < 0.75 || mode.conflicts.length > 0,
  };
}
