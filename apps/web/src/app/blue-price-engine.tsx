import Link from "next/link";
import { IntentPrefetchLink } from "./intent-prefetch-link";
import { ModelIcon, PRODUCT_ICON_PATHS, type ProductIconName } from "./model-icons";
import { OFFER_MODE_LABEL, type BaselineRow, type HomeSnapshot } from "@/lib/home-snapshot";

const BRAND_TABS = [["全部", ""], ["ChatGPT", "OpenAI"], ["Claude", "Anthropic"], ["Gemini", "Google"], ["Grok", "xAI"]] as const;

function SearchIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m16.5 16.5 4 4" /></svg>;
}

function cny(value: number) {
  return `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
}

function GridIcon() {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.6" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" /></svg>;
}

function iconOf(row: BaselineRow): ProductIconName | null {
  return row.icon && row.icon in PRODUCT_ICON_PATHS ? (row.icon as ProductIconName) : null;
}

function relative(iso: string | null) {
  if (!iso) return "尚未确认";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return `${minutes} 分钟前确认`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} 小时前确认`;
  return `${Math.round(minutes / 1440)} 天前确认`;
}

/** 价格分布条：官方价为右端 100%，最低价落点按比例定位。 */
function Band({ row }: { row: BaselineRow }) {
  if (!row.band || !row.official) return <span className="blue-engine-nodata">{row.band ? "官方基准待核验" : "暂无同类报价"}</span>;
  const max = Math.max(row.official.cny, row.band.maxCny);
  const left = Math.max(0, Math.min(100, (row.band.minCny / max) * 100));
  const width = Math.max(2, Math.min(100 - left, ((row.band.maxCny - row.band.minCny) / max) * 100));
  return <div className="blue-engine-range">
    <div className="blue-engine-range-track"><span className="blue-engine-range-fill" style={{ left: `${left}%`, width: `${width}%` }} /><i className="min" style={{ left: `${left}%` }} /><i className="max" /></div>
    <small><span>{cny(row.band.minCny)}</span><span>{cny(row.official.cny)} 官方正价</span></small>
  </div>;
}

function BaselineRowView({ row, placeholder }: { row: BaselineRow; placeholder: boolean }) {
  const icon = iconOf(row);
  const discount = row.official && row.lowest ? Math.round((1 - row.lowest.cny / row.official.cny) * 100) : null;
  return <div className="blue-engine-row">
    <div className="blue-engine-product">
      <span className="blue-engine-mark">{icon ? <ModelIcon name={icon} label={row.name} /> : <b>{row.name.slice(0, 1)}</b>}</span>
      <div><strong>{row.name}</strong><small>{row.spec}</small></div>
    </div>

    <div className="blue-engine-official" data-label="官方正价（折人民币）">
      {row.official
        ? <><strong>{cny(row.official.cny)}</strong><small><Link href={row.official.detailUrl}>{row.official.note} ›</Link></small></>
        : <span className="blue-engine-nodata">官方正价待确认</span>}
    </div>
    <div className="blue-engine-official blue-engine-official-floor" data-label="官方底价（折人民币）">
      {row.officialFloor
        ? <><strong>{cny(row.officialFloor.cny)}</strong><small><Link href={row.officialFloor.detailUrl}>{row.officialFloor.note} ›</Link></small></>
        : <span className="blue-engine-nodata">官方底价待确认</span>}
    </div>

    <div className="blue-engine-lowest">
      {row.lowest
        ? <>
            <div><strong>{cny(row.lowest.cny)}</strong>{discount !== null && discount > 0 && <span>−{discount}%</span>}</div>
            <p className="blue-engine-mode"><em>{OFFER_MODE_LABEL[row.lowest.mode]}</em>{row.lowest.warrantyNote}</p>
            <small>{row.lowest.merchantName ?? "渠道待确认"} · {relative(row.verifiedAt)}</small>
          </>
        : <span className="blue-engine-nodata">暂无近期有货代充报价</span>}
      {row.handedOver && <Link className="blue-engine-alt" href={`/products/${row.slug}?mode=${row.handedOver.mode}`}>
        {OFFER_MODE_LABEL[row.handedOver.mode]} {cny(row.handedOver.cny)} 起 · 不计折扣 ›
      </Link>}
    </div>

    <Band row={row} />

    <div className="blue-engine-offers">
      {placeholder
        ? <span className="blue-engine-nodata">待接入</span>
        : <><strong>{row.offerCount}</strong><small>{row.inStockMerchantCount} 家有货</small></>}
    </div>

    <IntentPrefetchLink className="blue-engine-view" href={`/products/${row.slug}`}>看全部报价</IntentPrefetchLink>
  </div>;
}

/** 资源类商品没有官方订阅价，报价里临时、短效与成品号混在一起，所以只给价格区间，不评最低价。 */
function ResourceRowView({ row, placeholder }: { row: BaselineRow; placeholder: boolean }) {
  const icon = iconOf(row);
  return <div className="blue-engine-row">
    <div className="blue-engine-product">
      <span className="blue-engine-mark">{icon ? <ModelIcon name={icon} label={row.name} /> : <b>{row.name.slice(0, 1)}</b>}</span>
      <div><strong>{row.name}</strong><small>{row.spec}</small></div>
    </div>

    <div className="blue-engine-official" data-label="官方正价（折人民币）"><span className="blue-engine-nodata">官方免费注册</span></div>
    <div className="blue-engine-official blue-engine-official-floor" data-label="官方底价（折人民币）"><span className="blue-engine-nodata">无官方订阅价</span></div>

    <div className="blue-engine-lowest blue-engine-lowest-range">
      {row.band
        ? <>
            <div><strong>{cny(row.band.minCny)} – {cny(row.band.maxCny)}</strong></div>
            <p className="blue-engine-mode"><em>规格混杂</em>临时、短效与成品号价差很大</p>
            <small>按商品标题核对后再买 · {relative(row.verifiedAt)}</small>
          </>
        : <span className="blue-engine-nodata">暂无近期有货报价</span>}
    </div>

    <span className="blue-engine-range blue-engine-nodata">规格不一，不排最低价</span>

    <div className="blue-engine-offers">
      {placeholder
        ? <span className="blue-engine-nodata">待接入</span>
        : <><strong>{row.offerCount}</strong><small>{row.inStockMerchantCount} 家有货</small></>}
    </div>

    <IntentPrefetchLink className="blue-engine-view" href={`/products/${row.slug}`}>看全部报价</IntentPrefetchLink>
  </div>;
}

