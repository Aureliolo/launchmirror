import {
  poolPage,
  sourcePage,
  type Figure,
  type Source,
} from '../shared/evidence';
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
  readonly activity: TradingActivity | null;
  readonly pools: PoolList | null;
}

/** The main pool's candles, oldest first: 15-minute for a day, hourly for a week. */
export interface Chart {
  /** Unix seconds and USD close. */
  readonly points: readonly (readonly [number, number])[];
  /** USD volume of each candle, in the order of points. */
  readonly volumes: readonly number[];
  readonly source: Source;
}

export const TRADING_WINDOWS = ['5m', '15m', '30m', '1h', '6h', '24h'] as const;

/** One trading window of the main pool. A figure CoinGecko did not send is null. */
export interface TradingWindow {
  readonly window: (typeof TRADING_WINDOWS)[number];
  readonly changePct: number | null;
  readonly volumeUsd: number | null;
  readonly buys: number | null;
  readonly sells: number | null;
  readonly buyers: number | null;
  readonly sellers: number | null;
}

export interface TradingActivity {
  readonly windows: readonly TradingWindow[];
  readonly source: Source;
}

export interface PoolRow {
  readonly address: string;
  readonly name: string | null;
  readonly dex: string | null;
  readonly liquidityUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly trades24h: number | null;
  readonly changeH24Pct: number | null;
  readonly createdAt: string | null;
}

/** Every pool of the token, deepest liquidity first. */
export interface PoolList {
  readonly pools: readonly PoolRow[];
  readonly source: Source;
}

interface Candles {
  readonly timeframe: 'minute' | 'hour';
  // Empty intervals are filled between trades only, so toChart still cuts the span to its window.
  readonly query: Readonly<Record<string, string | number>>;
  readonly seconds: number;
}

export const DAY_SECONDS = 86_400;
export const DAY_CANDLES: Candles = {
  timeframe: 'minute',
  query: { aggregate: 15, limit: 96, include_empty_intervals: 'true' },
  seconds: DAY_SECONDS,
};
const WEEK_CANDLES: Candles = {
  timeframe: 'hour',
  query: { aggregate: 1, limit: 168, include_empty_intervals: 'true' },
  seconds: 7 * DAY_SECONDS,
};
const MIN_CHART_POINTS = 2;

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

const WINDOW_KEYS: Readonly<Record<TradingWindow['window'], string>> = {
  '5m': 'm5',
  '15m': 'm15',
  '30m': 'm30',
  '1h': 'h1',
  '6h': 'h6',
  '24h': 'h24',
};

function tradingActivity(
  pool: Json | undefined,
  from: CgResponse,
  page: string,
): TradingActivity | null {
  if (pool === undefined) return null;
  const windows = TRADING_WINDOWS.map((window): TradingWindow => {
    const key = WINDOW_KEYS[window];
    const trades = (field: string) =>
      num(dig(pool, 'attributes', 'transactions', key, field)) ?? null;
    return {
      window,
      changePct:
        num(dig(pool, 'attributes', 'price_change_percentage', key)) ?? null,
      volumeUsd: num(dig(pool, 'attributes', 'volume_usd', key)) ?? null,
      buys: trades('buys'),
      sells: trades('sells'),
      buyers: trades('buyers'),
      sellers: trades('sellers'),
    };
  });
  return {
    windows,
    source: { endpoint: from.endpoint, fetchedAt: from.fetchedAt, page },
  };
}

function poolList(from: CgResponse, page: string): PoolList | null {
  const rows: PoolRow[] = [];
  for (const pool of array(dig(from.data, 'data'))) {
    const attrs = (...path: string[]) => dig(pool, 'attributes', ...path);
    const address = str(attrs('address'));
    if (address === null) continue;
    const buys = num(attrs('transactions', 'h24', 'buys'));
    const sells = num(attrs('transactions', 'h24', 'sells'));
    rows.push({
      address,
      name: str(attrs('name')),
      dex: str(dig(pool, 'relationships', 'dex', 'data', 'id')),
      liquidityUsd: num(attrs('reserve_in_usd')) ?? null,
      volume24hUsd: num(attrs('volume_usd', 'h24')) ?? null,
      trades24h:
        buys === undefined || sells === undefined ? null : buys + sells,
      changeH24Pct: num(attrs('price_change_percentage', 'h24')) ?? null,
      createdAt: str(attrs('pool_created_at')),
    });
  }
  if (rows.length === 0) return null;
  rows.sort((a, b) => (b.liquidityUsd ?? -1) - (a.liquidityUsd ?? -1));
  return {
    pools: rows,
    source: { endpoint: from.endpoint, fetchedAt: from.fetchedAt, page },
  };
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
    ? await candles(get, poolAddress, mint, DAY_CANDLES).catch(() => null)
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
    chart: ohlcv === null ? null : toChart(ohlcv, page, DAY_SECONDS),
    activity: tradingActivity(pool, pools, page),
    pools: poolList(pools, page),
  };
}

const candles = (
  get: (
    path: string,
    query?: Record<string, string | number>,
  ) => Promise<CgResponse>,
  pool: string,
  mint: string,
  { timeframe, query }: Candles,
) =>
  get(`/onchain/networks/solana/pools/${pool}/ohlcv/${timeframe}`, {
    ...query,
    token: mint,
  });

export function toChart(
  ohlcv: CgResponse,
  page: string,
  seconds: number,
): Chart | null {
  const rows: [number, number, number][] = [];
  const oldest = Date.parse(ohlcv.fetchedAt) / 1000 - seconds;
  for (const row of array(
    dig(ohlcv.data, 'data', 'attributes', 'ohlcv_list'),
  )) {
    const [time, close] = [num(array(row)[0]), num(array(row)[4])];
    if (time !== undefined && close !== undefined && time >= oldest)
      rows.push([time, close, num(array(row)[5]) ?? 0]);
  }
  if (rows.length < MIN_CHART_POINTS) return null;
  rows.sort((a, b) => a[0] - b[0]);
  return {
    points: rows.map(([time, close]) => [time, close]),
    volumes: rows.map(([, , volume]) => volume),
    source: { endpoint: ohlcv.endpoint, fetchedAt: ohlcv.fetchedAt, page },
  };
}

/** The main pool's last 7 days as hourly closes, fetched only when the page asks. */
export async function handleChart(
  request: Request,
  env: MirrorEnv,
  fetchFn: typeof fetch = fetch,
): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const [mint, pool] = [query.get('mint') ?? '', query.get('pool') ?? ''];
  if (!isValidMint(mint) || !isValidMint(pool) || query.get('range') !== '7d')
    return Response.json({ error: 'invalid chart request' }, { status: 400 });
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!withinRateLimit(ip))
    return Response.json({ error: 'rate limited' }, { status: 429 });
  try {
    const ohlcv = await candles(
      (path, params) => cachedGet(env.WATCH, env, path, params, fetchFn),
      pool,
      mint,
      WEEK_CANDLES,
    );
    return Response.json(toChart(ohlcv, poolPage(pool), WEEK_CANDLES.seconds));
  } catch (error) {
    if (error instanceof CoinGeckoError)
      return Response.json(
        { error: 'upstream unavailable' },
        { status: error.status === 429 ? 503 : 502 },
      );
    throw error;
  }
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
