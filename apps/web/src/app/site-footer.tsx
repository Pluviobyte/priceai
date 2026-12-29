import Link from "next/link";
import { SPONSORS_ENABLED } from "@/lib/site-features";

const QUICK_LINKS = [
  ["/brands/openai", "ChatGPT 会员价格"],
  ["/brands/google", "Gemini 会员价格"],
  ["/brands/anthropic", "Claude 会员价格"],
  ["/brands/xai", "Grok 会员价格"],
  ["/products/chatgpt-plus/recharge", "ChatGPT Plus 代充"],
  ["/products/chatgpt-plus/account", "ChatGPT Plus 成品号"],
  ["/products/chatgpt-go/recharge", "ChatGPT Go 代充"],
  ["/products/claude-pro/recharge", "Claude 代充"],
  ["/products/gemini-pro/recharge", "Gemini Pro 代充"],
  ["/products/supergrok/recharge", "Grok 代充"],
  ["/products/codex-credits/recharge", "Codex 充值"],
  ["/products/chatgpt-team/account", "ChatGPT Team 成品号"],
] as const;

export function SiteFooter() {
  return (
    <footer className="priceai-footer">
      <nav className="priceai-footer-actions" aria-label="返回首页核心内容">
        <Link className="priceai-footer-button primary" href="/#channels">先选购买路径　<span aria-hidden="true">↑</span></Link>
        <Link className="priceai-footer-button" href="/#baseline">直接看全网底价　<span aria-hidden="true">↑</span></Link>
      </nav>
      <nav className="priceai-footer-links" aria-label="热门价格与品牌汇总">
        {QUICK_LINKS.map(([href, label]) => (
          <Link key={href} href={href}>{label}</Link>
        ))}
      </nav>
      <div className="priceai-footer-meta">
        <div className="priceai-footer-signature">
          <span className="priceai-footer-wordmark">Price<span>AI</span></span>
          <p className="priceai-footer-disclaimer">中立比价，不参与交易</p>
        </div>
        {SPONSORS_ENABLED && <Link href="/sponsors">赞助商与合作</Link>}
      </div>
    </footer>
  );
}
