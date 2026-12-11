export const MAX_PAGES = 10;
export const PAGE_SIZE = 20;
export const MAX_HALF_WINDOW_MINUTES = 720;
export const MIN_HALF_WINDOW_MINUTES = 1;
export const MIN_LIQUIDITY_USD = 1000;
export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const MEGAFILTER = '/onchain/pools/megafilter';

/**
 * The API's age window lands up to about a minute older than asked, so the query
 * reaches this far further toward the present and a little toward the past.
 */
const NEWER_PAD_MINUTES = 2;
const OLDER_PAD_MINUTES = 0.5;

/** Half the page cap, so a density that rises toward the token still fits. */
const TARGET_PEERS = (MAX_PAGES * PAGE_SIZE) / 2;
/**
 * The cache key of one page. The request itself is relative to now, so keying on it
 * would give every request its own key. This names the absolute window instead.
 */
export function cohortCacheKey(
  dex: string,
  createdMs: number,
  page: number,
  halfWindowMinutes: number,
): Record<string, string | number> {
  const half = halfWindowMinutes * MINUTE_MS;
  return {
    dexes: dex,
    createdFrom: createdMs - half,
    createdTo: createdMs + half,
    page,
  };
}

/**
 * The API filters by pool age in hours from now, with thousandths so the edges
 * are not rounded hours. The exact window is re-checked on each creation time.
 * Newest pools come first.
 */
export function cohortQuery(
  dex: string,
  createdMs: number,
  now: Date,
  page: number,
  halfWindowMinutes: number,
): Record<string, string | number> {
  const ageHours = (now.getTime() - createdMs) / HOUR_MS;
  const newer = (halfWindowMinutes + NEWER_PAD_MINUTES) / 60;
  const older = (halfWindowMinutes + OLDER_PAD_MINUTES) / 60;
  return {
    networks: 'solana',
    dexes: dex,
    reserve_in_usd_min: MIN_LIQUIDITY_USD,
    pool_created_hour_min: Math.max(
      0,
      Math.floor((ageHours - newer) * 1000) / 1000,
    ),
    pool_created_hour_max: Math.max(
      0,
      Math.ceil((ageHours + older) * 1000) / 1000,
    ),
    sort: 'pool_created_at_desc',
    page,
  };
}

/**
 * A half window in whole minutes sized so the pools in it fit the page cap,
 * from the creation times on one full page of the widest window.
 */
export function halfWindowFor(fullPageCreatedMs: readonly number[]): number {
  const spanHours =
    (Math.max(...fullPageCreatedMs) - Math.min(...fullPageCreatedMs)) / HOUR_MS;
  const perHour = fullPageCreatedMs.length / Math.max(spanHours, 1e-6);
  const queried = (TARGET_PEERS / perHour) * 60;
  const minutes = Math.ceil(
    (queried - NEWER_PAD_MINUTES - OLDER_PAD_MINUTES) / 2,
  );
  return Math.min(
    MAX_HALF_WINDOW_MINUTES,
    Math.max(MIN_HALF_WINDOW_MINUTES, minutes),
  );
}
