// The public origin every absolute URL (canonical, sitemap, robots, structured data) is built on.
// Pages prerendered during `next build` read it at build time, where the production image is built
// without PUBLIC_BASE_URL; falling back to localhost there shipped `http://localhost:3000` canonicals
// on every /docs page. A production build therefore falls back to the production domain instead.
export const PRODUCTION_ORIGIN = "https://priceai.io";

export function siteOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.PUBLIC_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const deployment = env.VERCEL_PROJECT_PRODUCTION_URL ?? env.VERCEL_URL;
  if (deployment) return `https://${deployment}`;
  return env.NODE_ENV === "production" ? PRODUCTION_ORIGIN : "http://localhost:3000";
}

