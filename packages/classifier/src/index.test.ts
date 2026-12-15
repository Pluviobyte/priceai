import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyOffer, isAiRelevantProduct } from './index.js';
const base = {sourceItemId:'test',price:'99',rawPriceText:'99',currency:'CNY',stockState:'in_stock',productUrl:'https://example.com/item/1',capturedAt:new Date().toISOString(),rawPayloadHash:'1234567890abcdef'} as const;
const classify = (rawTitle: string) => classifyOffer({...base,rawTitle});
test('real merchant spelling variants retain explicit plan identity', () => {
  for (const [title,slug] of [['GPT-Plus 年订阅','chatgpt-plus'],['GPT 一个月 Plus代充（卡付）','chatgpt-plus'],['Claude 5x（正价卡付 质保）','claude-max-5x'],['Claude 20x（正价卡付 质保）','claude-max-20x'],['ChatGPT Pro20X成品','chatgpt-pro-20x']]) assert.equal(classify(title!).canonicalProductSlug,slug,title!);
});
test('unknown delivery does not lower product confidence, mixed delivery stays unknown',()=>{
  assert.equal(classify('Claude 5x').confidence,0.9);
  assert.equal(classify('Claude 5x').attributes.offerMode,'unknown');
  // Overlapping wording keeps the stronger delivery and still asks for review.
  const r=classify('ChatGPT Plus 代充 CDK'); assert.equal(r.confidence,0.9);assert.equal(r.attributes.offerMode,'recharge');assert.ok(r.requiresReview);
});
test('conflicting plans and unrelated goods are not made eligible',()=>{
  assert.ok(classify('ChatGPT Plus Claude Pro 成品号').confidence<0.75);
  assert.equal(classify('ChatGPT Plus 接码').canonicalProductSlug,'resource-openai-verification');
  assert.equal(classify('Claude普通账号').canonicalProductSlug,'claude-account');
  assert.equal(classify('Netflix 月卡').canonicalProductSlug,null);
});
test('explicit period and region, no inference from warranty or multiple regions',()=>{
  assert.equal(classify('GPT-Plus 年订阅 美区').attributes.durationDays,365);
  assert.equal(classify('GPT-Plus 年订阅 美区').attributes.region,'US');
  assert.equal(classify('Claude Pro 质保2天').attributes.durationDays,undefined);
  assert.equal(classify('Claude Pro 美区/日区').attributes.region,undefined);
});

test('shops write the term in words as often as in digits',()=>{
  // Production titles. A seat billed monthly, a monthly fee and a plan sold by the half year.
  assert.equal(classify('Codex Team 月权益【车位/成品号】（正规车位）——每月需续费').attributes.durationDays,30);
  assert.equal(classify('【质保30天】ChatGPT plus 菲区官充 自助卡密 月费 秒冲').attributes.durationDays,30);
  assert.equal(classify('Claude Pro 包年 独享').attributes.durationDays,365);
  assert.equal(classify('GPT Plus 半年 官方直充').attributes.durationDays,180);
  // A warranty spelled out is still a warranty, and an unstated term stays unstated.
  assert.equal(classify('Claude Pro 质保半年 成品号').attributes.durationDays,undefined);
  assert.equal(classify('【美区IOS】Pro 5X 官方充值 质保30天订阅直充').attributes.durationDays,undefined);
});

test('the delivery is recognised in the wording shops actually use',()=>{
  // Production titles. 充 is written 冲 about as often, and "官方充值" is the
  // commonest way to say the buyer's own account is topped up.
  assert.equal(classify('【美区IOS】CLAUDE Pro 官方充值（月卡）').attributes.offerMode,'recharge');
  assert.equal(classify('Claude PRO代冲 UID直冲，秒冲秒到账！官方订阅 勿囤卡').attributes.offerMode,'recharge');
  assert.equal(classify('【IOS美区】GTP Pro 5x 官充 月卡【质保订阅30天】').attributes.offerMode,'recharge');
  // A code is a code whether the shop calls it 兑换码, 兑换链接 or 激活码.
  assert.equal(classify('Gemini Pro 18个月 Google One 5TB（兑换链接）').attributes.offerMode,'redeem_code');
  assert.equal(classify('gemini pro 18个月会员激活码，不确定会不会掉介意勿拍（使用起来很方便，发货格式：链接）').attributes.offerMode,'redeem_code');
  // Credentials come with whatever separator was handy.
  assert.equal(classify('9-13已接🐎质保首登【手搓】-Plus-个人自用超级合适--发货格式账号---密码---2FA').attributes.offerMode,'finished_account');
  // "成品" on its own is deliberately not a rule. Measured over in-stock offers it
  // appears in descriptions often enough to outrank the delivery the title states,
  // which turned 日抛 and 直充 offers into stock accounts.
  const withDescription = (rawTitle: string, rawDescription: string) => classifyOffer({
    sourceItemId: 'test', rawTitle, rawDescription, price: '99', rawPriceText: '99', currency: 'CNY',
    stockState: 'in_stock', productUrl: 'https://example.com/item/1',
    capturedAt: new Date().toISOString(), rawPayloadHash: '1234567890abcdef',
  });
  assert.equal(withDescription('plus直充 官方 菲区 一卡一充 保订阅 30天','本店成品充足，长期稳定').attributes.offerMode,'recharge');
  // A title that names no delivery must still say so rather than guess.
  assert.equal(classify('plus 已接 可网页可codex【质保30分钟】').attributes.offerMode,'unknown');
});

test('video generation is priced by tier, and Kuaishou wording does not erase its own model',()=>{
  // Production titles. Shops quote the two Runway tiers three times apart, so they are
  // separate products: a single "Runway" would price Max at the Pro rate.
  assert.equal(classify('RunwayML Max充值码，视频AI，对应95美元一个月的Max订阅，可开发票').canonicalProductSlug,'video-runway-max');
  assert.equal(classify('Runway Max 稳定特殊渠道月卡独享成品号（9500积分，Seedance2.5等，质保24小时）').canonicalProductSlug,'video-runway-max');
  assert.equal(classify('【安卓IOS通用】RunwayML Pro 一个月充值').canonicalProductSlug,'video-runway-pro');
  assert.equal(classify('runway pro年卡').canonicalProductSlug,'video-runway-pro');
  assert.equal(classify('Kling 可灵 国际版26000积分黑金会员一个月（质保24h)').canonicalProductSlug,'video-kling');
  // NON_AI_BRANDS carries 快手, and Kling's own listings name it. Guarding the rule with
  // that list would erase the product, so this title must still resolve.
  assert.equal(classify('Kling Ai Standard 稳定特殊渠道月卡独享成品号（750积分，快手视频图像Ai，质保首登）').canonicalProductSlug,'video-kling');
  assert.equal(classify('即梦高级会员月卡').canonicalProductSlug,'dreamina-account');
  // Another vendor's product that merely lists 即梦 among what it can drive is not 即梦.
  assert.ok(!['dreamina-account','video-kling','video-runway-max','video-runway-pro']
    .includes(String(classify('Adobe Firefly 2W积分号-可用满血seedance2.0即梦/Image/视频生成/图片生成').canonicalProductSlug)));
});

