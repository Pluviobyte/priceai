import { mergeFeedItems, officialChangeItem, priceDropItem, renderRss } from "@/lib/change-feed";
import { getOfficialPriceChanges } from "@/lib/official-price-changes";
import { getPriceDrops } from "@/lib/price-drops";
import { getProductIdentity } from "@/lib/public-catalog";
import { siteOrigin } from "@/lib/site-origin";

export const dynamic = "force-dynamic";

const OFFICIAL_FEED_DAYS = 30;
const FEED_LIMIT = 100;

/**
 * The price-change feed. Without parameters: large drops across the market plus official list
 * price changes. With `?product=<slug>`: every notable drop of that one product.
 */
export async function GET(request: Request) {
  const origin = siteOrigin();
  const slug = new URL(request.url).searchParams.get("product")?.trim() ?? "";
  if (slug && !/^[a-z0-9-]{2,100}$/.test(slug)) return new Response("unknown product", { status: 404 });
  const product = slug ? await getProductIdentity(slug) : null;
  if (slug && !product) return new Response("unknown product", { status: 404 });

  // Either half may fail on its own; the feed then carries the other rather than an error,
  // which a reader would show as a broken subscription.
  const [drops, official] = await Promise.all([
    getPriceDrops(product?.slug).catch((error: unknown) => { console.error("change_feed_drops_failed", error); return null; }),
    product ? Promise.resolve([]) : getOfficialPriceChanges().catch((error: unknown) => { console.error("change_feed_official_failed", error); return null; }),
  ]);
  if (drops === null && official === null) return new Response("feed temporarily unavailable", { status: 503, headers: { "retry-after": "300" } });

  const since = Date.now() - OFFICIAL_FEED_DAYS * 86_400_000;
  const items = mergeFeedItems([
    (drops ?? []).map(drop => priceDropItem(drop, origin)),
    (official ?? []).filter(change => change.observedAt.getTime() >= since).map(change => officialChangeItem(change, origin)),
  ], FEED_LIMIT);
  const selfLink = `${origin}/changes/rss.xml${product ? `?product=${encodeURIComponent(product.slug)}` : ""}`;
  const body = renderRss(product
    ? {
        title: `${product.name} 降价提醒 | PriceAI`,
        link: `${origin}/products/${encodeURIComponent(product.slug)}`,
        selfLink,
        description: `${product.name} 的有货报价在最近 7 天内降价 10% 以上时出现在这里。价格与库存以原店铺为准。`,
        items,
      }
    : {
        title: "PriceAI 价格异动",
        link: `${origin}/changes`,
        selfLink,
        description: "AI 订阅卡网报价的大幅降价（有货、降幅 20% 以上），以及官方订阅在各地区的标价变化。PriceAI 不销售、不代收款，价格以原站为准。",
        items,
      });
  return new Response(body, {
    headers: {
      "content-type": "application/rss+xml; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300, stale-while-revalidate=600",
    },
  });
}
