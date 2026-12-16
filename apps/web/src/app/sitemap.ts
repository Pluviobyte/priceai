import type { MetadataRoute } from "next";
import { API_SECTIONS_ENABLED, isApiSectionPath, SPONSORS_ENABLED } from "@/lib/site-features";
import { query } from "@/lib/database";
import { siteOrigin } from "@/lib/site-origin";
import { OFFICIAL_SUBSCRIPTION_PLAN_CATALOG } from "@price-radar/price-channels/subscription-catalog";
import { getCachedOfficialSubscriptionPrices } from "@/lib/public-pricing";
import { officialPriceHref } from "@/lib/official-subscription-links";
import { isIndexableLanding, landingPath } from "@/lib/delivery-landing";
import { getDeliveryLandingStats } from "@/lib/delivery-landing-data";
import { getIndexableMerchants } from "@/lib/indexable-merchants";
import { BRAND_HUBS, brandHubPath } from "@/lib/brand-hub";
import { sitemapStaticPaths, staticLastModified } from "@/lib/sitemap-lastmod";

// Product and merchant URLs come from the database, which the image build cannot reach; prerendered,
// the query failed silently and the sitemap shipped without them.
export const dynamic = "force-dynamic";

interface SitemapRow { slug: string; updated_at: Date }

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteOrigin();
  // Each read fails on its own: a slow merchant read must not take the product pages out of the
  // sitemap. Static routes remain without a database.
  const [products, merchants, officialPrices, landings, publication] = await Promise.all([
    query<SitemapRow>("select slug,updated_at from canonical_products where status='active'").catch(() => []),
    // Merchants with no published offer are left out; if that filter fails, every active merchant is listed.
    getIndexableMerchants()
      .catch(() => query<SitemapRow>("select slug,updated_at from merchants where status='active'"))
      .catch(() => []),
    getCachedOfficialSubscriptionPrices().catch(() => []),
    getDeliveryLandingStats().then(stats => [...stats.values()]).catch(() => []),
    // Touched on every publication, including one that found nothing changed: the prices on the
    // page were checked again at that moment.
    query<{ updated_at: Date }>("select updated_at from publication_channels where channel='card_prices'").catch(() => []),
  ]);
  const published = publication[0]?.updated_at ? new Date(publication[0].updated_at) : null;
  // One URL per official plan that has prices to show, in the form its canonical declares.
  const officialPlans = OFFICIAL_SUBSCRIPTION_PLAN_CATALOG.flatMap((plan) => {
    const verified = officialPrices.filter((row) => row.vendor.toLowerCase() === plan.vendor && row.planCode === plan.planCode)
      .map((row) => new Date(row.verifiedAt).getTime()).filter(Number.isFinite);
    return verified.length ? [{ path: officialPriceHref(plan), lastModified: new Date(Math.max(...verified)) }] : [];
  });
  const officialVerified = officialPlans.length ? new Date(Math.max(...officialPlans.map((plan) => plan.lastModified.getTime()))) : null;
  const sources = { published, officialVerified };
  const lastModified = (date: Date | undefined) => (date ? { lastModified: date } : {});
  // A product page lists live offers, so it changes with the publication, not only when the product record does.
  const productModified = (updatedAt: Date) => published && published > new Date(updatedAt) ? published : updatedAt;
  const staticPaths = sitemapStaticPaths();
  if (SPONSORS_ENABLED) staticPaths.push("/sponsors");
  return [...staticPaths.filter((path) => API_SECTIONS_ENABLED || !isApiSectionPath(path)).map((path) => ({ url: `${base}${path}`, ...lastModified(staticLastModified(path, sources)), changeFrequency: "daily" as const, priority: path === "" ? 1 : 0.7 })), ...Object.values(BRAND_HUBS).map((hub) => ({ url: `${base}${brandHubPath(hub)}`, ...lastModified(published ?? undefined), changeFrequency: "hourly" as const, priority: 0.9 })), ...products.map((item) => ({ url: `${base}/products/${item.slug}`, lastModified: productModified(item.updated_at), changeFrequency: "hourly" as const, priority: 0.9 })), ...landings.filter(isIndexableLanding).map((item) => ({ url: `${base}${landingPath(item.slug, item.key)}`, ...(item.latest ? { lastModified: item.latest } : {}), changeFrequency: "hourly" as const, priority: 0.8 })), ...officialPlans.map((item) => ({ url: `${base}${item.path}`, lastModified: item.lastModified, changeFrequency: "daily" as const, priority: 0.8 })), ...merchants.map((item) => ({ url: `${base}/merchants/${item.slug}`, lastModified: item.updated_at, changeFrequency: "daily" as const, priority: 0.6 }))];
}
