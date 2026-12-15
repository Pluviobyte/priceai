// Words that card-shop listings use, explained for the brand hub pages.
//
// Every term and example title comes from listings PriceAI had in stock; the counts are a
// dated snapshot, not live figures, and say so on the page. A "priceai" line states only
// what the classifier and the lowest-price rules actually do (packages/classifier,
// packages/ranking, delivery-landing.ts); leave it out rather than promise handling that
// does not exist.

export interface GlossaryTerm {
  /** The words as shops write them, variants separated by " / ". */
  term: string;
  meaning: string;
  /** What to check before buying. */
  check: string;
  /** How PriceAI treats such listings. */
  priceai?: string;
}

export interface GlossaryGroup {
  id: string;
  /** The buyer's question this group answers. */
  question: string;
  terms: readonly GlossaryTerm[];
}

export interface ListingExample {
  title: string;
  /** Each piece of the title and what it says. */
  parts: ReadonlyArray<readonly [piece: string, meaning: string]>;
  /** What the title adds up to. */
  verdict: string;
}

export interface ListingGlossary {
  /** When the counts were taken, as shown on the page. */
  countedOn: string;
  /** In-stock listings the counts were taken from. */
  counted: number;
  intro: string;
  example: ListingExample;
  groups: readonly GlossaryGroup[];
  more?: { href: string; label: string };
}

