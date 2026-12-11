import type { Figure } from '../shared/evidence';
import type { HolderShare, Snapshot } from '../shared/watch-diff';
import { cgGet, type CgEnv } from './coingecko';

type Json = Record<string, unknown>;

function obj(value: unknown, what: string): Json {
  if (typeof value !== 'object' || value === null)
    throw new Error(`Unexpected CoinGecko shape: ${what}`);
  return value as Json;
}

// Walks a path of object keys, since the response is untyped JSON.
function at(value: unknown, ...path: string[]): unknown {
  return path.reduce<unknown>((node, key) => obj(node, key)[key], value);
}

function num(value: unknown, what: string): number {
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed))
    throw new Error(`Unexpected CoinGecko number: ${what}`);
  return parsed;
}

function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value))
    throw new Error(`Unexpected CoinGecko shape: ${what}`);
  return value as unknown[];
}

const tokenPath = (mint: string): string =>
  `/onchain/networks/solana/tokens/${mint}`;

export async function fetchSnapshot(
  env: CgEnv,
  mint: string,
  fetchFn: typeof fetch = fetch,
): Promise<Snapshot> {
  const [pools, info, holders] = await Promise.all([
    cgGet(env, `${tokenPath(mint)}/pools`, {}, fetchFn),
    cgGet(env, `${tokenPath(mint)}/info`, {}, fetchFn),
    cgGet(env, `${tokenPath(mint)}/top_holders`, { holders: 10 }, fetchFn),
  ]);

  const poolList = list(at(pools.data, 'data'), 'pools');
  const sum = (path: string[], what: string): number =>
    poolList.reduce<number>(
      (total, pool) => total + num(at(pool, 'attributes', ...path), what),
      0,
    );
  const top: HolderShare[] = list(
    at(holders.data, 'data', 'attributes', 'holders'),
    'top holders',
  )
    .slice(0, 10)
    .map((entry) => {
      const address = at(entry, 'address');
      if (typeof address !== 'string')
        throw new Error('Unexpected CoinGecko shape: holder address');
      const label = at(entry, 'label');
      return {
        address,
        share: num(at(entry, 'percentage'), 'share'),
        label: typeof label === 'string' ? label : null,
      };
    });

  return {
    day: pools.fetchedAt.slice(0, 10),
    liquidityUsd: sum(['reserve_in_usd'], 'reserve_in_usd'),
    volume24hUsd: sum(['volume_usd', 'h24'], 'volume h24'),
    // Pools come sorted by liquidity, so the first pool carries the main FDV.
    fdvUsd: poolList.length
      ? num(at(poolList[0], 'attributes', 'fdv_usd'), 'fdv_usd')
      : 0,
    holders: num(
      at(info.data, 'data', 'attributes', 'holders', 'count'),
      'holders count',
    ),
    top,
    sources: {
      pools: { endpoint: pools.endpoint, fetchedAt: pools.fetchedAt },
      info: { endpoint: info.endpoint, fetchedAt: info.fetchedAt },
      topHolders: { endpoint: holders.endpoint, fetchedAt: holders.fetchedAt },
    },
  };
}

export interface SeededPoint {
  readonly day: string;
  readonly seeded: true;
  readonly holders: Figure;
}

export async function fetchSeed(
  env: CgEnv,
  mint: string,
  fetchFn: typeof fetch = fetch,
): Promise<SeededPoint[]> {
  const chart = await cgGet(
    env,
    `${tokenPath(mint)}/holders_chart`,
    { days: 30 },
    fetchFn,
  );
  const source = { endpoint: chart.endpoint, fetchedAt: chart.fetchedAt };
  return list(
    at(chart.data, 'data', 'attributes', 'token_holders_list'),
    'chart',
  ).map((row) => {
    const [time, count] = list(row, 'chart row');
    if (typeof time !== 'string')
      throw new Error('Unexpected CoinGecko shape: chart time');
    const day = time.slice(0, 10);
    return {
      day,
      seeded: true,
      holders: {
        id: `holders.seeded.${day}`,
        value: num(count, 'chart count'),
        label: 'Holders (seeded from CoinGecko history)',
        unit: 'holders',
        source,
      },
    };
  });
}
