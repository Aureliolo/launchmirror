import {
  SEARCH_MAX,
  SEARCH_MIN,
  type SearchHit,
  type SearchList,
} from '../shared/search';
import { cachedGet, withinRateLimit } from './cache';
import { CoinGeckoError, type CgEnv } from './coingecko';
import { array, dig, num, str } from './mirror';
import { isOffensive } from './offensive';

const PATH = '/onchain/search/pools';
export const SEARCH_LIMIT = 8;

/** The base tokens of one search reply, once each, the most liquid first so dust clones sit last. */
export function toHits(body: unknown): SearchHit[] {
  const tokens = new Map(
    array(dig(body, 'included')).map((item) => [
      str(dig(item, 'id')),
      dig(item, 'attributes'),
    ]),
  );
  const found = new Map<string, SearchHit>();
  for (const pool of array(dig(body, 'data'))) {
    const token = tokens.get(
      str(dig(pool, 'relationships', 'base_token', 'data', 'id')),
    );
    const mint = str(dig(token, 'address'));
    const name = str(dig(token, 'name'));
    const symbol = str(dig(token, 'symbol'));
    if (mint === null || name === null || isOffensive(name, symbol)) continue;
    const liquidityUsd = num(dig(pool, 'attributes', 'reserve_in_usd')) ?? null;
    const seen = found.get(mint);
    if (seen === undefined || (seen.liquidityUsd ?? 0) < (liquidityUsd ?? 0))
      found.set(mint, {
        mint,
        name,
        symbol,
        image: str(dig(token, 'image_url')),
        liquidityUsd,
      });
  }
  return [...found.values()]
    .sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))
    .slice(0, SEARCH_LIMIT);
}

/** Runs only on a submitted search. The lower-cased query keys the cache, so repeats cost no call. */
export async function handleSearch(
  request: Request,
  env: CgEnv & { readonly WATCH: KVNamespace },
  fetchFn: typeof fetch = fetch,
): Promise<Response> {
  const query = (new URL(request.url).searchParams.get('q') ?? '')
    .trim()
    .toLowerCase();
  if (query.length < SEARCH_MIN || query.length > SEARCH_MAX)
    return Response.json(
      {
        error: `q must be ${String(SEARCH_MIN)} to ${String(SEARCH_MAX)} characters`,
      },
      { status: 400 },
    );
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!withinRateLimit(ip))
    return Response.json({ error: 'rate limited' }, { status: 429 });
  try {
    const reply = await cachedGet(
      env.WATCH,
      env,
      PATH,
      { query, network: 'solana', include: 'base_token' },
      fetchFn,
    );
    const list: SearchList = {
      hits: toHits(reply.data),
      source: { endpoint: reply.endpoint, fetchedAt: reply.fetchedAt },
    };
    return Response.json(list);
  } catch (error) {
    if (error instanceof CoinGeckoError)
      return Response.json(
        { error: 'upstream unavailable' },
        { status: error.status === 429 ? 503 : 502 },
      );
    throw error;
  }
}
