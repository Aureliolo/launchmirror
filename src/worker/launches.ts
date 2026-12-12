import type { Launch, LaunchList } from '../shared/launches';
import { cachedGet } from './cache';
import { CoinGeckoError, type CgEnv } from './coingecko';
import { array, dig, num, str } from './mirror';
import { isOffensive } from './offensive';

const PATH = '/onchain/networks/solana/new_pools';
const DEXES: ReadonlySet<string> = new Set(['pump-fun', 'pumpswap']);
export const LAUNCH_LIMIT = 10;

/** The newest pump.fun and PumpSwap pools of one new_pools reply, newest first. */
export function toLaunches(body: unknown): Launch[] {
  const tokens = new Map(
    array(dig(body, 'included')).map((item) => [
      str(dig(item, 'id')),
      dig(item, 'attributes'),
    ]),
  );
  return array(dig(body, 'data'))
    .flatMap((pool): Launch[] => {
      const dex = str(dig(pool, 'relationships', 'dex', 'data', 'id'));
      const id = str(dig(pool, 'relationships', 'base_token', 'data', 'id'));
      const token = tokens.get(id);
      const mint = str(dig(token, 'address'));
      const name = str(dig(token, 'name'));
      const symbol = str(dig(token, 'symbol'));
      if (dex === null || !DEXES.has(dex) || mint === null || name === null)
        return [];
      if (isOffensive(name, symbol)) return [];
      return [
        {
          mint,
          name,
          symbol,
          image: str(dig(token, 'image_url')),
          dex,
          createdAt: str(dig(pool, 'attributes', 'pool_created_at')),
          liquidityUsd: num(dig(pool, 'attributes', 'reserve_in_usd')) ?? null,
          // Launchpad tokens have one fixed supply, so FDV is their market cap while CoinGecko has none.
          marketCapUsd:
            num(dig(pool, 'attributes', 'market_cap_usd')) ??
            num(dig(pool, 'attributes', 'fdv_usd')) ??
            null,
          volume24hUsd:
            num(dig(pool, 'attributes', 'volume_usd', 'h24')) ?? null,
          changeH24Pct:
            num(dig(pool, 'attributes', 'price_change_percentage', 'h24')) ??
            null,
        },
      ];
    })
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
    .slice(0, LAUNCH_LIMIT);
}

/** One cached CoinGecko call serves every visitor, so the list costs a call per cache lifetime. */
export async function handleLaunches(
  env: CgEnv & { readonly WATCH: KVNamespace },
  fetchFn: typeof fetch = fetch,
): Promise<Response> {
  try {
    const reply = await cachedGet(
      env.WATCH,
      env,
      PATH,
      { include: 'base_token,dex' },
      fetchFn,
    );
    const list: LaunchList = {
      launches: toLaunches(reply.data),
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
