import type { Metadata } from "next";
import Form from "next/form";
import { searchPublicOffers } from "@/lib/public-catalog";
import { PublicOfferList } from "../public-offer-list";

// Internal search results should not be indexed: Bing gave /search 6.4K impressions/wk at 0.41% CTR,
// diluting overall CTR and competing with product and channel pages.
export const metadata: Metadata = {
  title: "搜索 AI 订阅商品与卡网商家 | PriceAI",
  description: "全站检索 ChatGPT、Claude、Gemini、Grok 及各类 AI 工具的卡网公开报价、原始商品名与收录商家，实时核验价格与库存。",
  robots: { index: false, follow: true },
};

export const dynamic = "force-dynamic";

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const offers = await searchPublicOffers(q, { stock: "available" });
  return <main><section className="listing-shell"><span className="section-kicker">全站搜索</span><h1>{q ? `“${q}” 的结果` : "搜索产品、原始标题或商家"}</h1><Form className="search" action="/search"><input name="q" defaultValue={q} placeholder="ChatGPT Plus、Claude Max、商家…" /><button type="submit">搜索</button></Form><div className="detail-heading"><span>{offers.length} 条可购买报价</span></div><PublicOfferList offers={offers} showProduct /></section></main>;
}