test('domestic models get their own shelf, and a borrowed name does not',()=>{
  // Production titles. These are sold as unlimited-use cards, not as seats.
  assert.equal(classify('DeepSeek月卡无限用(推荐)').canonicalProductSlug,'domestic-deepseek');
  assert.equal(classify('DeepSeek 12小时畅用卡｜支持 API 接入｜DeepSeek V4 Flash / Pro').canonicalProductSlug,'domestic-deepseek');
  assert.equal(classify('Deepseek白号 成品号   通过微软邮箱注册 质保3天').canonicalProductSlug,'domestic-deepseek');
  assert.equal(classify('【限时秒杀】豆包专业版一个月VIP会员，30天月卡账号直充').canonicalProductSlug,'domestic-doubao');
  // "国际豆包dola视频生成软件" borrows the name for something else entirely.
  assert.notEqual(classify('国际豆包dola视频生成软件-周卡').canonicalProductSlug,'domestic-doubao');
  // A guide and a cracked build are not the subscription, and already have homes.
  assert.equal(classify('DeepSeek Harness 插件报错修复综合教程').canonicalProductSlug,'resource-tutorial');
  assert.equal(classify('破甲版deepseekv4（一折，官方十倍额度）周卡').canonicalProductSlug,'resource-tool');
});

test('design tools are recognised by the wording the shops use',()=>{
  // Production titles. Canva is written 可画 as often as Canva; Figma reaches this
  // market as an education verification; Notion is sold as Notion AI 商业版.
  assert.equal(classify('Canva可画国内高级版会员直充半年卡180天卡').canonicalProductSlug,'design-canva');
  assert.equal(classify('CANVA PRO SLOT年费会员代开通（质保1年）').canonicalProductSlug,'design-canva');
  assert.equal(classify('Figma教育版成品号 一年会员').canonicalProductSlug,'design-figma');
  assert.equal(classify('NotionAI商业版-年卡').canonicalProductSlug,'design-notion');
  assert.equal(classify('【Claude平替】Notion AI 商业版12个月（代充），质保订阅90天').canonicalProductSlug,'design-notion');
  // Firefly generates images and video and says so, so it sits with video, not design.
  assert.equal(classify('Adobe Firefly 2W积分号-可用满血seedance2.0即梦/Image/视频生成/图片生成').canonicalProductSlug,'video-firefly');
  assert.equal(classify('【Adobe】 Firefly 普号 固定10积分').canonicalProductSlug,'video-firefly');
});

test('resource categories do not replace a recognized subscription',()=>{
  assert.equal(classify('ChatGPT Plus 成品号 自带gmail邮箱').canonicalProductSlug,'chatgpt-plus');
  assert.equal(classify('谷歌邮箱 美区').canonicalProductSlug,'resource-gmail');
  assert.equal(classify('SuperGrok Heavy 成品').canonicalProductSlug,'supergrok-heavy');
});

test('bundled mail and registration age are not standalone mailbox specifications',()=>{
  assert.equal(classify('G-Free普号 codex未接phone 微软邮箱').canonicalProductSlug,'chatgpt-account');
  assert.equal(classify('Gmail邮箱 注册满3个月 链接可用7天').attributes.durationDays,undefined);
});

test('explicit Pro tiers stay separate and unspecified accounts cannot set a plan minimum',()=>{
 assert.equal(classify('GPT-PRO-5X CDK').canonicalProductSlug,'chatgpt-pro-5x');
 assert.equal(classify('GPT Pro20x 拼车').canonicalProductSlug,'chatgpt-pro-20x');
 assert.ok(classify('GPT Pro5x Pro20x 成品').confidence<0.75);
 // An unconfirmed plan no longer hides the delivery: 成品号 is what the buyer receives.
 const r=classify('Gemini三个月成品号');assert.equal(r.canonicalProductSlug,'gemini-account');assert.equal(r.attributes.offerMode,'finished_account');
});

test('brandless plan wording from real shop catalogs resolves to the right plan', () => {
  for (const [title, slug] of [
    ['plus官方充值月卡（质保一个月）自动发货', 'chatgpt-plus'],
    ['4个月plus 学生优惠正价开的成品号', 'chatgpt-plus'],
    ['1个月 PLUS会员 CDK充值 菲律宾卡冲充值（质保订阅）', 'chatgpt-plus'],
    ['PRO 20X官方充值月卡(质保一个月) 自动发货', 'chatgpt-pro-20x'],
    ['20x PRO月卡（官方直充）', 'chatgpt-pro-20x'],
    ['ios 20x自助充值卡密 质保订阅 不保封号', 'chatgpt-pro-20x'],
    ['【正规秒充】Pro 5x 官方充值', 'chatgpt-pro-5x'],
    ['1个月 PRO 5X 会员 ios订阅', 'chatgpt-pro-5x'],
    ['5x team 周限制 （质保1h）', 'chatgpt-team'],
    ['5X TEAM｜轮转号｜质保首登', 'chatgpt-team'],
  ] as const) assert.equal(classify(title).canonicalProductSlug, slug, title);
});

test('disguised brand spellings normalise before matching', () => {
  for (const [title, slug] of [
    ['【美区IOS】GTP Pro 20X 官方充值 质保30天', 'chatgpt-pro-20x'],
    ['【官方充值】菲区Gtp plus cdk24小时（质保30天）', 'chatgpt-plus'],
    ['越南货|Ggt plus| 硬货稳定| 质保首登', 'chatgpt-plus'],
    ['Gρt plus官方充值 (visa卡冲 质保订阅版)', 'chatgpt-plus'],
    ['PRO 20x GP.T 24小时可充 质保订阅30天', 'chatgpt-pro-20x'],
    ['Super gro lite 两个月（保15天）', 'grok-plus'],
    ['Super gr0k heavy月卡成品/直充', 'supergrok-heavy'],
  ] as const) assert.equal(classify(title).canonicalProductSlug, slug, title);
});

test('loosened wording never claims unrelated memberships or another vendor plan', () => {
  for (const title of [
    '京东plus会员 年卡',
    '百度网盘 超级会员 月卡',
    '腾讯视频 超级影视 周卡（QQ号充值）',
    '安卓MAX 永久5开卡',
    '华为视频 少儿会员 月卡',
    '喜马拉雅 VIP会员 季卡',
  ]) assert.equal(classify(title).canonicalProductSlug, null, title);
  // Branded plans keep their identity and full confidence.
  assert.equal(classify('Claude 5x').canonicalProductSlug, 'claude-max-5x');
  assert.equal(classify('Claude 5x').confidence, 0.9);
  assert.equal(classify('Claude Pro 月卡 直充').canonicalProductSlug, 'claude-pro');
  assert.equal(classify('Gemini 三个月 成品号').canonicalProductSlug, 'gemini-account');
  // A brandless word with no purchase wording stays unidentified.
  assert.equal(classify('Pro').canonicalProductSlug, null);
  assert.equal(classify('Go').canonicalProductSlug, null);
});

test('a plan matched by both a branded and a brandless rule is not a self-conflict', () => {
  const r = classify('GPT Pro20x 官方充值 质保30天');
  assert.equal(r.canonicalProductSlug, 'chatgpt-pro-20x');
  assert.equal(r.confidence, 0.9, 'same plan from two rules must not look like a conflict');
});

