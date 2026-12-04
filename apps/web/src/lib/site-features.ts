/** Set to true when confirmed sponsors are ready, then rebuild/redeploy. */
export const SPONSORS_ENABLED: boolean = false;

/** Temporarily hide the official API sponsor slot without removing its markup. */
export const OFFICIAL_API_SPONSOR_ENABLED: boolean = false;

/** Temporarily hide the home purchase-path section without removing its content. */
export const PURCHASE_PATHS_ENABLED: boolean = false;

/** Temporarily hide official and transit API entry points; keep pages available for restoration. */
export const API_SECTIONS_ENABLED: boolean = false;

export function isApiSectionPath(path: string): boolean {
  return /^\/(?:official-api|api-transit)(?:[/?#]|$)/.test(path);
}

/**
 * Price alerts are confirmed and delivered by email. Until a sending service is configured the
 * form stays hidden and the endpoint refuses new alerts: a reader who signs up must get the
 * confirmation mail. Read at request time so it can be switched on without a rebuild.
 */
export function priceAlertsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PRICE_ALERTS_ENABLED === "true";
}
