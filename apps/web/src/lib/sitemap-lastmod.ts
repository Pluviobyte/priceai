import { guides } from "../app/guides/guide-content";
import { docsArticles } from "./docs-content";

// lastmod has to say when a page last changed in substance, or search engines stop trusting it.
// Price pages change with every publication, so they carry its time. Pages written by hand carry
// the day their text last changed; a page missing from both lists goes out without a lastmod
// rather than with a guess.

/** The fixed pages the sitemap lists. /subscriptions renders /channels and declares it canonical, so only /channels is listed. */
export function sitemapStaticPaths(): string[] {
  return ["", "/search", "/changes", "/calculator", "/channels", "/official-prices", "/official-prices/regions", "/official-api", "/api-transit", "/api-transit/models", "/api-transit/detector", "/methodology", "/status", "/submit", "/merchant-feed", "/guides", "/guides/why-ai-subscription-prices-differ", "/guides/ai-subscription-region-price-risks", "/guides/how-to-subscribe-ai-officially", "/guides/apple-id-ai-subscription", "/guides/google-play-ai-subscription", "/guides/visa-card-for-ai-subscription", "/guides/ai-subscription-gift-card", "/guides/are-ai-subscription-card-shops-reliable", "/guides/chatgpt-subscription-options", "/guides/api-transit", "/guides/self-host-api-transit", "/account-safety", "/contact", "/docs", ...docsArticles.map((article) => `/docs/${article.slug}`), "/commercial", "/support", "/wholesale"];
}

/** Pages that render the live card-shop publication. */
export const LIVE_PATHS: ReadonlySet<string> = new Set(["", "/search", "/changes", "/channels", "/status", "/api-transit", "/api-transit/models"]);

/** Pages that render the verified official prices. */
export const OFFICIAL_PATHS: ReadonlySet<string> = new Set(["/official-prices", "/official-prices/regions"]);

/**
 * Hand-written pages and the day their text last changed (read from git on 2026-12-16).
 * Change the date when you change the page.
 */
export const PAGE_UPDATED: Readonly<Record<string, string>> = {
  "/calculator": "2026-12-16",
  "/official-api": "2026-11-30",
  "/api-transit/detector": "2026-11-30",
  "/methodology": "2026-11-30",
  "/submit": "2026-11-30",
  "/merchant-feed": "2026-11-30",
  "/account-safety": "2026-12-15",
  "/contact": "2026-11-30",
  "/commercial": "2026-11-30",
  "/support": "2026-12-01",
  "/wholesale": "2026-11-30",
  "/sponsors": "2026-10-26",
};

/** A YYYY-MM-DD day as midnight in China, where the pages are written. */
function day(value: string): Date {
  return new Date(`${value}T00:00:00+08:00`);
}

function latest(values: string[]): Date | undefined {
  const sorted = values.filter(Boolean).sort();
  const last = sorted[sorted.length - 1];
  return last ? day(last) : undefined;
}

export interface LastModifiedSources {
  /** When the card-shop publication last moved; null when the database could not be read. */
  published: Date | null;
  /** The newest verification among official prices; null when none could be read. */
  officialVerified: Date | null;
}

/** The lastmod for a fixed sitemap path, or undefined when nothing honest can be said. */
export function staticLastModified(path: string, sources: LastModifiedSources): Date | undefined {
  if (LIVE_PATHS.has(path)) return sources.published ?? undefined;
  if (OFFICIAL_PATHS.has(path)) return sources.officialVerified ?? undefined;
  if (path === "/guides") return latest(Object.values(guides).map((guide) => guide.updatedAt));
  if (path === "/docs") return latest(docsArticles.map((article) => article.updatedAt));
  const guide = path.startsWith("/guides/") ? guides[path.slice("/guides/".length)] : undefined;
  if (guide) return day(guide.updatedAt);
  const article = path.startsWith("/docs/") ? docsArticles.find((item) => `/docs/${item.slug}` === path) : undefined;
  if (article) return day(article.updatedAt);
  const updated = PAGE_UPDATED[path];
  return updated ? day(updated) : undefined;
}