test('a verification service is never priced as the mailbox it verifies', () => {
  for (const title of [
    'Google/Gmail/YouTube 接马 美国实卡 有效期10-30天谷歌注册',
    '【全球自助接马系统】Google/Gmail/YouTube接马 高质量',
    '【无限换号】Google/Gmail/YouTube 单次接验证码',
  ]) assert.equal(classify(title).canonicalProductSlug, 'resource-google-verification', title);
  assert.equal(classify('codex-接马-美区 高质量 Codex 接马').canonicalProductSlug, 'resource-openai-verification');
  // A real mailbox listing still resolves to the mailbox product.
  assert.equal(classify('【Google个人邮箱】2020-2025老号｜2FA').canonicalProductSlug, 'resource-gmail');
  assert.equal(classify('ChatGPT Plus 接码').canonicalProductSlug, 'resource-openai-verification');
});

test('already-verified is an account attribute, a bare 接码 is the service itself', () => {
  // The service outranks the mailbox it verifies.
  assert.equal(classify('Google/Gmail/YouTube 接马 美国实卡').canonicalProductSlug, 'resource-google-verification');
  assert.equal(classify('【全球自助接马系统】Google/Gmail/YouTube接马').canonicalProductSlug, 'resource-google-verification');
  // A real mailbox that merely states its verification status stays a mailbox.
  assert.equal(classify('谷歌邮箱 老号 已接码 2FA').canonicalProductSlug, 'resource-gmail');
  assert.equal(classify('【Google个人邮箱】未接马 2020-2025老号').canonicalProductSlug, 'resource-gmail');
  assert.equal(classify('微软邮箱 outlook 已接马').canonicalProductSlug, 'resource-outlook');
  // "接码后可用" is a condition for using the account, not a 接码 service on sale.
  assert.equal(classify('GPT Plus 成品号 【质保5天】【接码后可用codex】【未接码】').canonicalProductSlug, 'chatgpt-plus');
});

test('the category column carries plan identity when the title omits it', () => {
  const withCategory = (rawTitle: string, rawCategory: string) => classifyOffer({
    sourceItemId: 'test', rawTitle, rawCategory, price: '99', rawPriceText: '99', currency: 'CNY',
    stockState: 'in_stock', productUrl: 'https://example.com/item/1',
    capturedAt: new Date().toISOString(), rawPayloadHash: '1234567890abcdef',
  });
  assert.equal(withCategory('Cursor月卡--质保', 'Cursor Pro').canonicalProductSlug, 'cursor-pro');
  assert.equal(withCategory('perplexity-年卡-独享', 'Perplexity Pro').canonicalProductSlug, 'perplexity-pro');
});

test('verification status, tier spacing and fullwidth glyphs do not erase plan identity', () => {
  const withCategory = (rawTitle: string, rawCategory: string) => classifyOffer({
    sourceItemId: 'test', rawTitle, rawCategory, price: '99', rawPriceText: '99', currency: 'CNY',
    stockState: 'in_stock', productUrl: 'https://example.com/item/1',
    capturedAt: new Date().toISOString(), rawPayloadHash: '1234567890abcdef',
  });
  // "已接马"/"未接码" describe the account on sale, so a Plus listing stays a Plus listing.
  assert.equal(withCategory('已接马-PLUS成品号-质保首登-带2FA认证', 'chat Plus 已接码').canonicalProductSlug, 'chatgpt-plus');
  assert.equal(withCategory('GPT Plus 菲律宾区官充月费 未接码 成品号 质保', 'ChatGpt 成品号').canonicalProductSlug, 'chatgpt-plus');
  // A fullwidth multiplication sign is how merchants write the 20x tier.
  assert.equal(classify('[正规秒冲]Pro 20× IOS官方订阅(质保订阅)').canonicalProductSlug, 'chatgpt-pro-20x');
  // The tier need not sit next to "Pro".
  assert.equal(withCategory('GPT Pro自助卡密一个月（质保订阅） 5x 100刀版本', 'Gemini').canonicalProductSlug, 'chatgpt-pro-5x');
  // A mailbox sold in order to register an AI account is still a mailbox offer.
  assert.equal(withCategory('gro 长效微软邮箱注册 无会员普通号 附赠微软邮箱', 'gr0k').canonicalProductSlug, 'resource-outlook');
  // Mail merely bundled with an AI account is not.
  assert.equal(classify('G-Free普号 codex未接phone 微软邮箱').canonicalProductSlug, 'chatgpt-account');
});

test('tutorials, tools and spare mailboxes never set a subscription price', () => {
  const withCategory = (rawTitle: string, rawCategory: string) => classifyOffer({
    sourceItemId: 'test', rawTitle, rawCategory, price: '99', rawPriceText: '99', currency: 'CNY',
    stockState: 'in_stock', productUrl: 'https://example.com/item/1',
    capturedAt: new Date().toISOString(), rawPayloadHash: '1234567890abcdef',
  });
  // A card shop files these under a plan's category, which would set that plan's minimum
  // price. They are catalogued as resources of their own, so they never reach a plan.
  for (const [title, category] of [
    ['使用教程', 'GTP Plus中转'],
    ['codex橙皮书', 'GTP Plus中转'],
    ['🚀防封必看！G Plus土区稳定订阅保姆级教程，同步更新', '教程'],
    ['G·P·T Plus会员提取支付链接--GCash提链助手--含10个CDK', 'OpenAI PLUS 提链'],
    ['codex 破甲 破限', 'G Plus'],
    ['Gemini登陆教程（仅文字教程，不含账号）', '教程'],
  ] as const) assert.match(String(withCategory(title, category).canonicalProductSlug), /^resource-/, title);
  // A mailbox filed under a plan category is still the mailbox, not the plan.
  assert.equal(withCategory('iCloud邮箱母号', 'iCloud邮箱Plus成品号').canonicalProductSlug, 'resource-icloud');
  // Real deliveries keep their plan: a mirror site and a virtual-card top-up both sell Plus.
  assert.equal(withCategory('G PLUS 镜像站(天卡)', 'G PlUS 镜像').canonicalProductSlug, 'chatgpt-plus');
  assert.equal(withCategory('虚拟卡代充 plus 官方直充月卡 质保', 'G Plus').canonicalProductSlug, 'chatgpt-plus');
});

test('mentioning Plus as a capability or a negation does not make it a Plus offer', () => {
  assert.equal(classify('【G Free 成品号】未接马 | 账密 AT | 长效outlook | 不支持codex | 非plus').canonicalProductSlug, 'chatgpt-account');
  assert.equal(classify('iCloud/gmail邮箱 已开通2fa | 已注册G free | 可升级plus | cpa反代需绑卡').canonicalProductSlug, 'resource-gmail');
  assert.equal(classify('CDK 专用【子邮箱】iCloud 隐私邮箱 （开plus 绑定专用） 不会用不要下').canonicalProductSlug, 'resource-icloud');
  // The real Plus listings these sit next to keep their identity.
  assert.equal(classify('【未接马】PLUS成品号（icloud/gmail邮箱-家宽注册-质保首登）').canonicalProductSlug, 'chatgpt-plus');
  // 验证码 is the product when it is what is sold, an attribute when the account merely lacks it.
  assert.equal(classify('美国短效codex验证和手机号注册codex Codex手机验证码').canonicalProductSlug, 'resource-openai-verification');
  assert.equal(classify('Gplus成品号，未绑定手机验证码，纯邮箱注册，质保首登').canonicalProductSlug, 'chatgpt-plus');
});

