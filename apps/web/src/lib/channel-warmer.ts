import { warmCachedChannelCatalog } from "./catalog-read-cache";

const TICK_MS = 60_000;
const scope = globalThis as typeof globalThis & { priceRadarChannelWarmer?: ReturnType<typeof setInterval> };

/** Starts the background warmer once per server process. `CHANNEL_WARMER_ENABLED=false` turns it off. */
export function startChannelWarmer() {
  if (scope.priceRadarChannelWarmer || (process.env.CHANNEL_WARMER_ENABLED ?? "true").toLowerCase() === "false") return;
  const run = () => { void warmCachedChannelCatalog().catch(error => console.error("channel_read_model_warm_failed", error)); };
  scope.priceRadarChannelWarmer = setInterval(run, TICK_MS);
  scope.priceRadarChannelWarmer.unref?.();
  // Shortly after start, so the first visitor after a restart does not pay for the cold read.
  setTimeout(run, 3_000).unref?.();
}
