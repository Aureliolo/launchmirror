import { poolPage, type Figure, type Source } from '../shared/evidence';
import { dexName } from '../shared/format';
import {
  MIN_ACTIVE_PEERS,
  MIN_RANKED_PEERS,
  MIN_LIVE_VOLUME_USD,
  isLivePeer,
  medianOf,
  rankAmong,
} from '../shared/rank';
import { cachedGet, withinRateLimit } from './cache';
import { CoinGeckoError, type CgEnv } from './coingecko';
import {
  cohortCacheKey,
  cohortQuery,
  halfWindowFor,
  MAX_HALF_WINDOW_MINUTES,
  MAX_PAGES,
  MEGAFILTER,
  MIN_LIQUIDITY_USD,
  MINUTE_MS,
  PAGE_SIZE,
} from './cohort-query';
import { dig, num } from './mirror';

const MAX_REFINES = 4;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface CohortEnv extends CgEnv {
  readonly WATCH: KVNamespace;
}

export interface CohortResult {
  readonly pool: string;
  readonly dex: string;
  readonly window: { readonly from: string; readonly to: string };
  /** The peers that traded in the last day: the set every rank is against. */
  readonly peers: Figure;
  /** Every peer in the window, idle ones included. */
  readonly launched: Figure;
  /** True when pools remain past MAX_PAGES, so the peers are the newest pools of the window only. A capped read that never reaches the token is not ranked. */
  readonly truncated: boolean;
  /** The read stopped before it reached our pool, so no rank is claimed whatever the peers did. */
  readonly incomplete: boolean;
  /** Where the token's own values came from. Each rank figure's source is the peer list. */
  readonly ownSource: Source;
  /** Pools left out because another pool of the same token was kept, the biggest by 24h volume. */
  readonly duplicates: number;
  /** The half window, in minutes, the peers were read from. */
  readonly halfMinutes: number;
  /** The half window first read when too few live peers made the read widen it, else null. */
  readonly widenedFrom: number | null;
  /** The next wider half window that can still be read in full, or null when there is none. */
  readonly wider: {
    readonly halfMinutes: number;
    readonly label: string;
  } | null;
  /** Empty when the cohort is too small to rank. */
  readonly ranks: readonly Figure[];
  /** The peers' median for each rank, keyed by the rank figure id. */
  readonly medians: Readonly<Record<string, Figure>>;
  /** The token's own value for each rank, keyed by the rank figure id. */
  readonly owns: Readonly<Record<string, Figure>>;
  /** The peers' values behind each rank, so the page can rank its own snapshot of our value. */
  readonly peerValues: Readonly<Record<string, readonly number[]>>;
  readonly status: 'ranked' | 'too_small';
  /** Fewer comparable peers than a rank is worth stating on, even after widening. The page says so and the draft leaves the ranks out. */
  readonly thin: boolean;
}

export interface PoolMetrics {
  readonly address: string;
  readonly name: string;
  readonly baseToken: string | undefined;
  readonly quoteToken: string | undefined;
  readonly createdAtMs: number;
  readonly liquidity: number | undefined;
  readonly values: Readonly<Record<MetricId, number | undefined>>;
}

const METRICS = [
  ['liquidity', 'Liquidity', 'USD'],
  ['volume24h', '24h volume', 'USD'],
  ['fdv', 'Fully diluted value', 'USD'],
  ['transactions24h', '24h transaction count', 'trades'],
  ['uniqueTraders24h', '24h trader count', 'wallets'],
  ['priceChange24h', '24h price change', '%'],
] as const;
type MetricId = (typeof METRICS)[number][0];

function parsePool(raw: unknown): PoolMetrics | undefined {
  const address = dig(raw, 'attributes', 'address');
  const createdAtMs = Date.parse(
    String(dig(raw, 'attributes', 'pool_created_at')),
  );
  if (typeof address !== 'string' || Number.isNaN(createdAtMs))
    return undefined;
  const attr = (...path: string[]) => dig(raw, 'attributes', ...path);
  const buys = num(attr('transactions', 'h24', 'buys'));
  const sells = num(attr('transactions', 'h24', 'sells'));
  const liquidity = num(attr('reserve_in_usd'));
  const baseId = dig(raw, 'relationships', 'base_token', 'data', 'id');
  const quoteId = dig(raw, 'relationships', 'quote_token', 'data', 'id');
  const name = attr('name');
  return {
    address,
    name: typeof name === 'string' ? name : address,
    baseToken:
      typeof baseId === 'string' ? baseId.replace(/^solana_/, '') : undefined,
    quoteToken:
      typeof quoteId === 'string' ? quoteId.replace(/^solana_/, '') : undefined,
    createdAtMs,
    liquidity,
    values: {
      liquidity,
      volume24h: num(attr('volume_usd', 'h24')),
      fdv: num(attr('fdv_usd')),
      transactions24h:
        buys === undefined || sells === undefined ? undefined : buys + sells,
      uniqueTraders24h: num(attr('transactions', 'h24', 'unique_traders')),
      priceChange24h: num(attr('price_change_percentage', 'h24')),
    },
  };
}

