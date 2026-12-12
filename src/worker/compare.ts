import { poolPage } from '../shared/evidence';
import { MIN_ACTIVE_PEERS, isLivePeer } from '../shared/rank';
import {
  MAX_COMPARED,
  defaultCandidates,
  type ComparePool,
  type CompareResult,
  type CompareSeries,
} from '../shared/compare';
import { cachedGet, withinRateLimit } from './cache';
import { CoinGeckoError } from './coingecko';
import {
  parseHalf,
  readPeerSet,
  type CohortEnv,
  type PoolMetrics,
} from './cohort';
import { DAY_CANDLES, DAY_SECONDS, dig, toChart } from './mirror';
import { isOffensive } from './offensive';
import { shortMint } from '../shared/activity';

/** Candidates read for a chart while filling the default picks, so a run of peers without candles stays bounded. */
const MAX_CHART_READS = 6;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** A peer whose name is offensive is shown by its short mint. Ours is the token the visitor asked for, so it keeps its name. */
const hiddenPeer = (pool: PoolMetrics, ours: boolean): boolean =>
  !ours && isOffensive(pool.name);

const toRow = (pool: PoolMetrics, ours: boolean): ComparePool => ({
  address: pool.address,
  name: hiddenPeer(pool, ours)
    ? shortMint(pool.baseToken ?? pool.address)
    : pool.name,
  mint: pool.baseToken ?? null,
  createdAt: new Date(pool.createdAtMs).toISOString(),
  ours,
  liquidity: pool.values.liquidity ?? null,
  volume24h: pool.values.volume24h ?? null,
  fdv: pool.values.fdv ?? null,
  transactions24h: pool.values.transactions24h ?? null,
  uniqueTraders24h: pool.values.uniqueTraders24h ?? null,
  priceChange24h: pool.values.priceChange24h ?? null,
});

/** The images of the compared peers' tokens in one call. A peer without one, or a failed call, simply has no image. */
async function readImages(
  env: CohortEnv,
  mints: readonly string[],
  fetchFn: typeof fetch,
): Promise<Map<string, string>> {
  if (mints.length === 0) return new Map();
  const reply = await cachedGet(
    env.WATCH,
    env,
    `/onchain/networks/solana/tokens/multi/${mints.join(',')}`,
    {},
    fetchFn,
  ).catch((error: unknown) => {
    if (error instanceof CoinGeckoError) return null;
    throw error;
  });
  const rows = reply ? dig(reply.data, 'data') : null;
  return new Map(
    (Array.isArray(rows) ? (rows as unknown[]) : []).flatMap((row) => {
      const address = dig(row, 'attributes', 'address');
      const image = dig(row, 'attributes', 'image_url');
      return typeof address === 'string' &&
        typeof image === 'string' &&
        image.startsWith('https://')
        ? [[address, image] as const]
        : [];
    }),
  );
}

/**
 * Reads the peer set the cohort already reads (cached) and one 24h chart for
 * ours and for each compared peer, at most MAX_COMPARED more calls. Without a
 * request the compared peers are the defaults.
 */
