import type { Metadata } from "next";
import Link from "next/link";

// Title and description come from the root layout; only the canonical is set here.
export const metadata: Metadata = {
  alternates: { canonical: "/submit" },
  title: "提交卡网店铺或公开报价来源 | PriceAI",
  description: "向 PriceAI 推荐或提交新的 AI 订阅发卡网与公开渠道来源，系统将自动进行安全预检、结构识别与限量试采后纳入收录审核。",
};

export const dynamic = "force-dynamic";

const errorMessages: Record<string, string> = {
  invalid: "请检查网址和填写内容。仅接受公开的 HTTP/HTTPS 店铺地址。",
  rate: "提交过于频繁，请一小时后再试。",
};

export default async function SubmitPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <main>

      <section className="form-shell">
        <div className="form-intro">
          <span className="section-kicker">渠道收录</span>
          <h1>提交公开店铺</h1>
          <p>提交后会先做 URL 安全检查、系统识别和小规模试采集，再由运营人员确认。候选店铺不会自动进入公开比价。</p>
        </div>
        <nav className="submission-paths" aria-label="提交类型">
          <span className="active"><b>新增店铺</b><small>提交公开网址进入预检</small></span>
          <Link href="/channels"><b>纠错或举报</b><small>先找到商家，再提交问题</small></Link>
          <Link href="/merchant-feed"><b>商家直连</b><small>用稳定 Feed 提高时效</small></Link>
        </nav>
        {error ? <div className="form-error">{errorMessages[error] ?? errorMessages.invalid}</div> : null}
        <form className="public-form" action="/api/submissions" method="post">
          <label>店铺网址<input type="url" name="url" maxLength={2048} placeholder="https://example.com/shop" required /></label>
          <label>店铺名称<input name="name" maxLength={120} placeholder="选填" /></label>
          <label>主营商品<textarea name="primaryProducts" maxLength={500} placeholder="例如 ChatGPT Plus、Claude Pro" /></label>
          <label>联系方式<input name="contact" maxLength={200} placeholder="选填，仅用于核对，不公开展示" /></label>
          <label>备注<textarea name="notes" maxLength={2000} placeholder="Feed 地址、商品特点或需要说明的情况" /></label>
          <label className="honeypot" aria-hidden="true">网站<input name="website" tabIndex={-1} autoComplete="off" /></label>
          <button type="submit">提交并开始预检</button>
        </form>
        <p className="privacy-note">我们只保存处理投稿所需的信息；提交网址不会绕过登录、验证码或站点防护。</p>
        <p className="privacy-note">已有稳定 JSON API？<a href="/merchant-feed"> 申请商家直连 Feed →</a></p>
      </section>
    </main>
  );
}
