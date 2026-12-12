import { poolPage, sourcePage, type Source } from '../shared/evidence';
import { cachedGet } from './cache';
import { dig, isValidMint, limited, num, type MirrorEnv } from './mirror';
import type { CgResponse } from './coingecko';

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
  /** Day (ISO date) and holder count, oldest first. */
  readonly points: readonly (readonly [string, number])[];
  readonly source: Source;
}

const MAX_TRADES = 50;

const rows = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/** The side is read from which way the token moved, since a reversed pool reports its own base as the traded token. */
export function parseTrades(
  from: CgResponse,
  mint: string,
  page: string,
): TradeList {
  const trades: Trade[] = [];
  for (const row of rows(dig(from.data, 'data'))) {
    const field = (key: string) => dig(row, 'attributes', key);
    const time = text(field('block_timestamp'));
    const wallet = text(field('tx_from_address'));
    const sold = field('from_token_address') === mint;
    if (time === null || wallet === null) continue;
    trades.push({
      time,
      side: sold ? 'sell' : 'buy',
      usd: num(field('volume_in_usd')) ?? null,
      tokens:
        num(field(sold ? 'from_token_amount' : 'to_token_amount')) ?? null,
      priceUsd:
        num(field(sold ? 'price_from_in_usd' : 'price_to_in_usd')) ?? null,
      wallet,
      tx: text(field('tx_hash')),
    });
  }
  trades.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  return {
    trades: trades.slice(0, MAX_TRADES),
    source: { endpoint: from.endpoint, fetchedAt: from.fetchedAt, page },
  };
}

export function parseHolderTrend(
  from: CgResponse,
  page: string,
): HolderTrend | null {
  const points: [string, number][] = [];
  for (const row of rows(
    dig(from.data, 'data', 'attributes', 'token_holders_list'),
  )) {
    const [time, count] = rows(row);
    const n = num(count);
    if (typeof time === 'string' && n !== undefined)
      points.push([time.slice(0, 10), n]);
  }
  return points.length < 2
    ? null
    : {
        points,
        source: { endpoint: from.endpoint, fetchedAt: from.fetchedAt, page },
      };
}

const TOKEN = '/onchain/networks/solana/tokens';

/** The main pool's latest trades, fetched only when the page asks. */
export async function handleTrades(
  request: Request,
  env: MirrorEnv,
  fetchFn: typeof fetch = fetch,
): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const [mint, pool] = [query.get('mint') ?? '', query.get('pool') ?? ''];
  if (!isValidMint(mint) || !isValidMint(pool))
    return Response.json({ error: 'invalid trades request' }, { status: 400 });
  return limited(request, async () =>
    parseTrades(
      await cachedGet(
        env.WATCH,
        env,
        `/onchain/networks/solana/pools/${pool}/trades`,
        {},
        fetchFn,
      ),
      mint,
      poolPage(pool),
    ),
  );
}

/** Holder counts for the last 30 days, fetched only when the Holders tab opens. */
export async function handleHolderTrend(
  request: Request,
  env: MirrorEnv,
  fetchFn: typeof fetch = fetch,
): Promise<Response> {
  const mint = new URL(request.url).searchParams.get('mint') ?? '';
  if (!isValidMint(mint))
    return Response.json({ error: 'invalid mint' }, { status: 400 });
  return limited(request, async () =>
    parseHolderTrend(
      await cachedGet(
        env.WATCH,
        env,
        `${TOKEN}/${mint}/holders_chart`,
        { days: 30 },
        fetchFn,
      ),
      sourcePage(mint, null),
    ),
  );
}