test('a title that names its own plan outranks a category naming another', () => {
  const withCategory = (rawTitle: string, rawCategory: string) => classifyOffer({
    sourceItemId: 'test', rawTitle, rawCategory, price: '99', rawPriceText: '99', currency: 'CNY',
    stockState: 'in_stock', productUrl: 'https://example.com/item/1',
    capturedAt: new Date().toISOString(), rawPayloadHash: '1234567890abcdef',
  });
  // Shops file a Plus listing under a "Pro 20X" category; the category must not rename it.
  assert.equal(withCategory('【官方正规】G Plus 官方充值 【品质有保障】', 'OpenAI Pro 20X 充值').canonicalProductSlug, 'chatgpt-plus');
  assert.equal(withCategory('【官方代充】Codex Plus 月卡（源头代充）', 'G代充/20X Pro').canonicalProductSlug, 'chatgpt-plus');
  // A Free account filed under Plus/team is still a free account.
  assert.equal(withCategory('G Free-账密 RT-长效outlook-适合各类业务(可网页反代，除Codex)', '❤️Plus/team/K12').canonicalProductSlug, 'chatgpt-account');
  // Titles that do name the tier keep it.
  assert.equal(withCategory('G PRO 20x 1个月充值【官方卡充｜菲区｜质保掉订阅】', 'Codex 充值').canonicalProductSlug, 'chatgpt-pro-20x');
  assert.equal(withCategory('5x team 非轮转', 'Codex 成品').canonicalProductSlug, 'chatgpt-team');
  // A title with no plan of its own still defers to the category.
  assert.equal(withCategory('Cursor月卡--质保', 'Cursor Pro').canonicalProductSlug, 'cursor-pro');
  assert.equal(withCategory('perplexity-年卡-独享', 'Perplexity Pro').canonicalProductSlug, 'perplexity-pro');
});

test('a title saying only "account" is not more precise than a category naming the tier', () => {
  const withCategory = (rawTitle: string, rawCategory: string) => classifyOffer({
    sourceItemId: 'test', rawTitle, rawCategory, price: '99', rawPriceText: '99', currency: 'CNY',
    stockState: 'in_stock', productUrl: 'https://example.com/item/1',
    capturedAt: new Date().toISOString(), rawPayloadHash: '1234567890abcdef',
  });
  // "成品号" names no tier, so the category still decides which plan it is.
  assert.equal(withCategory('Gemini成品号12个月，6-8月份订阅的号。质保6小时首登', 'Gemini Pro会员').canonicalProductSlug, 'gemini-pro');
  assert.equal(withCategory('库存老号，只能登录网页，需要codex接🐴，成品号', 'G PLUS').canonicalProductSlug, 'chatgpt-plus');
  // A title calling itself free or 普号 does contradict the category, and wins.
  assert.equal(withCategory('G Free-账密 RT-长效outlook-适合各类业务(可网页反代，除Codex)', '❤️Plus/team/K12').canonicalProductSlug, 'chatgpt-account');
  assert.equal(withCategory('【groK 普号】【帐密+sso】成品｜域名邮箱】无保', 'super gro').canonicalProductSlug, 'grok-account');
  // A plan bundled in as a freebie is not what the listing sells.
  assert.equal(withCategory('【正规实付】X Premium 12个月 全程质保订阅（包含同时长Supergro Lite）', 'X 推特 Premium/P+').canonicalProductSlug, 'x-premium');
  // "Pro18个月" puts a digit after the tier; the tier still counts.
  assert.equal(withCategory('Gemini-Pro18个月全年激活-到自己账号', 'Gemini pro').canonicalProductSlug, 'gemini-pro');
});

test('guides and helper tools are goods in their own right, not dropped', () => {
  const withCategory = (rawTitle: string, rawCategory: string) => classifyOffer({
    sourceItemId: 'test', rawTitle, rawCategory, price: '99', rawPriceText: '99', currency: 'CNY',
    stockState: 'in_stock', productUrl: 'https://example.com/item/1',
    capturedAt: new Date().toISOString(), rawPayloadHash: '1234567890abcdef',
  });
  assert.equal(withCategory('使用教程', 'GTP Plus中转').canonicalProductSlug, 'resource-tutorial');
  assert.equal(withCategory('codex橙皮书', 'GTP Plus中转').canonicalProductSlug, 'resource-tutorial');
  assert.equal(withCategory('Gemini登陆教程（仅文字教程，不含账号）', '教程').canonicalProductSlug, 'resource-tutorial');
  assert.equal(withCategory('codex 破甲 破限', 'G Plus').canonicalProductSlug, 'resource-tool');
  assert.equal(withCategory('G·P·T Plus会员提取支付链接--GCash提链助手--含10个CDK', 'OpenAI PLUS 提链').canonicalProductSlug, 'resource-tool');
  // A guide's "同步更新" is not a subscription period.
  assert.equal(withCategory('🚀防封必看！G Plus土区稳定订阅保姆级教程，同步更新', '教程').attributes.durationDays, undefined);
  // Real subscriptions must not be swept into the guide catalogue.
  assert.equal(withCategory('GPT正规冲 plus 一个月 150 正规冲整月质保', 'AI类会员').canonicalProductSlug, 'chatgpt-plus');
  assert.equal(withCategory('G PLUS 镜像站(天卡)', 'G PlUS 镜像').canonicalProductSlug, 'chatgpt-plus');
  // Courses about running a Douyin or YouTube account are somebody else's catalogue.
  assert.equal(classify('youtube海外运营教程').canonicalProductSlug, null);
  assert.equal(classify('2026抖音DSO搜索流量实操手册 抖音运营获客教程 选词图文复盘').canonicalProductSlug, null);
});

test('overlapping delivery wording keeps the goods, not the shipping method', () => {
  // One sale described twice: the buyer tops up their own account, the card is how it ships.
  assert.equal(classify('Claude Pro会员官方直充 【正规IOS保障】 24H自助卡密续费').attributes.offerMode, 'recharge');
  // The account is the goods; a daily lifetime is an attribute of it.
  assert.equal(classify('微软邮箱Plus 成品号 未接马 日抛').attributes.offerMode, 'finished_account');
  // Merchants write 帐密 as often as 账密; the goods are still a finished account.
  assert.equal(classify('Grok-free 普号 | 帐密+SSO | 可用Grok4.6 | 可网页').attributes.offerMode, 'finished_account');
  // 普号 is the commonest word for a finished account; a stray api mention must not outrank it.
  assert.equal(classify('G-Free普号 | codex未接phone | AT | 长效邮箱 支持api调用').attributes.offerMode, 'finished_account');
  // A family seat is a shared account; a "可反代" note in the description must not take it.
  assert.equal(classify('【质保30天】Gemini Ultra 20x 家庭组席位 可用反重力').attributes.offerMode, 'shared_account');
  // Credit top-ups state no delivery of their own, and guessing one would invent a price.
  assert.equal(classify('老徐Codex中转站1刀额度').attributes.offerMode, 'unknown');
  assert.equal(classify('codex邀请好友').attributes.offerMode, 'unknown');
  assert.equal(classify('plus(momo渠道成品号，直接反代，带账密2FA)').attributes.offerMode, 'finished_account');
  // Unless the listing says it cannot be logged into at all.
  assert.equal(classify('【仅反代无账密】PLUS已接马 发货json格式').attributes.offerMode, 'reverse_proxy');
  // No delivery wording at all still means unknown.
  assert.equal(classify('Claude 5x').attributes.offerMode, 'unknown');
});

