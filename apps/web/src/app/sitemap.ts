import type { MetadataRoute } from "next";
import { API_SECTIONS_ENABLED, isApiSectionPath, SPONSORS_ENABLED } from "@/lib/site-features";
import { query } from "@/lib/database";
import { docsArticles } from "@/lib/docs-content";
import { siteOrigin } from "@/lib/site-origin";
import { getIndexableMerchants } from "@/lib/indexable-merchants";

// Product and merchant URLs come from the database, which the image build cannot reach; prerendered,
// the query failed silently and the sitemap shipped without them.
export const dynamic = "force-dynamic";

interface SitemapRow { slug: string; updated_at: Date }

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteOrigin();
  // Each read fails on its own: a slow merchant filter must not take the product pages out of the
  // sitemap, and it falls back to every active merchant. Static routes remain without a database.
  const [products, merchants] = await Promise.all([
    query<SitemapRow>("select slug,updated_at from canonical_products where status='active'").catch(() => []),
    getIndexableMerchants()
      .catch(() => query<SitemapRow>("select slug,updated_at from merchants where status='active'"))
      .catch(() => []),
  ]);
  // /subscriptions renders the /channels page and declares it canonical, so only /channels is listed.
  const staticPaths = ["", "/search", "/changes", "/channels", "/official-prices", "/official-prices/regions", "/official-api", "/api-transit", "/api-transit/models", "/api-transit/detector", "/methodology", "/status", "/submit", "/merchant-feed", "/guides", "/guides/why-ai-subscription-prices-differ", "/guides/ai-subscription-region-price-risks", "/guides/how-to-subscribe-ai-officially", "/guides/apple-id-ai-subscription", "/guides/google-play-ai-subscription", "/guides/visa-card-for-ai-subscription", "/guides/ai-subscription-gift-card", "/guides/are-ai-subscription-card-shops-reliable", "/guides/chatgpt-subscription-options", "/guides/api-transit", "/guides/self-host-api-transit", "/account-safety", "/contact", "/docs", ...docsArticles.map((article) => `/docs/${article.slug}`), "/commercial", "/support", "/wholesale"];
  if (SPONSORS_ENABLED) staticPaths.push("/sponsors");
  return [...staticPaths.filter((path) => API_SECTIONS_ENABLED || !isApiSectionPath(path)).map((path) => ({ url: `${base}${path}`, changeFrequency: "daily" as const, priority: path === "" ? 1 : 0.7 })), ...products.map((item) => ({ url: `${base}/products/${item.slug}`, lastModified: item.updated_at, changeFrequency: "hourly" as const, priority: 0.9 })), ...merchants.map((item) => ({ url: `${base}/merchants/${item.slug}`, lastModified: item.updated_at, changeFrequency: "daily" as const, priority: 0.6 }))];
}
