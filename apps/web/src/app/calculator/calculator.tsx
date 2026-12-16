"use client";

import { useMemo, useState } from "react";
import type { ApiModelPrice } from "@/lib/api-price-reference";
import { apiMonthlyCost, comparePlan, USAGE_PRESETS, type MonthlyUsage } from "@/lib/subscription-vs-api";

export interface CalculatorPlan {
  name: string;
  href: string;
  /** United States list price as published, e.g. "USD 20". */
  usLabel: string;
  /** Which US channel that price is from when it is not the vendor's own site. */
  usChannel: string | null;
  usCny: number;
  lowest: { cny: number; region: string; channel: string | null } | null;
}

export interface CalculatorVendor {
  key: string;
  /** The subscription brand: ChatGPT, Claude, Gemini, Grok. */
  label: string;
  apiLabel: string;
  sourceUrl: string;
  models: ApiModelPrice[];
  plans: CalculatorPlan[];
}

const yuan = (value: number) => `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: value < 100 ? 2 : 0 })}`;
const dollars = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const multiple = (value: number) => value >= 100 ? "100 倍以上" : value >= 10 ? `${value.toFixed(0)} 倍` : `${value.toFixed(1)} 倍`;

/** The line under a verdict: how far the usage is from break-even, and what the verdict rests on. */
function verdictNote(cheaper: "api" | "subscription" | "even", breakEven: number | null): string {
  if (cheaper === "even") return "差额在 1% 以内";
  if (breakEven === null) return "没有用量时不需要订阅";
  if (cheaper === "api") return breakEven < 1.1 ? `用量再多 ${Math.max(1, Math.round((breakEven - 1) * 100))}% 就打平` : `用量到现在的 ${multiple(breakEven)}才打平`;
  // The API bill as a multiple of the fee: the reader can judge whether a tier would allow that much.
  return `按量费用是月费的 ${multiple(1 / breakEven)}；订阅更省只在套餐限额内成立`;
}
const parse = (text: string) => { const value = Number(text); return Number.isFinite(value) && value >= 0 ? value : 0; };