test('a shelf name listing many categories does not decide this item\'s delivery', () => {
  const withCategory = (rawTitle: string, rawCategory: string) => classifyOffer({
    sourceItemId: 'test', rawTitle, rawCategory, price: '99', rawPriceText: '99', currency: 'CNY',
    stockState: 'in_stock', productUrl: 'https://example.com/item/1',
    capturedAt: new Date().toISOString(), rawPayloadHash: '1234567890abcdef',
  });
  // 拼车 belongs to the shelf, not to a credit top-up or a mirror site.
  assert.notEqual(withCategory('【官方充值】Codex 250额度 非Api', '🐔PT-其他（Team，K12，镜像，拼车等）').attributes.offerMode, 'shared_account');
  assert.equal(withCategory('G PLUS 镜像站(天卡)', '🐔PT-其他（Team，K12，镜像，拼车等）').attributes.offerMode, 'web_mirror');
  // A family seat is shared, whatever the shelf calls it.
  assert.equal(withCategory('Gemini Ultra 20x 家庭组席位', 'Gemini 充值/成品号').attributes.offerMode, 'shared_account');
  // A category naming one delivery form still counts when the title names none.
  assert.equal(withCategory('Gemini Ultra 20x 权益', 'Gemini 充值/成品号').attributes.offerMode, 'finished_account');
});

test('a listing that names another vendor or another kind of goods leaves the shelf it sits on', () => {
  // Production listings, each the cheapest "offer" of the plan whose shelf it sat on.
  const cases: Array<[string, string, string | null]> = [
    ['gro4.6 build号 质保一周｜自动发货 账号密码直登', 'chat G plus', 'grok-account'],
    ['G+p·t Free 成品号全格式 Outlook邮箱｜已接马｜可刷新 RT｜支持codex 反代', 'G plus', 'chatgpt-account'],
    ['G free普号 | iCloud | 账密+2fa | 未接🐎| 生图 | 住宅ip| 支持 6-Luna（专为team车优化）', 'C880818', 'chatgpt-account'],
    ['【G Codex 手机号】Codex过一次性验证【自动发货】', 'G Plus', 'resource-openai-verification'],
    ['Muse AI 10亿token成品号（类似于SuperGroK bot）', 'G plus成品号', 'muse-ai'],
    ['Claude 普号free｜outlook邮箱 【质保首登】（免kyc可以开pro套餐）', 'Claude直冲/成品号', 'claude-account'],
    ['耀耀中转站 5USD 【永不过期】0.1不降智6a，claude，codex plus/pro大模型API卡密', 'GPT全模型', 'api-transit-credit'],
    ['Codex 好友邀请奖励｜额度增加｜卡密自助邀请', 'Codex 额度', 'resource-tool'],
    ['Dreamina Basic 海外即梦｜成品账号7天（900-1200积分）质保1天-替代gro可用', 'gro 直充/super/free x会员直充', 'dreamina-account'],
    ['Claude Premium Seat | 125USD | 31天质保 | 官方订阅', 'Claude 5X 成品', 'claude-team-premium'],
  ];
  for (const [rawTitle, rawCategory, slug] of cases) {
    assert.equal(classifyOffer({ ...base, rawTitle, rawCategory }).canonicalProductSlug, slug, rawTitle);
  }
});

test('a plan sold together with an account stays the plan', () => {
  assert.equal(classify('Claude Pro 【代充｜成品号+20元，免kyc，也可提供已过kyc的普号】(质保订阅)').canonicalProductSlug, 'claude-pro');
  assert.equal(classify('已接马-iCloud邮箱-PLUS成品号-质保一小时内首登-可直接登录codex免手机号验证').canonicalProductSlug, 'chatgpt-plus');
  assert.equal(classify('已接马 【网页+反代+codex】uip渠道 icloud邮箱 Plus成品 带RT 已绑手机号验证').canonicalProductSlug, 'chatgpt-plus');
});

test('a half-price eligibility account is not Plus, a half-price top-up is', () => {
  for (const title of [
    '(源头)Plus半价资格号，试用1个月(不是 成品Plus!!!)，可以自己换绑，无代充，无售后',
    '鸡pt plus半价资格号 开正价使用',
    'Plus半价资格号 iCloud邮箱（1个月资格）',
  ]) assert.equal(classify(title).canonicalProductSlug, 'chatgpt-plus-eligibility', title);
  for (const title of [
    '[仅限半价资格号购买] GPT PLUS官方卡充 [质保订阅]',
    'G plus （仅限有半价资格的账号）',
    'plus成品号（一个月资格号）',
  ]) assert.equal(classify(title).canonicalProductSlug, 'chatgpt-plus', title);
});

test('Grok tiers follow the October 2026 names, old names by what they now are', () => {
  for (const [title, slug] of [
    ['卡充GroK Plus 8$【官冲】 质保30天订阅', 'grok-plus'],
    ['美区官方卡充 Gro Premium 4x 1个月', 'supergrok'],
    ['G2ok旧版 Super充值码30美元一个月的不包含cursor/x premium/ 非全家桶', 'supergrok'],
    ['【IOS美区】gro Supergro官方充值（月卡） (ID直冲)', 'supergrok'],
    ['卡充GroK Super 100$【官冲】 质保30天订阅', 'grok-super'],
    ['【质保订阅】Gro super 15x 1个月', 'grok-super'],
    ['Grok·X·Cursor 三合一订阅 Super 月卡', 'grok-super'],
    ['Gro·X·Cursor 三合一订阅 Premium', 'supergrok'],
    ['【正规直冲】GroKUltra30天【GroK Ultra + Cursor Ultra】', 'supergrok-heavy'],
    ['SuperGro​k Super 月卡｜成品号', 'supergrok'],
    ['gro普号（库存）', 'grok-account'],
  ] as const) assert.equal(classify(title).canonicalProductSlug, slug, title);
});

test('a plan word shared across vendors never files one brand under another', () => {
  // Production titles that were listed under ChatGPT Plus. Every vendor sells a "Plus",
  // and the ChatGPT rule accepts a bare "plus … 成品", so the brand decides whose it is.
  for (const title of [
    '需要自行绑卡，一经发货不退不换，Gemini plus 12个月激活链接（非成品号，请绑卡后再下单）24小时内质保',
    'Gemini plus 12个月激活链接（非成品号，请绑卡后再下单）24小时内质保',
    '🔥【超级福利款】Gemini plus 12个月激活链接（非成品号，无需绑卡，直接激活）',
    '自营 Microsoft Office 365 Plus 独享账号',
    'Microsoft Office 365 plus 成品账号-12 个月',
    '【卡冲官方充值】美区 Grok 一年充值cdk（质保订阅） / plus 一年会员',
    '美区|卡冲官方充值  Gork 首次半价 CDK 全套餐 / Plus',
  ]) {
    const slug = classify(title).canonicalProductSlug;
    assert.ok(!slug?.startsWith('chatgpt'), `${title} -> ${slug}`);
  }
  // A Gemini listing may only land on a Google product.
  assert.equal(classify('Gemini plus 12个月激活链接（非成品号，请绑卡后再下单）24小时内质保').canonicalProductSlug, 'google-ai-plus');
  // Brandless plan words, and listings that name their own vendor, still resolve.
  assert.equal(classify('Plus 成品号 未接🐴 11.27号新产 IC邮箱 账密2FA格式（gopay渠道）质保一小时').canonicalProductSlug, 'chatgpt-plus');
  assert.equal(classify('GP·T Plus 谷歌渠道的Plus独享成品号（30天）丨质保30天订阅').canonicalProductSlug, 'chatgpt-plus');
  // Naming two vendors is still a conflict, never a silent pick.
  assert.ok(classify('ChatGPT Plus Claude Pro 成品号').confidence < 0.75);
});

