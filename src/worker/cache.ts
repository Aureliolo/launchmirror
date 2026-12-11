import {
  CoinGeckoError,
  cgGet,
  type CgEnv,
  type CgResponse,
} from './coingecko';

const TTL_SECONDS = 600;
const MISSING_TTL_SECONDS = 60;
const RATE_WINDOW_SECONDS = 60;
export const RATE_LIMIT = 30;

export function cacheKey(
  path: string,
  query: Readonly<Record<string, string | number>>,
): string {
  const parts = Object.entries(query)
    .map(([key, value]) => `${key}=${String(value)}`)
    .sort();
  return `cg:${path}?${parts.join('&')}`;
}

/** keyQuery names the cached request when the query itself carries values that change every call. A hit returns the original fetchedAt, so figures never claim a fresher source than they have. */
export async function cachedGet(
  kv: KVNamespace,
  env: CgEnv,
  path: string,
  query: Readonly<Record<string, string | number>> = {},
  fetchFn: typeof fetch = fetch,
  keyQuery: Readonly<Record<string, string | number>> = query,
): Promise<CgResponse> {
  const key = cacheKey(path, keyQuery);
  const hit = await kv.get<CgResponse | { missing: number }>(key, 'json');
  if (hit && 'missing' in hit) throw new CoinGeckoError(hit.missing, path);
  if (hit) return hit;
  let fresh: CgResponse;
  try {
    fresh = await cgGet(env, path, query, fetchFn);
  } catch (error) {
    if (error instanceof CoinGeckoError && error.status === 404)
      await kv.put(key, JSON.stringify({ missing: 404 }), {
        expirationTtl: MISSING_TTL_SECONDS,
      });
    throw error;
  }
  await kv.put(key, JSON.stringify(fresh), { expirationTtl: TTL_SECONDS });
  return fresh;
}

const buckets = new Map<string, number>();

/** An IPv6 client owns a whole /64, so its bucket is the first four groups. */
export function rateBucket(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('::');
  const groups = [
    ...head.split(':').filter(Boolean),
    ...(ip.includes('::')
      ? Array<string>(
          8 -
            head.split(':').filter(Boolean).length -
            tail.split(':').filter(Boolean).length,
        ).fill('0')
      : []),
    ...tail.split(':').filter(Boolean),
  ];
  return groups
    .slice(0, 4)
    .map((g) => g.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':');
}

/**
 * Per-isolate fixed-window counter. KV allows one write per second per key, so it cannot
 * count requests. Each isolate counts alone, which only loosens the limit.
 */
export function withinRateLimit(ip: string, now: number = Date.now()): boolean {
  const window = Math.floor(now / (RATE_WINDOW_SECONDS * 1000));
  for (const key of buckets.keys())
    if (!key.endsWith(`|${String(window)}`)) buckets.delete(key);
  const key = `${rateBucket(ip)}|${String(window)}`;
  const count = buckets.get(key) ?? 0;
  if (count >= RATE_LIMIT) return false;
  buckets.set(key, count + 1);
  return true;
}
