import { createAsyncCache, createStaleWhileRevalidate, type AsyncCache, type StaleWhileRevalidate } from "./async-cache";
import type { ChannelFilters } from "./channel-filters";
import type { ChannelCatalog } from "./channel-catalog";
import { buildChannelCatalog, loadChannelReadModel, type ChannelReadModel } from "./channel-read-model";
import { getPublicationPointer, publicationCacheKey } from "./publication-state";

const globalForCatalogCache = globalThis as typeof globalThis & {
  priceRadarChannelCache?: ReturnType<typeof createAsyncCache<string, ChannelCatalog>>;
  priceRadarChannelReadModelCache?: ReturnType<typeof createAsyncCache<string, ChannelReadModel>>;
  priceRadarChannelReadModelStale?: StaleWhileRevalidate<string, ChannelReadModel>;
};
// Both caches include the live refresh revision as well as the snapshot pointer.
// Views are built in memory from the model; the model is the database read worth sharing.
const channelCache = globalForCatalogCache.priceRadarChannelCache
  ?? createAsyncCache<string, ChannelCatalog>({ ttlMs: 5 * 60_000, maxEntries: 128, maxPending: 16 });
globalForCatalogCache.priceRadarChannelCache = channelCache;
const readModelCache = globalForCatalogCache.priceRadarChannelReadModelCache
  ?? createAsyncCache<string, ChannelReadModel>({ ttlMs: 10 * 60_000, maxEntries: 2, maxPending: 2 });
globalForCatalogCache.priceRadarChannelReadModelCache = readModelCache;
// The live revision moves every few minutes. The warmer below loads a model at most every
// WARM_INTERVAL_MS, so a model loaded within maxStaleMs always exists and no visitor waits for one.
const readModelStale = globalForCatalogCache.priceRadarChannelReadModelStale ?? createStaleWhileRevalidate(readModelCache, {
  maxStaleMs: 20 * 60_000,
  onBackgroundError: error => console.error("channel_read_model_refresh_failed", error),
});
globalForCatalogCache.priceRadarChannelReadModelStale = readModelStale;

export function filterKey(filters: ChannelFilters) {
  const { layout: _layout, ...queryFilters } = filters;
  return JSON.stringify(queryFilters, Object.keys(queryFilters).sort());
}

export interface CatalogReadDependencies {
  getPointer(): Promise<{ generation_id: string | null; refreshed_at?: Date | string | null } | null>;
  loadModel(generationId: string | null): Promise<ChannelReadModel>;
  modelCache: AsyncCache<string, ChannelReadModel>;
  resultCache: AsyncCache<string, ChannelCatalog>;
  /** Wraps `modelCache`: answers a new publication with the previous model while it loads. */
  modelStaleFor?: StaleWhileRevalidate<string, ChannelReadModel>;
}

/** A publication-scoped, lazy read model. One query builds each requested view. */
export async function readCachedChannelCatalog(filters: ChannelFilters, dependencies: CatalogReadDependencies): Promise<ChannelCatalog> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const pointer = await dependencies.getPointer();
    const generationId = pointer?.generation_id ?? "none";
    const cacheKey = publicationCacheKey(pointer);
    const load = async () => ({ ...await dependencies.loadModel(generationId === "none" ? null : generationId), revisionKey: cacheKey });
    let model: ChannelReadModel;
    if (dependencies.modelStaleFor) {
      const result = await dependencies.modelStaleFor.get(cacheKey, load);
      if (result.stale) {
        // The previous publication's complete model, knowingly one publication behind.
        const previous = result.value;
        return dependencies.resultCache.get(`${previous.revisionKey ?? previous.generationId ?? "none"}:${filterKey(filters)}`, async () => buildChannelCatalog(previous, filters));
      }
      model = result.value;
    } else {
      model = await dependencies.modelCache.get(cacheKey, load);
    }
    if ((model.generationId ?? "none") !== generationId) continue;
    if (publicationCacheKey(await dependencies.getPointer()) !== cacheKey) continue;
    return dependencies.resultCache.get(`${cacheKey}:${filterKey(filters)}`, async () => buildChannelCatalog(model, filters));
  }
  throw new Error("publication_changed_during_catalog_read");
}

export function getCachedChannelCatalog(filters: ChannelFilters): Promise<ChannelCatalog> {
  return readCachedChannelCatalog(filters, {
    getPointer: getPublicationPointer,
    loadModel: generationId => loadChannelReadModel(generationId),
    modelCache: readModelCache,
    resultCache: channelCache,
    modelStaleFor: readModelStale,
  });
}

export const WARM_INTERVAL_MS = 5 * 60_000;

export interface ChannelWarmDependencies {
  getPointer: CatalogReadDependencies["getPointer"];
  loadModel: CatalogReadDependencies["loadModel"];
  modelCache: AsyncCache<string, ChannelReadModel>;
  modelStaleFor: StaleWhileRevalidate<string, ChannelReadModel>;
  now?: () => number;
}

/** When the last warm load started; shared across bundles like the caches. */
const warmState = (globalThis as typeof globalThis & { priceRadarChannelWarmState?: { startedAt: number } });
warmState.priceRadarChannelWarmState ??= { startedAt: 0 };

/**
 * Loads the current publication's read model before a visitor asks for it. Without this, the
 * first visitor after a quiet spell waited three to four seconds (fourteen or more after a
 * restart) for the model to be read. Spaced by WARM_INTERVAL_MS: the revision moves every
 * few minutes, and reloading for each one would read the whole catalogue hundreds of times a day.
 */
export async function warmChannelReadModel(dependencies: ChannelWarmDependencies, state = warmState.priceRadarChannelWarmState!): Promise<"cached" | "spaced" | "loaded"> {
  const now = dependencies.now ?? Date.now;
  if (state.startedAt && now() - state.startedAt < WARM_INTERVAL_MS) return "spaced";
  const pointer = await dependencies.getPointer();
  const cacheKey = publicationCacheKey(pointer);
  if (dependencies.modelCache.peek(cacheKey) !== undefined) return "cached";
  const generationId = pointer?.generation_id ?? null;
  const started = now();
  state.startedAt = started;
  try {
    await dependencies.modelCache.get(cacheKey, async () => ({ ...await dependencies.loadModel(generationId), revisionKey: cacheKey }));
    // Through the stale wrapper as well, so it remembers this model as the one to answer the next revision with.
    await dependencies.modelStaleFor.get(cacheKey, async () => { throw new Error("warm_model_missing"); });
    return "loaded";
  } catch (error) {
    // A failed load does not hold the next attempt back.
    if (state.startedAt === started) state.startedAt = 0;
    throw error;
  }
}

export function warmCachedChannelCatalog() {
  return warmChannelReadModel({ getPointer: getPublicationPointer, loadModel: generationId => loadChannelReadModel(generationId), modelCache: readModelCache, modelStaleFor: readModelStale });
}

export function getChannelCacheStats() { return channelCache.stats(); }
export function getChannelReadModelCacheStats() { return { ...readModelCache.stats(), ...readModelStale.stats() }; }