export function windowName(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h =
    hours === 0 ? '' : `${String(hours)} ${hours === 1 ? 'hour' : 'hours'}`;
  const m =
    rest === 0 ? '' : `${String(rest)} ${rest === 1 ? 'minute' : 'minutes'}`;
  return [h, m].filter(Boolean).join(' ');
}

function describe(
  dex: string,
  count: number,
  halfMinutes: number,
  truncated: boolean,
): string {
  const what = `${dexName(dex)} pools that traded at least $${MIN_LIVE_VOLUME_USD.toLocaleString('en-US')} in the last day, launched within ${windowName(halfMinutes)} either side of yours, each with at least $${MIN_LIQUIDITY_USD.toLocaleString('en-US')} liquidity`;
  return truncated
    ? `the newest ${String(count)} of the ${what}`
    : `${String(count)} ${what}`;
}

const WIDER_HALF_WINDOWS = [10, 60, 240, MAX_HALF_WINDOW_MINUTES] as const;

/** The next half window up the ladder, or null when the read already hit its page cap or the ladder's end. */
function widerWindow(half: number, capped: boolean): CohortResult['wider'] {
  const next = WIDER_HALF_WINDOWS.find((minutes) => minutes > half);
  return capped || next === undefined
    ? null
    : { halfMinutes: next, label: windowName(next) };
}

const QUOTE_ASSETS = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);

/** A main pool can list the token as its quote, so our token is the side that is not SOL or a stablecoin. */
const ownTokenOf = (pool: PoolMetrics): string | undefined =>
  pool.baseToken !== undefined && QUOTE_ASSETS.has(pool.baseToken)
    ? (pool.quoteToken ?? pool.baseToken)
    : pool.baseToken;

/** Another pool of our own token is not a peer, whichever side of the pair the token is on. */
const tradesToken = (pool: PoolMetrics, token: string | undefined): boolean =>
  token !== undefined &&
  (pool.baseToken === token || pool.quoteToken === token);

/** The pool that stands for its token: the one with more 24h volume, else more liquidity. */
const biggerPool = (a: PoolMetrics, b: PoolMetrics): boolean =>
  (a.values.volume24h ?? -1) !== (b.values.volume24h ?? -1)
    ? (a.values.volume24h ?? -1) > (b.values.volume24h ?? -1)
    : (a.liquidity ?? -1) > (b.liquidity ?? -1);

export interface PeerSet {
  readonly own: PoolMetrics;
  readonly ownFetchedAt: string;
  readonly ownEndpoint: string;
  readonly dex: string;
  readonly halfMinutes: number;
  readonly fromMs: number;
  readonly toMs: number;
  readonly peers: readonly PoolMetrics[];
  /** Pools dropped because a bigger pool of the same token is a peer already. */
  readonly duplicates: number;
  /** The half window first read, when too few live peers made the read widen it. */
  readonly widenedFrom: number | null;
  readonly truncated: boolean;
  /** A capped read that never got back to the token, so no rank or comparison is fair. */
  readonly missesToken: boolean;
  readonly source: Source & { readonly page: string };
}

/**
 * Peers are pools on the token's own dex created within a window either side
 * of the token's pool with at least $1,000 liquidity. The window starts at 12
 * hours and narrows to what the page cap can read in full, down to 1 minute.
 * A caller can name a wider half window, which is read as it is. The dex and creation time come from the pool, not the caller. The API
 * measures the window from its own now, so each page reads the clock again to
 * keep the same absolute window while paging.
 */
