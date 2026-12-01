import { createHash } from "node:crypto";
import { hostThrottle, type CollectorAdapter, type CollectorContext } from "@price-radar/collector-sdk";
import {
  rawOfferInputSchema,
  type CatalogPage,
  type ProbeResult,
  type RawOfferInput,
  type SnapshotValidation,
  type SourceIdentity,
} from "@price-radar/schema";

interface KamiEnvelope {
  code: number;
  msg?: string;
  data?: unknown;
  total?: number;
}

interface KamiItem {
  id: string;
  name: string;
  price: number | string;
  stock?: number;
  status?: number;
  categoryName?: string;
  raw: unknown;
}

/** The currency a storefront quotes its prices in, as its homepage declares it. */
export interface KamiCurrency {
  code: string;
  /** How many yuan the shop charges for one unit of `code`. */
  rate: string;
}

export interface KamiCollectorOptions {
  pageSize?: number;
  requestTimeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hashPayload(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function asEnvelope(value: unknown): KamiEnvelope {
  if (!isRecord(value) || typeof value.code !== "number") {
    throw new Error("invalid_kami_response");
  }
  return {
    code: value.code,
    ...(typeof value.msg === "string" ? { msg: value.msg } : {}),
    ...(value.data !== undefined ? { data: value.data } : {}),
    ...(typeof value.total === "number" ? { total: value.total } : {}),
  };
}

function asItem(value: unknown): KamiItem {
  if (
    !isRecord(value) ||
    (typeof value.id !== "number" && typeof value.id !== "string") ||
    typeof value.name !== "string" ||
    (typeof value.price !== "number" && typeof value.price !== "string")
  ) {
    throw new Error("invalid_kami_item");
  }
  const categoryName =
    isRecord(value.category) && typeof value.category.name === "string"
      ? value.category.name
      : undefined;
  return {
    id: String(value.id),
    name: value.name,
    price: value.price,
    ...(typeof value.stock === "number" ? { stock: value.stock } : {}),
    ...(typeof value.status === "number" ? { status: value.status } : {}),
    ...(categoryName ? { categoryName } : {}),
    raw: value,
  };
}

function titleFromHtml(html: string, fallback: string): string {
  const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  return match?.[1]?.replace(/\s+/g, " ").trim() || fallback;
}

const CNY: KamiCurrency = { code: "CNY", rate: "1" };

// Yuan per unit a shop may plausibly charge. A currency outside this table, or
// a rate outside its band, stops the crawl: a price we cannot convert must not
// be published as if it were yuan.
const PLAUSIBLE_RATES: Readonly<Record<string, readonly [number, number]>> = {
  USD: [5, 9],
};

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/**
 * Reads `setVar("CURRENCY", {...})` from a storefront homepage. The catalogue
 * API returns bare amounts in this currency and the storefront prints them
 * behind its symbol. Older storefronts declare nothing and always mean yuan,
 * so a missing declaration is `null`, not an error.
 */
export function declaredCurrency(html: string): KamiCurrency | null {
  const match = html.match(/setVar\(\s*["']CURRENCY["']\s*,\s*(\{[^{}]*\})\s*\)/);
  if (!match?.[1]) return null;
  let value: unknown;
  try {
    value = JSON.parse(match[1]);
  } catch {
    throw new Error("kami_currency_unreadable");
  }
  if (!isRecord(value) || typeof value.code !== "string") throw new Error("kami_currency_unreadable");
  const code = value.code.trim().toUpperCase();
  if (code === "CNY") return CNY;
  const rate = typeof value.rate === "number" ? String(value.rate) : typeof value.rate === "string" ? value.rate.trim() : "";
  const band = PLAUSIBLE_RATES[code];
  if (!band || !DECIMAL.test(rate) || Number(rate) < band[0] || Number(rate) > band[1]) {
    throw new Error(`kami_currency_unconvertible:${code.slice(0, 8)}:${rate.slice(0, 12) || "no_rate"}`);
  }
  return { code, rate };
}

/** `amount × rate` to the cent, half up, in integer arithmetic. */
export function toYuan(amount: string, rate: string): string {
  const a = DECIMAL.exec(amount);
  const r = DECIMAL.exec(rate);
  if (!a || !r) throw new Error("invalid_kami_item");
  const scale = (a[2]?.length ?? 0) + (r[2]?.length ?? 0);
  const product = BigInt(`${a[1]}${a[2] ?? ""}`) * BigInt(`${r[1]}${r[2] ?? ""}`);
  const cents = scale <= 2
    ? product * 10n ** BigInt(2 - scale)
    : (product + 10n ** BigInt(scale - 2) / 2n) / 10n ** BigInt(scale - 2);
  const digits = cents.toString().padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function currencyOf(raw: unknown): KamiCurrency {
  if (!isRecord(raw) || raw.__currency === undefined) return CNY;
  const tag = raw.__currency;
  if (!isRecord(tag) || typeof tag.code !== "string" || typeof tag.rate !== "string") {
    throw new Error("invalid_kami_item");
  }
  return { code: tag.code, rate: tag.rate };
}

export class KamiCollector implements CollectorAdapter {
  readonly kind = "kami";
  readonly #pageSize: number;
  readonly #requestTimeoutMs: number;
  readonly #currencies = new Map<string, KamiCurrency>();

  constructor(options: KamiCollectorOptions = {}) {
    this.#pageSize = options.pageSize ?? 10;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
  }

  async #get(url: URL, signal: AbortSignal): Promise<Response> {
    const response = await hostThrottle.run(url.hostname, () => fetch(url, {
      redirect: "error",
      headers: { accept: "application/json,text/html", "user-agent": "AIPriceRadar/0.1" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(this.#requestTimeoutMs)]),
    }), signal);
    if (response.status === 429 || response.status === 503) {
      const retryAfter = Number(response.headers.get("retry-after") ?? 0);
      hostThrottle.cooldown(url.hostname, retryAfter > 0 ? retryAfter * 1_000 : 30_000);
    }
    if (!response.ok) throw new Error(`kami_http_${response.status}`);
    return response;
  }

  async probe(sourceUrl: URL, signal: AbortSignal): Promise<ProbeResult> {
    try {
      const identity = await this.resolveSourceIdentity(sourceUrl, signal);
      return {
        supported: true,
        collectorKind: "kami",
        confidence: 0.96,
        identity,
        evidence: ["kami_category_endpoint", "/user/api/index/data"],
      };
    } catch (error) {
      return {
        supported: false,
        collectorKind: "kami",
        confidence: 0,
        evidence: [],
        reason: error instanceof Error ? error.message : "kami_probe_failed",
      };
    }
  }

  async resolveSourceIdentity(sourceUrl: URL, signal: AbortSignal): Promise<SourceIdentity> {
    const origin = sourceUrl.origin;
    const [categoryResponse, homepageResponse] = await Promise.all([
      this.#get(new URL("/user/api/index/data", origin), signal),
      this.#get(new URL("/", origin), signal),
    ]);
    const envelope = asEnvelope(await categoryResponse.json());
    if (envelope.code !== 200 || !Array.isArray(envelope.data)) {
      throw new Error("kami_category_endpoint_rejected");
    }
    const html = await homepageResponse.text();
    return {
      platformKind: "kami",
      platformMerchantId: sourceUrl.hostname.toLowerCase(),
      canonicalEntryUrl: new URL("/", origin).toString(),
      merchantName: titleFromHtml(html, sourceUrl.hostname),
    };
  }

  /**
   * The shop's currency for this crawl. Read once, with the first page, and
   * reused for the pages after it. An unreadable homepage fails the crawl
   * rather than letting prices through as yuan unchecked.
   */
  async #currency(origin: string, firstPage: boolean, signal: AbortSignal): Promise<KamiCurrency> {
    const known = this.#currencies.get(origin);
    if (known && !firstPage) return known;
    const html = await (await this.#get(new URL("/", origin), signal)).text();
    const declared = declaredCurrency(html);
    // A shop that priced in dollars an hour ago did not drop its declaration:
    // this is a challenge or error page standing in for the homepage.
    if (!declared && known && known.code !== "CNY") throw new Error("kami_currency_missing");
    const currency = declared ?? CNY;
    this.#currencies.set(origin, currency);
    return currency;
  }

  async fetchCatalog(
    source: SourceIdentity,
    context: CollectorContext,
    cursor?: string,
  ): Promise<CatalogPage> {
    const page = cursor ? Number(cursor) : 1;
    if (!Number.isInteger(page) || page < 1) throw new Error("invalid_kami_cursor");
    const origin = new URL(source.canonicalEntryUrl).origin;
    const url = new URL("/user/api/index/commodity", source.canonicalEntryUrl);
    url.searchParams.set("limit", String(this.#pageSize));
    url.searchParams.set("page", String(page));
    const [response, currency] = await Promise.all([
      this.#get(url, context.signal),
      this.#currency(origin, page === 1, context.signal),
    ]);
    const envelope = asEnvelope(await response.json());
    if (envelope.code !== 200 || !Array.isArray(envelope.data)) {
      throw new Error(`kami_catalog_rejected:${envelope.msg ?? "unknown"}`);
    }
    const declaredTotal = envelope.total ?? envelope.data.length;
    const totalPages = Math.max(1, Math.ceil(declaredTotal / this.#pageSize));
    return {
      // Yuan shops carry no currency tag, so their item hashes stay as they were.
      items: envelope.data.map((item) =>
        isRecord(item)
          ? { ...item, __origin: origin, ...(currency.code === "CNY" ? {} : { __currency: currency }) }
          : item,
      ),
      cursor: String(page),
      ...(page < totalPages ? { nextCursor: String(page + 1) } : {}),
      expectedTotal: declaredTotal,
      rawPayloadHash: hashPayload(envelope),
    };
  }

  validateSnapshot(pages: readonly CatalogPage[]): SnapshotValidation {
    const ids = new Set<string>();
    const issues: SnapshotValidation["issues"] = [];
    let parsedTotal = 0;
    let duplicateTotal = 0;
    for (const page of pages) {
      for (const input of page.items) {
        try {
          const item = asItem(input);
          parsedTotal += 1;
          if (ids.has(item.id)) duplicateTotal += 1;
          ids.add(item.id);
        } catch {
          issues.push({ code: "unparseable_item", message: "Kami item fields are invalid.", severity: "error" });
        }
      }
    }
    const declaredTotal = pages[0]?.expectedTotal ?? parsedTotal;
    if (declaredTotal !== parsedTotal) {
      issues.push({
        code: "upstream_hidden_items",
        message: `Kami declared ${declaredTotal} rows and exposed ${parsedTotal}; hidden rows are not purchasable.`,
        severity: "warning",
      });
    }
    if (duplicateTotal > 0) {
      issues.push({ code: "duplicate_item_ids", message: `${duplicateTotal} duplicate Kami item IDs.`, severity: "error" });
    }
    const completeSnapshot = issues.every((issue) => issue.severity !== "error");
    return {
      status: completeSnapshot ? "success" : parsedTotal > 0 ? "partial" : "failed",
      completeSnapshot,
      expectedTotal: parsedTotal,
      fetchedTotal: parsedTotal,
      parsedTotal,
      duplicateTotal,
      issues,
    };
  }

  normalizeItem(input: unknown, context: CollectorContext): RawOfferInput {
    const item = asItem(input);
    const quoted = String(item.price);
    const currency = currencyOf(item.raw);
    const foreign = currency.code !== "CNY";
    // Every price downstream is compared as yuan, so a foreign quote is
    // converted here at the shop's own rate and kept verbatim in the raw text.
    const price = foreign ? toYuan(quoted, currency.rate) : quoted;
    const stockState = item.status === 0 || item.stock === 0 ? "out_of_stock" : "in_stock";
    const origin = isRecord(item.raw) && typeof item.raw.__origin === "string"
      ? item.raw.__origin
      : "https://invalid.local";
    return rawOfferInputSchema.parse({
      sourceItemId: item.id,
      rawTitle: item.name,
      ...(item.categoryName ? { rawCategory: item.categoryName } : {}),
      rawPriceText: foreign ? `${currency.code} ${quoted} × ${currency.rate}` : quoted,
      price,
      currency: "CNY",
      ...(isRecord(item.raw)
        ? { rawStock: { stock: item.raw.stock, stock_state: item.raw.stock_state } }
        : {}),
      ...(item.stock !== undefined ? { stockCount: item.stock } : {}),
      stockState,
      productUrl: new URL(`/item/${item.id}`, origin).toString(),
      capturedAt: context.now.toISOString(),
      rawPayloadHash: hashPayload(item.raw),
    });
  }
}
