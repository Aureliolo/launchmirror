import { sourcePage, type Figure, type Source } from '../shared/evidence';
import { cachedGet, withinRateLimit } from './cache';
import { CoinGeckoError, type CgEnv, type CgResponse } from './coingecko';

export interface MirrorEnv extends CgEnv {
  readonly WATCH: KVNamespace;
}

export interface Mirror {
  readonly mint: string;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly image: string | null;
  readonly launchpad: {
    readonly dexId: string | null;
    readonly graduated: boolean | null;
  };
  readonly mainPool: {
    readonly address: string;
    readonly dex: string | null;
    readonly createdAt: string | null;
  } | null;
  readonly figures: Figure[];
  readonly skipped: string[];
  readonly chart: Chart | null;
}

/** The main pool's last 24 hours as 15-minute closes, oldest first. */
export interface Chart {
  /** Unix seconds and USD close. */
  readonly points: readonly (readonly [number, number])[];
  readonly source: Source;
}

// Empty intervals are filled between trades only, so toChart still cuts the span to 24 hours.
const CHART_QUERY = {
  aggregate: 15,
  limit: 96,
  include_empty_intervals: 'true',
} as const;
const MIN_CHART_POINTS = 2;
const DAY_SECONDS = 86_400;

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidMint(mint: string): boolean {
  return BASE58.test(mint);
}

type Json = Record<string, unknown>;

function obj(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

export function dig(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) current = obj(current)?.[key];
  return current;
}

