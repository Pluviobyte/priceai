"use client";

import { useState, type FormEvent } from "react";

const ERRORS: Record<string, string> = {
  alert_rate_limited: "这个邮箱一小时内创建的提醒太多了，请稍后再试。",
  invalid_target_price: "请填写一个大于 0 的目标价。",
  invalid_alert: "请检查邮箱和目标价是否填写正确。",
  alert_product_not_found: "没有找到这个商品。",
  alerts_disabled: "邮件提醒暂未开放。",
};

/** Asks for a mail when the product's lowest in-stock price reaches a target, or when it is back in stock. */
export function AlertForm({ productSlug, productName }: { productSlug: string; productName: string }) {
  const [type, setType] = useState<"price_drop" | "restock">("price_drop");
  const [state, setState] = useState<{ status: "idle" | "sending" | "sent" | "failed"; message?: string }>({ status: "idle" });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setState({ status: "sending" });
    try {
      const response = await fetch("/api/alerts", { method: "POST", body: data, headers: { accept: "application/json" } });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(ERRORS[body.error ?? ""] ?? "提醒创建失败，请稍后再试。");
      setState({ status: "sent", message: `确认邮件已发往 ${String(data.get("email"))}，点击邮件里的链接后提醒才会生效。` });
    } catch (error) {
      setState({ status: "failed", message: error instanceof Error ? error.message : "提醒创建失败，请稍后再试。" });
    }
  };

  if (state.status === "sent") return <p className="priceai-alert-done" role="status">{state.message}</p>;
  return <form className="priceai-alert-form" onSubmit={submit}>
    <input type="hidden" name="productSlug" value={productSlug} />
    <label><span>提醒条件</span><select name="alertType" value={type} onChange={event => setType(event.target.value === "restock" ? "restock" : "price_drop")}>
      <option value="price_drop">最低有货价降到目标价</option>
      <option value="restock">从无货变为有货</option>
    </select></label>
    {type === "price_drop" ? <label><span>目标价（元）</span><input name="targetPrice" type="number" inputMode="decimal" min="0.01" step="0.01" required placeholder="例如 99" /></label> : null}
    <label><span>交付方式</span><select name="mode" defaultValue="">
      <option value="">不限</option>
      <option value="recharge">自己账号代充</option>
      <option value="finished_account">成品账号</option>
      <option value="redeem_code">兑换码 / 卡密</option>
      <option value="team_seat">团队席位</option>
    </select></label>
    <label><span>邮箱</span><input name="email" type="email" required autoComplete="email" placeholder="you@example.com" /></label>
    {/* Left empty by people; filled by form bots, which the endpoint then rejects. */}
    <input className="priceai-alert-trap" name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" />
    <button type="submit" disabled={state.status === "sending"}>{state.status === "sending" ? "正在提交…" : "开启提醒"}</button>
    <small>{productName} 满足条件时发一封邮件，每封邮件都带取消链接。邮箱只用于这条提醒。</small>
    {state.status === "failed" ? <small role="alert" className="is-error">{state.message}</small> : null}
  </form>;
}
