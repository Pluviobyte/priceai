import { robotsText } from "@/lib/robots";
import { siteOrigin } from "@/lib/site-origin";

// Read the production origin at runtime, as the sitemap route does.
export const dynamic = "force-dynamic";

export function GET(): Response {
  const base = siteOrigin();
  return new Response(robotsText(base), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
