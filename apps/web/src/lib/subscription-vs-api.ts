import type { ApiModelPrice } from "./api-price-reference";

export interface MonthlyUsage {
  /** Million input tokens a month, cached ones included. */
  inputMillions: number;
  /** Million output tokens a month. */
  outputMillions: number;
  /** Share of the input served from the prompt cache, 0 to 1. */
  cachedShare: number;
}

export interface UsagePreset extends MonthlyUsage {
  key: string;
  label: string;
  /** What kind of month the numbers stand for. */
  assumption: string;
}

// Round illustrative months, not measurements: a reader's own bill replaces them. Agents resend
// the conversation and the files on every step, which is why their input dwarfs their output and
// why most of it is cache reads.
export const USAGE_PRESETS: readonly UsagePreset[] = [
  { key: "chat", label: "日常聊天", inputMillions: 2, outputMillions: 0.5, cachedShare: 0,
    assumption: "每天约 30 条消息，每条带上 2,000 token 左右的上下文，回复约 500 token" },
  { key: "coding", label: "日常编程", inputMillions: 60, outputMillions: 2, cachedShare: 0.8,
    assumption: "工作日用编程 Agent 一两个小时，反复读取同一批文件，八成输入命中缓存" },
  { key: "agent", label: "重度 Agent", inputMillions: 400, outputMillions: 12, cachedShare: 0.9,
    assumption: "全天挂着 Agent 跑长任务，九成输入命中缓存" },
];

const clamp = (value: number, low: number, high: number) => Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : low;

/** What a month of this usage costs on the pay-as-you-go API, in US dollars. */
export function apiMonthlyCost(model: Pick<ApiModelPrice, "input" | "cachedInput" | "output">, usage: MonthlyUsage): number {
  const input = clamp(usage.inputMillions, 0, 1e6);
  const output = clamp(usage.outputMillions, 0, 1e6);
  const cached = clamp(usage.cachedShare, 0, 1);
  return input * (1 - cached) * model.input + input * cached * model.cachedInput + output * model.output;
}

export interface PlanVerdict {
  cheaper: "api" | "subscription" | "even";
  /** How much the cheaper side saves a month, in the unit of the two prices. */
  saving: number;
  /** The usage multiple at which the API bill equals the plan; null when the API bill is zero. */
  breakEvenMultiple: number | null;
}

/** Compares a month's API bill with a plan's monthly price; both in the same currency. */
export function comparePlan(apiCost: number, planPrice: number): PlanVerdict {
  const saving = Math.abs(apiCost - planPrice);
  // Within one percent the two are the same price for any practical purpose.
  const even = saving <= Math.max(apiCost, planPrice) * 0.01;
  return {
    cheaper: even ? "even" : apiCost < planPrice ? "api" : "subscription",
    saving: even ? 0 : saving,
    breakEvenMultiple: apiCost > 0 ? planPrice / apiCost : null,
  };
}