export function SubscriptionCalculator({ vendors, usdCny }: { vendors: CalculatorVendor[]; usdCny: number }) {
  const [vendorKey, setVendorKey] = useState(vendors[0]!.key);
  const vendor = vendors.find(item => item.key === vendorKey) ?? vendors[0]!;
  const [modelId, setModelId] = useState<Record<string, string>>({});
  // Lists run from the most capable model down; the second is the one most work is done on.
  const model = vendor.models.find(item => item.id === modelId[vendor.key]) ?? vendor.models[1] ?? vendor.models[0]!;
  const [presetKey, setPresetKey] = useState<string | null>("coding");
  const initial = USAGE_PRESETS.find(item => item.key === "coding")!;
  const [input, setInput] = useState(String(initial.inputMillions));
  const [output, setOutput] = useState(String(initial.outputMillions));
  const [cached, setCached] = useState(String(initial.cachedShare * 100));

  const usage: MonthlyUsage = useMemo(() => ({ inputMillions: parse(input), outputMillions: parse(output), cachedShare: Math.min(100, parse(cached)) / 100 }), [input, output, cached]);
  const costUsd = apiMonthlyCost(model, usage);
  const costCny = costUsd * usdCny;
  const fresh = usage.inputMillions * (1 - usage.cachedShare);
  const cachedTokens = usage.inputMillions * usage.cachedShare;
  const preset = USAGE_PRESETS.find(item => item.key === presetKey) ?? null;
  const edit = (set: (value: string) => void) => (value: string) => { set(value); setPresetKey(null); };

  return <div className="priceai-calc">
    <div className="priceai-calc-tabs" role="tablist" aria-label="选择厂商">{vendors.map(item => <button key={item.key} type="button" role="tab" aria-selected={item.key === vendor.key} className={item.key === vendor.key ? "is-active" : undefined} onClick={() => setVendorKey(item.key)}>{item.label}</button>)}</div>

    <div className="priceai-calc-grid">
      <section className="priceai-calc-inputs" aria-label="用量">
        <label><span>按量调用的模型</span><select value={model.id} onChange={event => setModelId({ ...modelId, [vendor.key]: event.target.value })}>
          {vendor.models.map(item => <option key={item.id} value={item.id}>{item.name}（输入 ${item.input} / 输出 ${item.output}）</option>)}
        </select></label>
        <div className="priceai-calc-presets" role="group" aria-label="示例用量">{USAGE_PRESETS.map(item => <button key={item.key} type="button" aria-pressed={item.key === presetKey} className={item.key === presetKey ? "is-active" : undefined} onClick={() => { setPresetKey(item.key); setInput(String(item.inputMillions)); setOutput(String(item.outputMillions)); setCached(String(item.cachedShare * 100)); }}>{item.label}</button>)}</div>
        <p className="priceai-calc-assumption">{preset ? `示例：${preset.assumption}。` : "自定义用量。"}数字可以直接改成你账单上的用量。</p>
        <label><span>每月输入（百万 token，含缓存命中）</span><input type="number" inputMode="decimal" min="0" step="any" value={input} onChange={event => edit(setInput)(event.target.value)} /></label>
        <label><span>每月输出（百万 token）</span><input type="number" inputMode="decimal" min="0" step="any" value={output} onChange={event => edit(setOutput)(event.target.value)} /></label>
        <label><span>输入里命中缓存的比例（%）</span><input type="number" inputMode="decimal" min="0" max="100" step="any" value={cached} onChange={event => edit(setCached)(event.target.value)} /></label>
      </section>

      <section className="priceai-calc-result" aria-live="polite" aria-label="按量费用">
        <span>{vendor.apiLabel} 按量 API，每月约</span>
        <strong>{yuan(costCny)}</strong>
        <em>{dollars(costUsd)}，按 1 美元 ≈ ¥{usdCny.toFixed(2)} 折算</em>
        <dl>
          <div><dt>新输入 {fresh.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}M × ${model.input}</dt><dd>{dollars(fresh * model.input)}</dd></div>
          <div><dt>缓存输入 {cachedTokens.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}M × ${model.cachedInput}</dt><dd>{dollars(cachedTokens * model.cachedInput)}</dd></div>
          <div><dt>输出 {usage.outputMillions.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}M × ${model.output}</dt><dd>{dollars(usage.outputMillions * model.output)}</dd></div>
        </dl>
        <small>{model.name} 标准档单价，美元 / 百万 token。{model.availability ? `${model.availability}。` : ""}{model.surcharge ? `${model.surcharge}，这里没有计入。` : ""}<a href={vendor.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">官方价格页　↗</a></small>
      </section>
    </div>

    <div className="priceai-calc-table-wrap"><table className="priceai-calc-table">
      <thead><tr><th scope="col">{vendor.label} 订阅</th><th scope="col">美国标价 / 月</th><th scope="col">最低地区价 / 月</th><th scope="col">和按量 API 相比</th></tr></thead>
      <tbody>{vendor.plans.map((plan) => {
        const verdict = comparePlan(costCny, plan.usCny);
        const lowestVerdict = plan.lowest ? comparePlan(costCny, plan.lowest.cny) : null;
        return <tr key={plan.name}>
          <th scope="row"><a href={plan.href}>{plan.name}</a></th>
          <td data-label="美国标价 / 月"><b>≈ {yuan(plan.usCny)}</b><small>{plan.usLabel}{plan.usChannel ? ` · ${plan.usChannel}` : ""}</small></td>
          <td data-label="最低地区价 / 月">{plan.lowest ? <><b>≈ {yuan(plan.lowest.cny)}</b><small>{plan.lowest.region}{plan.lowest.channel ? ` · ${plan.lowest.channel}` : ""}</small></> : <small>与美国标价相同或暂无可比地区</small>}</td>
          <td className={`is-${verdict.cheaper}`}>
            <b>{verdict.cheaper === "api" ? `按量更省，每月少花 ${yuan(verdict.saving)}` : verdict.cheaper === "subscription" ? `订阅更省，每月少花 ${yuan(verdict.saving)}` : "两者基本持平"}</b>
            <small>{verdictNote(verdict.cheaper, verdict.breakEvenMultiple)}{lowestVerdict && lowestVerdict.cheaper !== verdict.cheaper ? `；按最低地区价算则${lowestVerdict.cheaper === "subscription" ? "订阅更省" : lowestVerdict.cheaper === "api" ? "仍是按量更省" : "基本持平"}` : ""}</small>
          </td>
        </tr>;
      })}</tbody>
    </table></div>
  </div>;
}
