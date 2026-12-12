import type { Source } from './evidence';
import { hasTraded } from './rank';

export const MAX_COMPARED = 3;

export interface ComparePool {
  readonly address: string;
  readonly name: string;
  /** The base token's mint, which tells apart pools that share a name. */
  readonly mint: string | null;
  readonly createdAt: string;
  readonly ours: boolean;
  readonly liquidity: number | null;
  readonly volume24h: number | null;
  readonly fdv: number | null;
  readonly transactions24h: number | null;
  readonly uniqueTraders24h: number | null;
  readonly priceChange24h: number | null;
}

/** A pool's last 24 hours as 15-minute closes, oldest first: Unix seconds and USD. */
export interface CompareSeries {
  readonly address: string;
  readonly points: readonly (readonly [number, number])[];
  readonly source: Source;
}

export interface CompareResult {
  readonly pool: string;
  readonly window: { readonly from: string; readonly to: string };
  readonly truncated: boolean;
  /** Ours first, then the peers by 24h volume, highest first. */
  readonly pools: readonly ComparePool[];
  /** The compared peers' addresses, in column order. */
  readonly selected: readonly string[];
  /** Ours and each compared peer whose chart CoinGecko returned. */
  readonly series: readonly CompareSeries[];
  /** Where the pool figures came from: the peer list and our own pool. */
  readonly sources: { readonly peers: Source; readonly own: Source };
  readonly status: 'ok' | 'too_small';
}

export interface StripMark {
  readonly address: string;
  readonly name: string;
  /** 0 is the weakest pool of the set on the metric and 1 the best. */
  readonly at: number;
}

/** Where each side-by-side peer sits on a rank strip, from the pools that have the metric. */
export function stripMarks(
  data: Pick<CompareResult, 'pools' | 'selected'>,
  metric: string,
): StripMark[] {
  const key = (
    [
      'liquidity',
      'volume24h',
      'fdv',
      'transactions24h',
      'uniqueTraders24h',
      'priceChange24h',
    ] as const
  ).find((k) => k === metric);
  if (key === undefined) return [];
  const values = data.pools
    .filter((p) => p.ours || hasTraded(p))
    .flatMap((p) => p[key] ?? []);
  if (values.length < 2) return [];
  return data.selected.flatMap((address) => {
    const pool = data.pools.find((p) => p.address === address);
    const value = pool?.[key];
    if (!pool || value === null || value === undefined) return [];
    const below = values.filter((v) => v < value).length;
    return [
      {
        address,
        name: pool.name.split(' / ')[0] ?? pool.name,
        at: below / (values.length - 1),
      },
    ];
  });
}

/** A pool whose fully diluted value is below its liquidity has a broken figure. */
export const fdvBelowLiquidity = (pool: ComparePool): boolean =>
  pool.fdv !== null && pool.liquidity !== null && pool.fdv < pool.liquidity;

/**
 * Peers worth setting beside ours, best first: the active pool just above
 * ours on liquidity, the one just below, then the rest by closeness. Idle
 * pools and pools with an impossible FDV are left out.
 */
export function defaultCandidates(pools: readonly ComparePool[]): string[] {
  const own = pools.find((p) => p.ours);
  const peers = pools
    .filter((p) => !p.ours && hasTraded(p) && !fdvBelowLiquidity(p))
    .sort((a, b) => a.address.localeCompare(b.address));
  const reference = own?.liquidity ?? null;
  if (reference === null || reference <= 0)
    return peers
      .sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0))
      .map((p) => p.address);
  const distance = (p: ComparePool): number =>
    Math.abs(Math.log((p.liquidity ?? 0) / reference));
  const sized = peers
    .filter((p) => (p.liquidity ?? 0) > 0)
    .sort((a, b) => distance(a) - distance(b));
  const above = sized.find((p) => (p.liquidity ?? 0) >= reference);
  const below = sized.find((p) => (p.liquidity ?? 0) < reference);
  const first = [above, below].flatMap((p) => p ?? []);
  return [...first, ...sized.filter((p) => !first.includes(p))].map(
    (p) => p.address,
  );
}

export const pickDefaults = (pools: readonly ComparePool[]): string[] =>
  defaultCandidates(pools).slice(0, MAX_COMPARED);

/** Round, evenly spaced values that enclose low to high, about count of them. */
export function niceTicks(low: number, high: number, count = 5): number[] {
  const span = high - low || Math.abs(high) || 1;
  const rough = span / (count - 1);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 5, 10].map((f) => f * magnitude).find((s) => s >= rough) ??
    10 * magnitude;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.max(Math.ceil(high / step - 1e-9), first + 1);
  return Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  );
}

/** Each close as a percent move from the first close, so pools of any price share one axis. */
export function percentSeries(
  points: readonly (readonly [number, number])[],
): [number, number][] {
  const start = points[0]?.[1];
  if (start === undefined || start <= 0) return [];
  return points.map(([time, close]) => [time, (close / start - 1) * 100]);
}