test('a shelf cannot pull a listing that names another brand onto its own vendor', () => {
  const withCategory = (rawTitle: string, rawCategory: string) => classifyOffer({ ...base, rawTitle, rawCategory });
  assert.equal(withCategory('Microsoft Office 365 plus 成品账号一年', 'ChatGPT Plus').canonicalProductSlug, null);
  assert.notEqual(withCategory('Gemini plus 12个月激活链接（非成品号，请绑卡后再下单）', 'ChatGPT Plus').canonicalProductSlug, 'chatgpt-plus');
  // A brandless title still takes its plan from the shelf.
  assert.equal(withCategory('独享成品号 质保30天', 'ChatGPT Plus').canonicalProductSlug, 'chatgpt-plus');
});

test('a mailbox sold for Plus accounts is not listed as ChatGPT Plus', () => {
  const title = '（源头）plus账号专用长效换绑邮箱-iCloud邮箱（不是成品Plus！！！），（针对可以账密2fa登录网页版，登陆codex弹邮箱验证）';
  assert.notEqual(classify(title).canonicalProductSlug, 'chatgpt-plus');
  assert.equal(classify('ChatGPT Plus 成品号 一个月').canonicalProductSlug, 'chatgpt-plus');
});

test('a spaced or dotted Grok is still Grok when the listing also names Cursor', () => {
  // Production titles: the disguised brand was not read as Grok, so "支持…Cursor" made
  // each one a Cursor listing and dropped it from the Grok pages.
  for (const [rawTitle, rawCategory, slug] of [
    ['G rok Premium 4X稳定正规渠道月卡直充服务1（支持G rok Bot、Cursor、X，，质保订阅）', 'Grok Plus/Premium 充值', 'supergrok'],
    ['G rok Super 15X稳定正规渠道月卡直充服务1（支持G rok Bot、Cursor、X，质保订阅）', 'Grok Super 充值', 'grok-super'],
    ['G rok Ultra 50X稳定正规渠道月卡直充服务1（支持G rok Bot、Cursor、X，质保订阅）', 'Grok Heavy/Ultra充值', 'supergrok-heavy'],
    ['G.r.o.k·X·Cursor 三合一订阅 Ultra 月卡', 'Cursor/Grok 代充', 'supergrok-heavy'],
    ['G rok Plus 稳定正规渠道月卡直充服务（不支持G rok bot，支持Cursor、X，质保订阅）', 'Gp.t Plus 成品号 长质保', 'grok-plus'],
    ['郁川【官方卡充】G rok Super 15X 100美元月卡 | 卡密发货｜30天订阅质保｜正规充值', 'G Plus 成品号（首登）', 'grok-super'],
  ] as const) assert.equal(classifyOffer({ ...base, rawTitle, rawCategory }).canonicalProductSlug, slug, rawTitle);
  // A Cursor plan on a Grok shelf names only Cursor, so it is not Grok.
  assert.equal(classifyOffer({ ...base, rawTitle: 'cursor ultra 200刀官充保订阅', rawCategory: 'Grok Heavy/Ultra充值' }).canonicalProductSlug, null);
});

test('ChatGPT Pro is three plans, told apart by the price or the multiple the listing states', () => {
  // Production titles. $100 is sold as 5x or 10x, $200 as 20x, $500 as 25x, 50x or Pro Max.
  const cases: Array<[string, string]> = [
    ['Codex Pro 100（10X）月卡官方直充 【质保30天】【卡付24小时充值】', 'chatgpt-pro-5x'],
    ['【正规代充】Codex Pro100', 'chatgpt-pro-5x'],
    ['Pro5xCDK 官方正规充值', 'chatgpt-pro-5x'],
    ['OpenAI Pro200刀正价充值【菲律宾渠道】【支持充值，升级和提前续费】【质保一个月】【可开票】', 'chatgpt-pro-20x'],
    ['Gpro20x拼车 月卡', 'chatgpt-pro-20x'],
    ['【官方充值】ChatGPT PRO 25X(500美金套餐）- 卡充埃及渠道-（质保订阅）', 'chatgpt-pro-500'],
    ['【智利】卡充Codex Pro 25x CDK 官网正规充值', 'chatgpt-pro-500'],
    ['G codex 50X 500刀成品号（质保三十天订阅）', 'chatgpt-pro-500'],
    ['【美区iOS】 GP 25x Pro 500刀CDK 官网正规充值，可以覆盖，可开发票', 'chatgpt-pro-500'],
    ['Pro500 MAX 25X=50X 500$ 官方充值一个月(质保一个月) 24小时全自动充值', 'chatgpt-pro-500'],
  ];
  for (const [title, slug] of cases) {
    const result = classify(title);
    assert.equal(result.canonicalProductSlug, slug, title);
    assert.equal(result.confidence, 0.9, title);
  }
  // "25x" is not "5x", and Claude's "Max20X" is not an OpenAI tier.
  assert.equal(classify('Codex Pro 25x 月卡 官方直充').canonicalProductSlug, 'chatgpt-pro-500');
  assert.equal(classify('Claude Max20X 官方充值 质保订阅').canonicalProductSlug, 'claude-max-20x');
  // "一卡一绑" and "VISA卡代付" describe how the plan is paid for; they are not a card for sale.
  assert.equal(classify('【埃及】卡充Codex Pro100 CDK 官网正规充值 一卡一绑 支持续费').canonicalProductSlug, 'chatgpt-pro-5x');
  assert.equal(classify('ChatGPT pro5x埃及卡充，正规资金，正规VISA卡代付，一卡一付').canonicalProductSlug, 'chatgpt-pro-5x');
  // A listing offering every tier at once states no single price and stays out of the ranking.
  assert.ok(classify('gpt pro 订阅(100刀、200刀、500刀）').confidence < 0.75);
  // The title names the tier when the shelf lists them all.
  assert.equal(classifyOffer({ ...base, rawTitle: 'Pro100月卡 质保不掉订阅 自动充值 同官方质保', rawCategory: 'G Pro5X 20X代充值' }).canonicalProductSlug, 'chatgpt-pro-5x');
});

test('a product that refines a broader one is not in conflict with it', () => {
  // Every Ultra 5x listing says "Ultra"; counting that as a conflict hid the whole product.
  for (const [title, slug] of [
    ['Claude Team Premium 6.25X 高级席位｜成品号｜首登保障｜稳定货源', 'claude-team-premium'],
    ['🥨Claude 6.25X【质保订阅】封号不保（母号被封/被退也不保）', 'claude-team-premium'],
    ['OpenAI Free白号｜Gmail邮箱注册｜账号+密码+2FA｜首登质保', 'chatgpt-account'],
    ['Claude普号 outlook邮箱家宽注册（质保首登）', 'claude-account'],
    ['GroK 稳定普号(botFlag：0) 长效微软邮箱注册 无会员普通号 附赠微软邮箱，没有被人机标记', 'grok-account'],
    ['全新OpenAI家G账号，gmail版本（不含plus）gmail free成品号', 'chatgpt-account'],
  ] as const) {
    const result = classify(title);
    assert.equal(result.canonicalProductSlug, slug, title);
    assert.equal(result.confidence, 0.9, title);
  }
  assert.equal(classify('Claude Team 标准席位 月卡 质保订阅').canonicalProductSlug, 'claude-team');
});