async function readWindow(
  env: CohortEnv,
  poolAddress: string,
  fetchFn: typeof fetch,
  clock: () => Date,
  askedHalf: number | undefined,
): Promise<PeerSet> {
  if (!ADDRESS.test(poolAddress))
    throw new RangeError('pool is not a Solana address');
  const own = await cachedGet(
    env.WATCH,
    env,
    `/onchain/networks/solana/pools/${poolAddress}`,
    {},
    fetchFn,
  );
  const ownRaw = dig(own.data, 'data');
  const ownPool = parsePool(ownRaw);
  const dex = dig(ownRaw, 'relationships', 'dex', 'data', 'id');
  if (!ownPool || typeof dex !== 'string')
    throw new CoinGeckoError(502, own.endpoint);

  let fetchedAt: string | undefined;
  const readPage = async (half: number, page: number) => {
    const response = await cachedGet(
      env.WATCH,
      env,
      MEGAFILTER,
      cohortQuery(dex, ownPool.createdAtMs, clock(), page, half),
      fetchFn,
      cohortCacheKey(dex, ownPool.createdAtMs, page, half),
    );
    fetchedAt ??= response.fetchedAt;
    const list = dig(response.data, 'data');
    return (Array.isArray(list) ? (list as unknown[]) : []).flatMap(
      (row) => parsePool(row) ?? [],
    );
  };

  // The widest window's newest page is far from the token, so the density is re-read near it.
  let half = askedHalf ?? MAX_HALF_WINDOW_MINUTES;
  for (
    let refine = 0;
    askedHalf === undefined && refine < MAX_REFINES;
    refine += 1
  ) {
    const first = await readPage(half, 1);
    if (first.length < PAGE_SIZE) break;
    const next = halfWindowFor(first.map((p) => p.createdAtMs));
    if (next >= half) break;
    half = next;
  }

  const fromMs = ownPool.createdAtMs - half * MINUTE_MS;
  const toMs = ownPool.createdAtMs + half * MINUTE_MS;
  const ownToken = ownTokenOf(ownPool);
  const byToken = new Map<string, PoolMetrics>();
  let duplicates = 0;
  let full = false;
  let oldestReadMs = Infinity;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const rows = await readPage(half, page);
    for (const pool of rows) {
      oldestReadMs = Math.min(oldestReadMs, pool.createdAtMs);
      if (
        pool.liquidity !== undefined &&
        pool.liquidity >= MIN_LIQUIDITY_USD &&
        pool.address !== poolAddress &&
        !tradesToken(pool, ownToken) &&
        pool.createdAtMs >= fromMs &&
        pool.createdAtMs <= toMs
      ) {
        const token = ownTokenOf(pool) ?? pool.address;
        const kept = byToken.get(token);
        if (kept !== undefined && kept.address !== pool.address)
          duplicates += 1;
        if (kept === undefined || biggerPool(pool, kept))
          byToken.set(token, pool);
      }
    }
    full = rows.length === PAGE_SIZE;
    if (!full) break;
  }
  // A full last page may also be the end of the window, so one more page tells.
  const truncated = full && (await readPage(half, MAX_PAGES + 1)).length > 0;

  const source = {
    endpoint: MEGAFILTER,
    fetchedAt: fetchedAt ?? clock().toISOString(),
    page: poolPage(poolAddress),
  };
  return {
    own: ownPool,
    ownFetchedAt: own.fetchedAt,
    ownEndpoint: own.endpoint,
    dex,
    halfMinutes: half,
    fromMs,
    toMs,
    peers: [...byToken.values()],
    duplicates,
    widenedFrom: null,
    truncated,
    // Newest first: a capped read that never got back to the token holds only later pools.
    missesToken: truncated && oldestReadMs > ownPool.createdAtMs,
    source,
  };
}

const liveCount = (set: PeerSet): number =>
  set.peers.filter((p) => isLivePeer(p.values)).length;

/**
 * Reads the peer window, and when no window was asked for and fewer than
 * MIN_RANKED_PEERS traded, each wider one too, up the ladder. A wider read is
 * kept only when it was read in full and holds more live peers, and a
 * truncated one ends the climb. Pages the cache keeps cost nothing again.
 */
export async function readPeerSet(
  env: CohortEnv,
  poolAddress: string,
  fetchFn: typeof fetch = fetch,
  clock: () => Date = () => new Date(),
  askedHalf?: number,
): Promise<PeerSet> {
  const first = await readWindow(env, poolAddress, fetchFn, clock, askedHalf);
  if (askedHalf !== undefined || first.truncated) return first;
  let best = first;
  for (const next of WIDER_HALF_WINDOWS.filter(
    (minutes) => minutes > first.halfMinutes,
  )) {
    if (liveCount(best) >= MIN_RANKED_PEERS) break;
    const wider = await readWindow(env, poolAddress, fetchFn, clock, next);
    if (wider.truncated) break;
    if (liveCount(wider) > liveCount(best))
      best = { ...wider, widenedFrom: first.halfMinutes };
  }
  return best;
}