export async function buildCompare(
  env: CohortEnv,
  poolAddress: string,
  requested: readonly string[] | null,
  fetchFn: typeof fetch = fetch,
  clock: () => Date = () => new Date(),
  askedHalf?: number,
): Promise<CompareResult> {
  const set = await readPeerSet(env, poolAddress, fetchFn, clock, askedHalf);
  const peers = [...set.peers].sort(
    (a, b) => (b.values.volume24h ?? -1) - (a.values.volume24h ?? -1),
  );
  const pools = [toRow(set.own, true), ...peers.map((p) => toRow(p, false))];
  const usable =
    !set.missesToken &&
    peers.filter((p) => isLivePeer(p.values)).length >= MIN_ACTIVE_PEERS;
  const known = new Set(peers.map((p) => p.address));
  const byAddress = new Map([set.own, ...peers].map((p) => [p.address, p]));
  const readChart = async (address: string): Promise<CompareSeries | null> => {
    const base = byAddress.get(address)?.baseToken;
    const response = await cachedGet(
      env.WATCH,
      env,
      `/onchain/networks/solana/pools/${address}/ohlcv/minute`,
      base ? { ...DAY_CANDLES.query, token: base } : { ...DAY_CANDLES.query },
      fetchFn,
    ).catch((error: unknown) => {
      if (error instanceof CoinGeckoError) return null;
      throw error;
    });
    const chart = response && toChart(response, poolPage(address), DAY_SECONDS);
    return chart
      ? { address, points: chart.points, source: chart.source }
      : null;
  };
  const ownChart = usable ? readChart(poolAddress) : Promise.resolve(null);

  // The defaults skip a peer without candles for the next candidate, so the overlay has lines to draw.
  const selected: string[] = [];
  const series: CompareSeries[] = [];
  if (usable && requested === null) {
    const candidates = defaultCandidates(pools).slice(0, MAX_CHART_READS);
    let next = 0;
    while (selected.length < MAX_COMPARED && next < candidates.length) {
      const batch = candidates.slice(
        next,
        next + MAX_COMPARED - selected.length,
      );
      next += batch.length;
      const charts = await Promise.all(batch.map(readChart));
      batch.forEach((address, k) => {
        const chart = charts[k];
        if (chart) {
          selected.push(address);
          series.push(chart);
        }
      });
    }
  } else if (usable) {
    const asked = [...new Set(requested)]
      .filter((address) => known.has(address))
      .slice(0, MAX_COMPARED);
    selected.push(...asked);
    const charts = await Promise.all(asked.map(readChart));
    series.push(...charts.flatMap((c) => c ?? []));
  }
  const own = await ownChart;
  const images = await readImages(
    env,
    selected.flatMap((address) => {
      const pool = byAddress.get(address);
      return pool && !hiddenPeer(pool, pool === set.own)
        ? (pool.baseToken ?? [])
        : [];
    }),
    fetchFn,
  );
  return {
    pool: poolAddress,
    window: {
      from: new Date(set.fromMs).toISOString(),
      to: new Date(set.toMs).toISOString(),
    },
    truncated: set.truncated,
    pools: pools.map((pool) => {
      const image = pool.mint === null ? undefined : images.get(pool.mint);
      return image === undefined || pool.ours ? pool : { ...pool, image };
    }),
    selected,
    series: [...(own ? [own] : []), ...series],
    sources: {
      peers: set.source,
      own: {
        endpoint: set.ownEndpoint,
        fetchedAt: set.ownFetchedAt,
        page: set.source.page,
      },
    },
    status: usable ? 'ok' : 'too_small',
  };
}

export async function handleCompare(
  request: Request,
  env: CohortEnv,
  fetchFn: typeof fetch = fetch,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const pool = params.get('pool');
  if (!pool || !ADDRESS.test(pool))
    return Response.json({ error: 'pool is required' }, { status: 400 });
  const asked = params.get('peers');
  const requested = asked === null ? null : asked.split(',').filter(Boolean);
  if (requested?.some((address) => !ADDRESS.test(address)))
    return Response.json({ error: 'peers are not addresses' }, { status: 400 });
  const half = parseHalf(params.get('half'));
  if (half === null)
    return Response.json({ error: 'half is not a window' }, { status: 400 });
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!withinRateLimit(ip))
    return Response.json({ error: 'rate limited' }, { status: 429 });
  try {
    return Response.json(
      await buildCompare(env, pool, requested, fetchFn, undefined, half),
    );
  } catch (error) {
    if (error instanceof CoinGeckoError && error.status === 404)
      return Response.json({ error: 'pool not found' }, { status: 404 });
    if (error instanceof CoinGeckoError)
      return Response.json(
        { error: 'upstream unavailable' },
        { status: error.status === 429 ? 503 : 502 },
      );
    if (error instanceof RangeError)
      return Response.json({ error: 'pool is required' }, { status: 400 });
    throw error;
  }
}