test('Google AI Plus is its own plan, below Pro and Ultra', () => {
  assert.equal(classify('谷歌Gemini plus 成品号6个月会员【高质量邮箱-带2fa】').canonicalProductSlug, 'google-ai-plus');
  assert.equal(classify('Gemini Plus 会员 6个月（兑换链接) 无需绑卡|可使用反重力|直接激活| 质保24小时内激活').canonicalProductSlug, 'google-ai-plus');
  assert.equal(classify('Gemini Pro 一年会员 成品号').canonicalProductSlug, 'gemini-pro');
  assert.equal(classify('Google AI Ultra 月卡 官方充值').canonicalProductSlug, 'google-ai-ultra');
});

test('identity checks are a service; a plan that requires one is still the plan', () => {
  assert.equal(classify('Claude kyc认证 高质量 美区｜不过不收费｜人工发货【美区】').canonicalProductSlug, 'resource-claude-kyc');
  assert.equal(classify('Claude Portal KYC门户验证 稳定接单').canonicalProductSlug, 'resource-claude-kyc');
  assert.equal(classifyOffer({ ...base, rawTitle: '国外真人人头代做Claude KYC ，量大价可谈，美区1个', rawCategory: 'ccm ax 20X 正规p aypal 实付 官方充值' }).canonicalProductSlug, 'resource-claude-kyc');
  assert.equal(classify('G Codex OpenAI Cyber Kyc认证（欧美地区 包过）｜人工发货 OpenAI').canonicalProductSlug, 'resource-identity-verification');
  // Requiring, having passed or not needing KYC describes an account or a plan.
  assert.equal(classify('Claude Max 5x（必须过kyc）').canonicalProductSlug, 'claude-max-5x');
  assert.equal(classify('Claude Pro 【代充｜成品号+20元，免kyc，也可提供已过kyc的普号】(质保订阅)').canonicalProductSlug, 'claude-pro');
  // Pulling the KYC link is a helper service at a tenth of the price, not the check itself.
  assert.equal(classify('Claude KYC代提链（不是过kyc，是提取KYC链接，看清楚再来）').canonicalProductSlug, 'resource-tool');
});

test('a number that receives codes is filed under the platform it is sold for', () => {
  for (const [title, slug] of [
    ['🔥 美+1Claude注册接马可以二次 10-20天【质保不来码】', 'resource-claude-verification'],
    ['Cursor 接马 美区【长效60天】业务自测 没问题在批量上（不售后）', 'resource-cursor-verification'],
    ['没技术勿拍 Meta/Muse 接马 美+1【自动换号】11-30天', 'resource-meta-verification'],
    ['没技术勿拍 Instagram/Threads 接马 美+1【自动换号】21-30天', 'resource-instagram-verification'],
    ['PayPal 接马 美区【长效60天 】', 'resource-paypal-verification'],
    ['【G Codex 手机号】Codex过一次性验证【自动发货】', 'resource-openai-verification'],
    // No platform named, or several: the general shelf.
    ['全业务长效接马【25-30天】【美国ATT运营商实卡】', 'resource-phone-verification'],
    ['🔥 eBay 接马 美+1 21-30天【质保不来码】', 'resource-phone-verification'],
  ] as const) assert.equal(classify(title).canonicalProductSlug, slug, title);
  // An account that still needs a number is not the number.
  assert.notEqual(classifyOffer({ ...base, rawTitle: '【需要自己接马】Plus稳定成品号（icloud渠道）', rawCategory: 'G' }).canonicalProductSlug, 'resource-phone-verification');
});

test('accounts, cards and other goods the shops sell beside AI plans get their own shelves', () => {
  for (const [title, category, slug] of [
    ['TG账号(Telegram账号,飞机号,电报号)|美国|精品', 'Telegram', 'resource-telegram-account'],
    ['Twitte推X账号【2021-2025/邮箱不可用/2FA】', 'grok', 'resource-x-account'],
    ['Instagram账号 - 手动发布美国5 个帖子', '►ins 自助注册（包含邮箱）', 'resource-social-account'],
    ['VISA 0刀虚拟卡', '虚拟卡', 'resource-virtual-card'],
    ['visa 1刀卡！g皮t muse aws等大概率都可以', 'visa', 'resource-virtual-card'],
    ['港区礼品卡Apple Gift Card(App store) / 100HKD面额', 'Apple ID', 'resource-gift-card'],
    ['四川大学(学生邮箱)', '教育', 'resource-education-email'],
    ['美国雅虎（yahoo）邮箱 30天以上老号 业务自测 【pop】不能网页登入 看清楚！！', '邮箱', 'resource-email'],
    ['精品菲律宾原生独享静态 IP', '纯净IP', 'resource-other'],
    ['Windsurf 210刀 谷歌邮箱', 'Windsurf', 'windsurf-account'],
    ['多邻国Super会员｜个人版 ｜月卡兑换｜稳定不掉线（质保24小时）', '', 'duolingo-super'],
  ] as const) {
    assert.equal(classifyOffer({ ...base, rawTitle: title, rawCategory: category }).canonicalProductSlug, slug, title);
  }
  // A transit-station voucher worth five dollars is not a card, and a Meta code is not Muse.
  assert.equal(classify('耀耀中转站 5USD 【永不过期】0.1不降智6a，claude，codex plus/pro大模型API卡密').canonicalProductSlug, 'api-transit-credit');
  assert.notEqual(classify('没技术勿拍 Meta/Muse 接马 美+1【自动换号】2-4天').canonicalProductSlug, 'muse-ai');
  // The general shelves never take a listing that names a plan or a consumer membership.
  assert.equal(classify('Netflix 月卡').canonicalProductSlug, null);
  assert.equal(classifyOffer({ ...base, rawTitle: 'Team 5x 长效车｜不踢不拉｜发账密2fa｜极品gmail邮箱｜不保降智限流｜额度500-1000刀', rawCategory: 'team' }).canonicalProductSlug, 'chatgpt-team');
  assert.equal(classify('OpenAI账号转移 - 微软空邮箱，outlook邮箱').canonicalProductSlug, 'resource-outlook');
});

test('only goods a buyer of AI services would look for count towards a shop being relevant', () => {
  for (const slug of ['chatgpt-plus', 'resource-claude-kyc', 'resource-openai-verification', 'resource-gmail', 'resource-telegram-premium', 'windsurf-account']) assert.ok(isAiRelevantProduct(slug), slug);
  for (const slug of ['resource-telegram-account', 'resource-x-account', 'resource-social-account', 'resource-gift-card', 'resource-other', 'duolingo-super', null]) assert.ok(!isAiRelevantProduct(slug), String(slug));
});

