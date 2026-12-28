#!/usr/bin/env node
/**
 * Submits priority URLs (or CLI-supplied URLs) to IndexNow (Bing, Yandex, Naver, Seznam).
 * Usage:
 *   node scripts/indexnow-submit.mjs                    # submits default priority pages
 *   node scripts/indexnow-submit.mjs /brands/google /brands/anthropic
 */
const ORIGIN = (process.env.PUBLIC_BASE_URL ?? "https://priceai.io").replace(/\/+$/, "");
const KEY = process.env.INDEXNOW_KEY ?? "e7b4c9a2f1d84e63b0a5c8d2f4e91a37";
const ENDPOINT = "https://api.indexnow.org/indexnow";

const DEFAULT_PATHS = [
  "/",
  "/channels",
  "/official-prices",
  "/official-prices/regions",
  "/brands/openai",
  "/brands/google",
  "/brands/anthropic",
  "/products/chatgpt-plus",
  "/products/chatgpt-plus/recharge",
  "/products/chatgpt-plus/account",
  "/products/chatgpt-pro-5x",
  "/products/chatgpt-pro-20x",
  "/products/claude-pro",
  "/products/claude-max-5x",
  "/products/claude-max-20x",
  "/products/gemini-pro",
  "/products/gemini-pro/recharge",
  "/products/gemini-pro/account",
  "/products/google-ai-ultra-5x",
  "/products/google-ai-ultra",
  "/products/supergrok",
  "/guides",
  "/guides/chatgpt-subscription-options",
  "/guides/are-ai-subscription-card-shops-reliable",
  "/calculator",
];

const rawInputs = process.argv.slice(2);
const base = new URL(ORIGIN);
const urlList = [...new Set(
  (rawInputs.length ? rawInputs : DEFAULT_PATHS).map((item) =>
    item.startsWith("/") ? new URL(item, base.origin).toString() : new URL(item).toString(),
  ),
)].filter((url) => new URL(url).host === base.host);

const payload = {
  host: base.host,
  key: KEY,
  keyLocation: `${base.origin}/${KEY}.txt`,
  urlList,
};

const response = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify(payload),
});

const text = await response.text();
console.log(JSON.stringify({ status: response.status, submitted: urlList.length, host: base.host, body: text.slice(0, 200) }));
if (response.status < 200 || response.status >= 300) process.exit(1);
