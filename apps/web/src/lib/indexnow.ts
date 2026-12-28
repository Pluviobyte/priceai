/** Public IndexNow verification key served at `/${INDEXNOW_KEY}.txt`. */
export const INDEXNOW_KEY = "e7b4c9a2f1d84e63b0a5c8d2f4e91a37";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

export interface IndexNowPayload {
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
}

/**
 * Builds an IndexNow batch submission payload, keeping only absolute URLs matching
 * the target host and deduplicating them (capped at IndexNow's 10,000-URL limit).
 */
export function buildIndexNowPayload(origin: string, urls: readonly string[], key = INDEXNOW_KEY): IndexNowPayload {
  const base = new URL(origin);
  const host = base.host;
  const seen = new Set<string>();
  const urlList: string[] = [];
  for (const entry of urls) {
    let parsed: URL;
    try {
      parsed = entry.startsWith("/") ? new URL(entry, base.origin) : new URL(entry);
    } catch {
      continue;
    }
    if (parsed.host !== host || !["http:", "https:"].includes(parsed.protocol)) continue;
    const normalized = parsed.toString();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    urlList.push(normalized);
    if (urlList.length >= 10_000) break;
  }
  return {
    host,
    key,
    keyLocation: `${base.origin}/${key}.txt`,
    urlList,
  };
}
