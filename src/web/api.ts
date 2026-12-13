import type { Figure, Source } from '../shared/evidence';
import type { ActivityRow } from '../shared/activity';
import type { Alert, Snapshot } from '../shared/watch-diff';
import type { CompareResult } from '../shared/compare';
import type { LaunchList } from '../shared/launches';
import type { SearchList } from '../shared/search';

export type Cluster = 'mainnet-beta' | 'devnet';

export interface Mirror {
  readonly mint: string;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly image: string | null;
  readonly launchpad: {
    readonly dexId: string | null;
    readonly graduated: boolean | null;
    readonly graduationPct?: number | null;
  };
  readonly links?: Links;
  readonly safety?: {
    readonly mintAuthority: Authority;
    readonly freezeAuthority: Authority;
    readonly source: Source;
  };
  readonly holders?: HolderList | null;
  readonly mainPool: {
    readonly address: string;
    readonly dex: string | null;
    readonly createdAt: string | null;
  } | null;
  /** The token's first pool, from the pools read. */
  readonly createdAt?: string | null;
  /** True when the pools read was cut at one page, so the token may be older. */
  readonly createdAtIsFloor?: boolean;
  readonly figures: readonly Figure[];
  readonly skipped: readonly string[];
  readonly chart?: Chart | null;
  readonly activity?: TradingActivity | null;
  readonly pools?: PoolList | null;
}

export interface Authority {
  readonly state: 'revoked' | 'present' | 'unknown';
  readonly address: string | null;
}

export interface Links {
  readonly websites: readonly string[];
  readonly twitter: string | null;
  readonly telegram: string | null;
  readonly discord: string | null;
}

export interface HolderRow {
  readonly rank: number;
  readonly address: string;
  readonly label: string | null;
  readonly sharePct: number;
}

export interface HolderList {
  readonly rows: readonly HolderRow[];
  readonly source: Source;
}

export interface Trade {
  readonly time: string;
  readonly side: 'buy' | 'sell';
  readonly usd: number | null;
  readonly tokens: number | null;
  readonly priceUsd: number | null;
  readonly wallet: string;
  readonly tx: string | null;
}

export interface TradeList {
  readonly trades: readonly Trade[];
  readonly source: Source;
}

export interface HolderTrend {
  readonly points: readonly (readonly [string, number])[];
  readonly source: Source;
}

export interface Chart {
  /** Unix seconds and USD close, oldest first. */
  readonly points: readonly (readonly [number, number])[];
  /** USD volume of each candle, in the order of points. */
  readonly volumes?: readonly number[];
  /** Open, high and low of each candle, in the order of points. */
  readonly ohlc?: readonly (readonly [number, number, number])[];
  readonly source: Source;
}

/** One trading window of the main pool. A figure CoinGecko did not send is null. */
export interface TradingWindow {
  readonly window: string;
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
  readonly baseMint: string | null;
  readonly quoteMint: string | null;
  readonly implausible?: boolean;
}

export interface PoolList {
  readonly pools: readonly PoolRow[];
  readonly source: Source;
}

export interface CohortResult {
  readonly dex: string;
  readonly window: { readonly from: string; readonly to: string };
  /** The peers that traded in the last day, which every rank is against. */
  readonly peers: Figure;
  readonly launched: Figure;
  readonly capped: boolean;
  readonly incomplete?: boolean;
  /** Pools left out because a bigger pool of the same token is a peer already. */
  readonly duplicates?: number;
  /** The half window first read, when too few peers traded and the read widened itself. */
  readonly widenedFrom?: number | null;
  /** The next wider half window that can be read in full, absent or null when there is none. */
  readonly wider?: {
    readonly halfMinutes: number;
    readonly label: string;
  } | null;
  readonly ranks: readonly Figure[];
  readonly medians: Readonly<Record<string, Figure>>;
  readonly owns?: Readonly<Record<string, Figure>>;
  readonly peerValues?: Readonly<Record<string, readonly number[]>>;
  readonly status: 'ranked' | 'too_small';
  /** Too few comparable peers to state a rank, even after widening. */
  readonly thin?: boolean;
}

export interface SeededPoint {
  readonly day: string;
  readonly seeded: true;
  readonly holders: Figure;
}

export interface WatchData {
  readonly mint: string;
  /** ISO time the token joined the watch, absent for tokens added before it was stored. */
  readonly since?: string;
  readonly seeded: readonly SeededPoint[];
  readonly snapshots: readonly Snapshot[];
  readonly alerts: readonly Alert[];
}

/** Wallet signing sits behind this so tests can swap in a fake. */
export interface WalletChoice {
  readonly name: string;
}