export async function buildCohort(
  env: CohortEnv,
  poolAddress: string,
  fetchFn: typeof fetch = fetch,
  clock: () => Date = () => new Date(),
  askedHalf?: number,
): Promise<CohortResult> {
  const set = await readPeerSet(env, poolAddress, fetchFn, clock, askedHalf);
  const {
    own: ownPool,
    dex,
    fromMs,
    toMs,
    truncated,
    missesToken,
    source,
  } = set;
  const half = set.halfMinutes;
  const launchedList = set.peers;
  const peerList = launchedList.filter((p) => isLivePeer(p.values));
  const own = { endpoint: set.ownEndpoint, fetchedAt: set.ownFetchedAt };
  const ranks: Figure[] = [];
  const medians: Record<string, Figure> = {};
  const owns: Record<string, Figure> = {};
  const peerValues: Record<string, readonly number[]> = {};
  const ownFigureSource = {
    endpoint: own.endpoint,
    fetchedAt: own.fetchedAt,
    page: source.page,
  };
  for (const [id, label, unit] of METRICS) {
    const value = ownPool.values[id];
    if (value === undefined) continue;
    const others = peerList.flatMap((p) => p.values[id] ?? []);
    if (missesToken || others.length < MIN_ACTIVE_PEERS) continue;
    const rank = rankAmong(value, others);
    const median = medianOf(others);
    if (rank === null || median === null) continue;
    const rankId = `cohort.${id}.rank`;
    ranks.push({
      id: rankId,
      value: rank.position,
      outOf: rank.outOf,
      label,
      unit: 'rank',
      source,
    });
    peerValues[rankId] = others;
    owns[rankId] = {
      id: `cohort.${id}.own`,
      value,
      label: `Our ${label}`,
      unit,
      source: ownFigureSource,
    };
    medians[rankId] = {
      id: `cohort.${id}.median`,
      value: median,
      label: `Peer median ${label}`,
      unit,
      source,
    };
  }
  return {
    pool: poolAddress,
    dex,
    window: {
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
    },
    peers: {
      id: 'cohort.peers',
      value: peerList.length,
      label: describe(dex, peerList.length, half, truncated),
      unit: 'pools',
      source,
    },
    launched: {
      id: 'cohort.launched',
      value: launchedList.length,
      label: `${dexName(dex)} pools launched beside yours`,
      unit: 'pools',
      source,
    },
    truncated,
    incomplete: missesToken,
    ownSource: {
      endpoint: own.endpoint,
      fetchedAt: own.fetchedAt,
      page: source.page,
    },
    duplicates: set.duplicates,
    widenedFrom: set.widenedFrom,
    halfMinutes: half,
    wider: widerWindow(half, truncated || missesToken),
    ranks,
    medians,
    owns,
    peerValues,
    status: ranks.length > 0 ? 'ranked' : 'too_small',
    thin: peerList.length < MIN_RANKED_PEERS,
  };
}

/** A caller's half window in whole minutes: undefined when none is asked for, null when it is not a usable one. */
export function parseHalf(text: string | null): number | undefined | null {
  if (text === null) return undefined;
  const minutes = Number(text);
  return Number.isInteger(minutes) &&
    minutes >= 1 &&
    minutes <= MAX_HALF_WINDOW_MINUTES
    ? minutes
    : null;
}

export async function handleCohort(
  request: Request,
  env: CohortEnv,
  fetchFn: typeof fetch = fetch,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const pool = params.get('pool');
  if (!pool || !ADDRESS.test(pool))
    return Response.json({ error: 'pool is required' }, { status: 400 });
  const half = parseHalf(params.get('half'));
  if (half === null)
    return Response.json({ error: 'half is not a window' }, { status: 400 });
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!withinRateLimit(ip))
    return Response.json({ error: 'rate limited' }, { status: 429 });
  try {
    return Response.json(
      await buildCohort(env, pool, fetchFn, undefined, half),
    );
  } catch (error) {
    if (error instanceof CoinGeckoError && error.status === 404)
      return Response.json({ error: 'pool not found' }, { status: 404 });
    if (error instanceof CoinGeckoError)
      return Response.json(
        { error: 'upstream unavailable' },
        { status: error.status === 429 ? 503 : 502 },
      );
    throw error;
  }
}