export function num(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && value !== ''
    ? n
    : undefined;
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function mainPool(pools: unknown): Json | undefined {
  let best: Json | undefined;
  let bestReserve = -Infinity;
  for (const pool of array(dig(pools, 'data'))) {
    const reserve = num(dig(pool, 'attributes', 'reserve_in_usd'));
    if (reserve !== undefined && reserve > bestReserve) {
      best = obj(pool);
      bestReserve = reserve;
    }
  }
  return best;
}

/** GeckoTerminal launchpad categories mapped to the dex id their pools trade on. */
const LAUNCHPAD_CATEGORY_DEX: Readonly<Record<string, string>> = {
  'pump-fun': 'pump-fun',
  'believeapp-launchpad': 'meteora-dbc',
};

function launchpadDex(infoAttrs: unknown, pools: unknown): string | null {
  for (const id of array(dig(infoAttrs, 'gt_category_ids'))) {
    const dex = typeof id === 'string' ? LAUNCHPAD_CATEGORY_DEX[id] : undefined;
    if (dex) return dex;
  }
  if (!obj(dig(infoAttrs, 'launchpad_details'))) return null;
  let oldest: Json | undefined;
  let oldestAt = Infinity;
  for (const pool of array(dig(pools, 'data'))) {
    const created = Date.parse(
      str(dig(pool, 'attributes', 'pool_created_at')) ?? '',
    );
    if (created < oldestAt) {
      oldest = obj(pool);
      oldestAt = created;
    }
  }
  return str(dig(oldest, 'relationships', 'dex', 'data', 'id'));
}

function top10Share(holders: unknown): number | undefined {
  const list = array(dig(holders, 'data', 'attributes', 'holders'));
  if (list.length === 0) return undefined;
  let sum = 0;
  for (const holder of list.slice(0, 10)) {
    const share = num(dig(holder, 'percentage'));
    if (share === undefined) return undefined;
    // A labelled holder is a pool or vault, not a wallet someone can sell from.
    if (dig(holder, 'label') == null) sum += share;
  }
  return sum;
}

export async function buildMirror(
  env: MirrorEnv,
  mint: string,
  fetchFn: typeof fetch = fetch,
): Promise<Mirror> {
  if (!isValidMint(mint)) throw new RangeError('invalid mint');
  const token = `/onchain/networks/solana/tokens/${mint}`;
  const get = (path: string, query: Record<string, string | number> = {}) =>
    cachedGet(env.WATCH, env, path, query, fetchFn);
  const info = await get(`${token}/info`);
  const [pools, holders] = await Promise.all([
    get(`${token}/pools`),
    get(`${token}/top_holders`).catch((error: unknown) => {
      if (error instanceof CoinGeckoError) return null;
      throw error;
    }),
  ]);

  const figures: Figure[] = [];
  const skipped: string[] = [];
  const add = (
    id: string,
    label: string,
    unit: string,
    value: unknown,
    from: CgResponse | null,
  ) => {
    const n = num(value);
    if (n === undefined || from === null) skipped.push(id);
    else
      figures.push({
        id,
        value: n,
        label,
        unit,
        source: { endpoint: from.endpoint, fetchedAt: from.fetchedAt, page },
      });
  };

  const pool = mainPool(pools.data);
  const attrs = (...path: string[]) => dig(pool, 'attributes', ...path);
  const page = sourcePage(mint, str(attrs('address')));
  const stats = (...path: string[]) => attrs('transactions', 'h24', ...path);
  add('price_usd', 'Price', 'USD', attrs('token_price_usd'), pools);
  add('fdv_usd', 'Fully diluted value', 'USD', attrs('fdv_usd'), pools);
  add('liquidity_usd', 'Liquidity', 'USD', attrs('reserve_in_usd'), pools);
  add('volume_24h_usd', 'Volume 24h', 'USD', attrs('volume_usd', 'h24'), pools);
  add(
    'price_change_24h_pct',
    'Price change 24h',
    '%',
    attrs('price_change_percentage', 'h24'),
    pools,
  );
  add('buys_24h', 'Buys 24h', 'trades', stats('buys'), pools);
  add('sells_24h', 'Sells 24h', 'trades', stats('sells'), pools);
  add(
    'unique_traders_24h',
    'Unique traders 24h',
    'wallets',
    stats('unique_traders'),
    pools,
  );
  add(
    'holders_count',
    'Holders',
    'wallets',
    dig(info.data, 'data', 'attributes', 'holders', 'count'),
    info,
  );
  add(
    'top10_holder_share_pct',
    'Top 10 holder share',
    '%',
    holders ? top10Share(holders.data) : undefined,
    holders,
  );
  add(
    'gt_score',
    'GT Score',
    'points',
    dig(info.data, 'data', 'attributes', 'gt_score'),
    info,
  );

  const infoAttrs = dig(info.data, 'data', 'attributes');
  const completed = dig(infoAttrs, 'launchpad_details', 'completed');
  const poolAddress = str(attrs('address'));
  // The chart only decorates the page, so any failure leaves it out.
  const ohlcv = poolAddress
    ? await get(`/onchain/networks/solana/pools/${poolAddress}/ohlcv/minute`, {
        ...CHART_QUERY,
        token: mint,
      }).catch(() => null)
    : null;
  return {
    mint,
    name: str(dig(infoAttrs, 'name')),
    symbol: str(dig(infoAttrs, 'symbol')),
    image: str(dig(infoAttrs, 'image_url')),
    launchpad: {
      dexId: launchpadDex(infoAttrs, pools.data),
      graduated: typeof completed === 'boolean' ? completed : null,
    },
    mainPool: poolAddress
      ? {
          address: poolAddress,
          dex: str(dig(pool, 'relationships', 'dex', 'data', 'id')),
          createdAt: str(attrs('pool_created_at')),
        }
      : null,
    figures,
    skipped,
    chart: ohlcv === null ? null : toChart(ohlcv, page),
  };
}

function toChart(ohlcv: CgResponse, page: string): Chart | null {
  const points: [number, number][] = [];
  const oldest = Date.parse(ohlcv.fetchedAt) / 1000 - DAY_SECONDS;
  for (const row of array(
    dig(ohlcv.data, 'data', 'attributes', 'ohlcv_list'),
  )) {
    const [time, close] = [num(array(row)[0]), num(array(row)[4])];
    if (time !== undefined && close !== undefined && time >= oldest)
      points.push([time, close]);
  }
  if (points.length < MIN_CHART_POINTS) return null;
  points.sort((a, b) => a[0] - b[0]);
  return {
    points,
    source: { endpoint: ohlcv.endpoint, fetchedAt: ohlcv.fetchedAt, page },
  };
}

export async function handleMirror(
  request: Request,
  env: MirrorEnv,
  fetchFn: typeof fetch = fetch,
): Promise<Response> {
  const mint = new URL(request.url).searchParams.get('mint') ?? '';
  if (!isValidMint(mint))
    return Response.json({ error: 'invalid mint' }, { status: 400 });
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!withinRateLimit(ip))
    return Response.json({ error: 'rate limited' }, { status: 429 });
  try {
    return Response.json(await buildMirror(env, mint, fetchFn));
  } catch (error) {
    if (error instanceof CoinGeckoError && error.status === 404)
      return Response.json({ error: 'token not found' }, { status: 404 });
    if (error instanceof CoinGeckoError)
      return Response.json(
        { error: 'upstream unavailable' },
        { status: error.status === 429 ? 503 : 502 },
      );
    throw error;
  }
}