test('credit drawn from a Pro account and an account rented by the hour are not the monthly plan', () => {
  // Production titles. The first set the Pro 500 minimum at ¥13 on the day the product was added.
  const credit = classifyOffer({ ...base, rawTitle: '🔥OpenAI Pro 50X 额度｜10美金｜OpenAI-6.1-sol｜image-2.5-flare', rawCategory: '中转' });
  assert.ok(!credit.canonicalProductSlug?.startsWith('chatgpt-pro'), String(credit.canonicalProductSlug));
  const rented = classify('G PRO 20X 速刷，使用90-100分钟，无质保，看清在拍');
  assert.equal(rented.canonicalProductSlug, 'chatgpt-pro-20x');
  assert.equal(rented.attributes.offerMode, 'short_term');
  // "非速刷" says the opposite.
  assert.notEqual(classify('自营👑GP•Pro500•质保24小时•非速刷号•月成品号•Codex').attributes.offerMode, 'short_term');
  // A stated delivery still outranks how long the account lasts.
  assert.equal(classify('【官方代充】G Pro 200刀 20x 1-5分钟到账').attributes.offerMode, 'recharge');
});
test('phone verification is read however shops spell 接码', () => {
  // Real in-stock titles from 2026-12-15; shops write 码 as 马, 馬, 🐎, 玛 or 吗.
  for (const title of ['谷歌成品Plus（质保首登）- UPI（已接马）', '【质保1h已接马】 plus会员iCloud邮箱新开的各种渠道', 'PLUS成品号 已接🐎 质保1天', 'plus 已接馬 成品', 'Plus成品号 已接手机', '谷歌邮箱 老号 已接码 2FA', 'G Free号（提供邮箱接马 已经接马）']) {
    assert.equal(classify(title).attributes.phoneBound, true, title);
    assert.ok(!classify(title).attributes.riskFacts.includes('未完成手机号验证'), title);
  }
  for (const title of ['iCloud邮箱Plus独享成品号|未接马|质保1小时内首登', '精品手搓plus独享成品号-未接🐎-ic邮箱账密2FA', 'Plus成品号 未接玛 质保首登', 'Plus 成品号 未接吗', 'GPT Plus 成品号 【未接码】', 'Plus成品号 没接手机']) {
    assert.equal(classify(title).attributes.phoneBound, false, title);
    assert.ok(classify(title).attributes.riskFacts.includes('未完成手机号验证'), title);
  }
  assert.equal(classify('ChatGPT Plus 成品号 质保30天').attributes.phoneBound, undefined);
  // Refund terms that list 未绑定手机号 say nothing about the listing.
  const terms = '因账号封禁、KYC 未通过、没绑手机号、自行取消订阅等个人原因导致的问题，不予退款';
  assert.equal(classifyOffer({ ...base, rawTitle: '【正规代充】 卡充Codex Pro 500 CDK 菲区', rawDescription: terms }).attributes.phoneBound, undefined);
  assert.equal(classifyOffer({ ...base, rawTitle: '【官方充值】Codex Pro 200刀（20x） [菲区] 24h自动充值', rawDescription: terms }).attributes.phoneBound, undefined);
  // The title outranks the description, and a description that says both says nothing.
  assert.equal(classifyOffer({ ...base, rawTitle: '越南实卡plus|已接吗|质保3天', rawDescription: '未接吗，有需要直接售后 我帮你接' }).attributes.phoneBound, true);
  assert.equal(classifyOffer({ ...base, rawTitle: 'Plus 独享成品号 质保30天', rawDescription: 'plus精品独享成品号 codex可使用 未接马' }).attributes.phoneBound, false);
  assert.equal(classifyOffer({ ...base, rawTitle: '可生图free家宽iCloud邮箱注册-账密2fa', rawDescription: '本链接是未接马，需要已接马见下面链接' }).attributes.phoneBound, undefined);
});

test('Claude Ultra is the plan that was Max 20x, and ChatGPT sells no Ultra', () => {
  // Production titles and shelves, 2026-12-15. Anthropic renamed Max 20x to Ultra in October.
  for (const [title, category, slug] of [
    ['Claude Ultra 成品号（免K带IP稳定号）', 'Claude-Pro成品号', 'claude-max-20x'],
    ['ClaudeUltra成品号 谷歌邮箱 免K送静态IP稳定号', 'Claude', 'claude-max-20x'],
    ['Claude ultra 过K 成品号 质保订阅', 'Claude-Pro成品号', 'claude-max-20x'],
    ['Ultra 20X成品号（已解决kyc）/(质保掉订阅)人工交付', 'Claude（克劳德）', 'claude-max-20x'],
    // Naming 5x sells Max 5x; a list of every tier, and a server, sell neither.
    ['Claude Max 5x 成品｜已过KYC max ultra 都有', 'Claude Max', 'claude-max-5x'],
    ['Claude过k成品号（普,Pro,Max,ultra) / Claude过订阅KYC普号(Gmail)', 'Claude Code', 'claude-account'],
    ['Claude max ultra VPS远程服务器+环境安装 纯净度高', 'C402242', 'resource-other'],
    // Another vendor's Ultra on a shelf that also lists Claude stays with that vendor.
    ['Gemini Ultra 20X 官方代充【IOS渠道自助充值】【质保一个月订阅】', '🦀Claude | Gemini 订阅', 'google-ai-ultra'],
    ['Gemini Ultra 5X 官方代充【IOS渠道自助充值】【质保一个月订阅】', 'Claude / Gemini 订阅', 'google-ai-ultra-5x'],
    // Brandless Ultra listings used to fill ChatGPT Pro; the shelf names the vendor.
    ['Ultra 5X正规官方充值 支持续费 质保30天', '谷歌Gemini', 'google-ai-ultra-5x'],
    ['Ultra 20X正规官方充值 支持续费 质保30天', '谷歌Gemini', 'google-ai-ultra'],
    // Gemini Ultra written without a space, or with the multiple first.
    ['Gemini ultra5x', 'Gemini Pro', 'google-ai-ultra-5x'],
    ['反重力5x Ultra 独享成品 已过码 支持 5.5+4.0 带rt凭证｜到手即用 已过反重力验证', 'Gemini Ultra', 'google-ai-ultra-5x'],
    ['Gemini Ultra20X|直充你的账号', 'Gemini Pro', 'google-ai-ultra'],
    ['【质保订阅30天】Google Ultra 20x丨200刀档位｜30天 iOS正规官网代充丨Google Ultra 20X代充', 'C524689', 'google-ai-ultra'],
  ] as const) {
    assert.equal(classifyOffer({ ...base, rawTitle: title, rawCategory: category }).canonicalProductSlug, slug, title);
  }
  // A listing that names no vendor anywhere is left unfiled rather than called ChatGPT.
  const unbranded = classifyOffer({ ...base, rawTitle: '【拼车】（月卡）Ultra 5X 家庭组席位邀请【限时特价】【自动邀请】', rawCategory: 'C164069' });
  assert.ok(!unbranded.canonicalProductSlug?.startsWith('chatgpt'), String(unbranded.canonicalProductSlug));
  // "Google Ultra … 100刀 … 5X" is the smaller tier, never the 20x plan.
  assert.notEqual(classifyOffer({ ...base, rawTitle: 'Google Ultra 独享反重力100刀月会员 5X 【代充】', rawCategory: 'google' }).canonicalProductSlug, 'google-ai-ultra');
  // The ChatGPT Pro tiers still read a brandless multiple.
  assert.equal(classify('【美区IOS】Pro 20X 官方充值 质保30天订阅直充').canonicalProductSlug, 'chatgpt-pro-20x');
});
