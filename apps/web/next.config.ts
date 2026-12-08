import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Cloudflare compresses every response at the edge. Compressing here as well cost CPU on a
  // half-core container and filled the log with MaxListenersExceededWarning on large pages.
  compress: false,
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  transpilePackages: [
    "@price-radar/classifier",
    "@price-radar/database",
    "@price-radar/price-channels",
    "@price-radar/ranking",
    "@price-radar/schema",
  ],
  experimental: {
    typedEnv: true,
  },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
      ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
    ] }];
  },
};

export default nextConfig;