/** 首屏：说清这个站是做什么的，并给出两个页内出口。 */
export function PriceBaselineHero() {
  return <section className="blue-engine" aria-labelledby="hero-title">
    <div className="blue-engine-hero">
      <div className="blue-engine-hero-inner">
        <span className="blue-engine-eyebrow"><i /> 权威中立比价雷达 · 不销售 · 不代收款 · 不替渠道背书</span>
        <h1 id="hero-title"><span>AI 订阅充值与 API 中转</span><span>实时行情与比价雷达</span></h1>
        <p>汇集全网卡网现货与官网公开报价。一眼看清官方正价与全网底价差多少、当前是否能买到；先理清自充、代充、成品号与 API 的真实区别，买前心里有底，不花冤枉钱。</p>
        {/* 两个出口都是页内跳转：主按钮查看底价，次按钮了解订阅渠道 */}
        <div className="blue-engine-hero-actions">
          <a className="blue-engine-cta primary" href="#baseline">查看全网底价 <span aria-hidden="true">↓</span></a>
          <a className="blue-engine-cta" href="#delivery">了解订阅渠道 <span aria-hidden="true">↓</span></a>
        </div>
      </div>
    </div>
  </section>;
}

/**
 * 价格表：不要求任何输入，直接给出「现在该花多少钱」的对照结论。
 * 搜索是表格上方的次级工具，不是进入产品的门槛。
 */
export function PriceBaselineTable({ snapshot }: { snapshot: HomeSnapshot }) {
  const { baseline, coverage, placeholder } = snapshot;
  return <section className="blue-engine" aria-labelledby="baseline-title">
    <div className="blue-engine-content">
      {!placeholder && <div className="blue-engine-stats">
        <span><strong>{coverage.verifiedOfferCount}</strong> 条已验证报价</span>
        <span><strong>{coverage.activeSourceCount}</strong> 个活跃来源</span>
        <span><strong>{coverage.officialVendorCount}</strong> 家官方价对照</span>
        <span className="live"><i />随采集持续更新</span>
      </div>}

      <div className="blue-engine-heading" id="baseline">
        <p className="blue-engine-kicker">实时比价雷达</p>
        <h2 id="baseline-title">官方原价 vs 全网底价：一览全网真实行情</h2>
        <p>不用再去各家卡网反复翻找比价。这里直接对照官方汇率正价与渠道最新现货底价，并清楚标注交付方式、来源商家与库存更新时间。</p>
      </div>
      <div className="blue-engine-toolbar">
        <nav aria-label="按厂商筛选">{BRAND_TABS.map(([label, platform]) => <IntentPrefetchLink className={platform ? "" : "active"} href={platform ? `/channels?platform=${encodeURIComponent(platform)}` : "/channels"} key={label}>{label}</IntentPrefetchLink>)}</nav>
        <form className="blue-engine-find" action="/search" method="get">
          <label><SearchIcon /><input name="q" aria-label="查找表内没有的产品" placeholder="表里没有？搜产品名或商家" /></label>
          <button type="submit">查找</button>
        </form>
      </div>

      <p className="blue-engine-legend">{placeholder ? "数据暂时读取失败，请稍后重试。" : "官方正价为美国官网月付价；官方底价为已收录地区与官方渠道中，同套餐月付的有效最低价，购买资格与税费以原站为准。代充最低价只取 24 小时内验证过、标记有货、30 天、充值到你自己账号的报价，与官方价同为「自己的账号、一个月」，折扣按它计算。成品账号和兑换码是别人建好的账号，单独列出最低价，不计折扣。价格带和报价数只统计代充；渠道权益和税费可能不同。"}</p>

      {snapshot.warnings?.map(warning => <p key={warning} role="status" className="blue-engine-nodata">{warning}</p>)}
      <div className="blue-engine-table">
        <div className="blue-engine-table-head"><span>标准商品</span><span>官方正价（折人民币）</span><span>官方底价（折人民币）</span><span>代充最低价</span><span>代充价格分布</span><span>代充报价</span><span /></div>
        {baseline.map((row) => row.kind === "resource"
          ? <ResourceRowView row={row} placeholder={placeholder} key={row.slug} />
          : <BaselineRowView row={row} placeholder={placeholder} key={row.slug} />)}
        <IntentPrefetchLink className="blue-engine-row blue-engine-all" href="/channels">
          <span className="blue-engine-product">
            <span className="blue-engine-mark"><GridIcon /></span>
            <span><strong>查看所有 AI</strong><small>ChatGPT、Claude、Gemini、Grok、国产模型、视频生成等全部渠道报价</small></span>
          </span>
          <span className="blue-engine-all-cta">打开全部报价 →</span>
        </IntentPrefetchLink>
      </div>


    </div>
  </section>;
}