export const CHATGPT_LISTING_GLOSSARY: ListingGlossary = {
  countedOn: "2026-12-15",
  counted: 18385,
  intro: "卡网标题又长又乱，但拆开看只回答四个问题：到手的是什么、能用多久、出了问题赔不赔、用之前还缺什么。下面的词都取自 PriceAI 收录的在售 ChatGPT 报价，按这四个问题排好。",
  example: {
    title: "Plus成品号 英国实卡 一卡一绑 IC邮箱 未接马 质保首登",
    parts: [
      ["Plus成品号", "商家交给你一个已经开通 Plus 的账号，不是充你自己的号"],
      ["英国实卡 · 一卡一绑", "商家用英国的实体卡付款，一张卡只绑这一个号"],
      ["IC邮箱", "账号是用 iCloud 邮箱注册的"],
      ["未接马", "还没做手机号验证（“马”就是“码”），要用 Codex 的话得自己接码"],
      ["质保首登", "只保证你第一次能登录，之后掉会员或被封都不管"],
    ],
    verdict: "这是一个开箱即用、但售后只到首次登录的号：适合想马上用、能接受随时失效的人，不适合当长期主力号；要用 Codex 写代码，还得自己先接码。",
  },
  groups: [
    {
      id: "delivery",
      question: "到手的是什么",
      terms: [
        {
          term: "代充 / 直充 / 官充",
          meaning: "商家用自己的付款渠道，把会员开到你自己的账号上。",
          check: "账号一直是你的。看清付款渠道（菲区、iOS、卡充）、能不能续费、已有会员能不能覆盖升级。",
          priceai: "一般归为“自己账号代充”；标题同时写了成品号的按成品号算。两种都参与最低价。",
        },
        {
          term: "成品号 / 独享成品",
          meaning: "商家交给你一个已开通会员的账号；“独享”指这个号只卖给你一个人。",
          check: "邮箱和账号最初都不是你的。到手先改密码、保存 2FA，确认能不能换绑邮箱。",
          priceai: "一般归为“成品账号”，参与最低价。",
        },
        {
          term: "卡密 / CDK / 兑换码",
          meaning: "一段兑换码，你自己去指定页面兑换到账号上。",
          check: "看清能兑换到什么账号（新号、老号还是任意号），以及码本身有没有有效期、能不能囤。",
          priceai: "写了官方充值、代充的按代充算，其余归为“兑换码 / 卡密”，都参与最低价。",
        },
        {
          term: "半价资格号",
          meaning: "一个有资格用半价开 Plus 的账号，本身不含会员。",
          check: "还要你自己付款开通，标价不能和 Plus 直接比。有的标题会直接写“只是资格不是成品”。",
          priceai: "单独列为“ChatGPT Plus 半价资格号”；表里的常见价不算标题带半价、资格、首月、试用的报价。",
        },
        {
          term: "普号 / Free 号 / 白号",
          meaning: "没有任何会员的普通账号。",
          check: "不含 Plus，只适合用来注册、接码或者自己开通。",
          priceai: "归为“ChatGPT 普通账号”，不算进 Plus。",
        },
        {
          term: "拼车 / 合租",
          meaning: "几个人共用一个会员账号，标题常写“4人拼车”“10人拼车”。",
          check: "额度大家分，对话记录可能互相看得到，别放隐私内容。",
          priceai: "归为“共享账号”，不进默认最低价。",
        },
        {
          term: "镜像站",
          meaning: "第三方搭的网站，转接 ChatGPT；买的是这个网站的使用权，不是 OpenAI 账号。",
          check: "你的对话都经过第三方，能用多久取决于站长。",
          priceai: "归为“网页镜像”，不进默认最低价。",
        },
      ],
    },
    {
      id: "warranty",
      question: "能用多久，出事赔不赔",
      terms: [
        {
          term: "质保首登",
          meaning: "只保证你第一次能登录。",
          check: "登录之后掉会员、被封号一般都不管。在售的 Plus 成品号里约 30%（4,110 条中 1,219 条）标题写着质保首登，或质保不超过 1 天。",
          priceai: "标为“仅保首次登录”。",
        },
        {
          term: "质保 N 小时 / N 天",
          meaning: "写明的售后时长，过了就不管。",
          check: "质保期基本就是你能放心用的时间。质保 1 小时和质保 30 天的号不是一种东西，比价前先把质保对齐。",
          priceai: "标为“固定时长质保”。",
        },
        {
          term: "质保订阅 / 全程质保",
          meaning: "会员期内掉了订阅，商家负责补或换。",
          check: "通常不管封号：代充标题里很常见“质保订阅，封号不质保”。写“封号双保”的才是两样都管。",
          priceai: "标为“订阅期质保”。",
        },
        {
          term: "日抛 / 速刷",
          meaning: "只能用一天甚至几个小时的短期号。",
          check: "只适合临时突击用，不要存重要对话。注意“非日抛”是相反的意思，是商家在强调这个号不是短期号。",
          priceai: "识别为短期号的归为“短期体验”，不进默认最低价；标题同时写了成品号的仍按成品号列出，要自己看清。",
        },
      ],
    },
    {
      id: "before-use",
      question: "用之前还缺什么",
      terms: [
        {
          term: "已接马 / 未接马（已接码 / 未接码）",
          meaning: "账号有没有做过手机号验证。卡网几乎都把“码”写成“马”或 🐎，在售标题里写“已接马”这类的有 1,300 多条，规规矩矩写“已接码”的只有个位数。",
          check: "不少商家注明：没接码的号登录 Codex 要先验证手机号。要拿来写代码的，选已接码的。",
        },
        {
          term: "账密 / 2FA",
          meaning: "交付账号和密码，外加两步验证的密钥。",
          check: "到手先改密码，把 2FA 密钥自己存好，否则以后登录不上也没法找回。",
        },
        {
          term: "IC邮箱 / 谷歌邮箱 / 带邮箱链接",
          meaning: "账号注册用的是什么邮箱，以及你能不能登录这个邮箱。",
          check: "拿不到邮箱的号，以后找回密码、换绑都很难。",
        },
        {
          term: "菲区 / 美区 / iOS 渠道 / 卡充",
          meaning: "商家用哪个地区、哪种方式付款开通。",
          check: "地区不同，官方标价就不同。在售的 Plus 代充里约四成（2,580 条中 1,059 条）写的是菲律宾渠道。",
          priceai: "官方各地区的标价可以在官方价格页对照。",
        },
        {
          term: "反代 / 仅反代 / RT",
          meaning: "账号可以接进反代程序当 API 用；“仅反代”就是不能网页登录，RT 是续期用的凭据。",
          check: "只在网页、App 里聊天的，不要买“仅反代”。凭据别发给不可信的网页或别人。",
          priceai: "写了“仅反代”的归为“反代服务”，不进默认最低价。",
        },
        {
          term: "母号 / 头车 / 长效 / 轮转",
          meaning: "Team 车位的说法：母号是团队管理员，头车、二车是上车批次，长效是不定时踢人，轮转是到点踢人。",
          check: "长效不等于能用满一个月，不少标题写的是“等空间死”。详细说法见“ChatGPT 怎么买”指南。",
          priceai: "都归到“ChatGPT Team”，不和 Plus 比价。",
        },
      ],
    },
  ],
  more: { href: "/guides/chatgpt-subscription-options#team", label: "Team 车位的说法详解" },
};