export interface MemoSigner {
  readonly wallets: () => readonly WalletChoice[];
  /** Calls back when a wallet registers or leaves, and returns the unsubscribe. */
  readonly onWalletsChange?: (listener: () => void) => () => void;
  /** Asks the wallet to connect and resolves the address it shares. */
  readonly connect: (wallet: WalletChoice) => Promise<string>;
  /** Signs the memo for this mint and update text and resolves the base58 signature. */
  readonly sign: (
    wallet: WalletChoice,
    cluster: Cluster,
    mint: string,
    text: string,
  ) => Promise<string>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly lastCheckedAt?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const NOT_FOUND = 'CoinGecko has no data for that token.';

function plain(status: number): string {
  if (status === 400) return 'That request was not valid. Check the address.';
  if (status === 404) return NOT_FOUND;
  if (status === 429 || status === 503)
    return 'Too many requests right now. Wait a minute and try again.';
  return 'CoinGecko or the network did not answer. Try again in a moment.';
}

async function request<T>(
  fetchFn: typeof fetch,
  path: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetchFn(path, init);
  } catch {
    throw new ApiError(0, plain(0));
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: unknown;
      lastCheckedAt?: unknown;
    } | null;
    const detail = typeof body?.error === 'string' ? body.error : '';
    // A 500 with a message is a setup fault the server names itself, such as a missing key.
    const message =
      response.status === 500 && detail
        ? detail
        : plain(response.status) + (detail ? ` (${detail})` : '');
    throw new ApiError(
      response.status,
      message,
      typeof body?.lastCheckedAt === 'string' ? body.lastCheckedAt : undefined,
    );
  }
  return await response.json();
}

const q = (params: Record<string, string>): string =>
  new URLSearchParams(params).toString();

export const getMirror = (fetchFn: typeof fetch, mint: string) =>
  request<Mirror>(fetchFn, `/api/mirror?${q({ mint })}`);

/** The main pool's last hour or 6 hours as minute candles, 7 days as hourly or 30 days as 4-hour ones, null when the pool has too few candles. */
export const getChart = (
  fetchFn: typeof fetch,
  mint: string,
  pool: string,
  range: '1h' | '6h' | '7d' | '30d',
) => request<Chart | null>(fetchFn, `/api/chart?${q({ mint, pool, range })}`);

export const getTrades = (fetchFn: typeof fetch, mint: string, pool: string) =>
  request<TradeList>(fetchFn, `/api/trades?${q({ mint, pool })}`);

/** Null when CoinGecko has too few days of history. */
export const getHolderTrend = (fetchFn: typeof fetch, mint: string) =>
  request<HolderTrend | null>(fetchFn, `/api/holders-trend?${q({ mint })}`);

/** Resolves null when the worker does not serve the cohort route, so the page hides the section. */
export const getCohort = (
  fetchFn: typeof fetch,
  pool: NonNullable<Mirror['mainPool']>,
  half: number | null = null,
): Promise<CohortResult | null> =>
  request<CohortResult | null>(
    fetchFn,
    `/api/cohort?${q({ dex: pool.dex ?? '', created: pool.createdAt ?? '', pool: pool.address, ...(half === null ? {} : { half: String(half) }) })}`,
  ).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  });

/** peers null asks for the default three. */
export const getCompare = (
  fetchFn: typeof fetch,
  pool: string,
  peers: readonly string[] | null,
  half: number | null = null,
) =>
  request<CompareResult>(
    fetchFn,
    `/api/compare?${q({ pool, ...(peers === null ? {} : { peers: peers.join(',') }), ...(half === null ? {} : { half: String(half) }) })}`,
  );

/** Resolves null when the mint is not on the watch list. */
export const getWatch = (fetchFn: typeof fetch, mint: string) =>
  request<WatchData | null>(fetchFn, `/api/watch?${q({ mint })}`);

/** Name or ticker search on Solana, one call per submit. */
export const getSearch = (fetchFn: typeof fetch, query: string) =>
  request<SearchList>(fetchFn, `/api/search?${q({ q: query })}`);

export const getLaunches = (fetchFn: typeof fetch) =>
  request<LaunchList>(fetchFn, '/api/launches');

export const getActivity = (fetchFn: typeof fetch) =>
  request<{ rows: readonly ActivityRow[] }>(fetchFn, '/api/activity');

export const addWatch = (fetchFn: typeof fetch, mint: string) =>
  request<{ added: boolean }>(fetchFn, '/api/watch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mint }),
  });

export const runWatch = (fetchFn: typeof fetch, mint: string) =>
  request<{ alerts: readonly Alert[] }>(
    fetchFn,
    `/api/watch/run?${q({ mint })}`,
    { method: 'POST' },
  );
