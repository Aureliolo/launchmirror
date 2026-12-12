import type { Source } from './evidence';
import { medianOf } from './rank';

export const MAX_COMPARED = 3;

export interface ComparePool {
  readonly address: string;
  readonly name: string;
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

const gap = (a: number, b: number): number => Math.abs(a - b);

/**
 * The leader by 24h volume, the pool launched closest to ours, and the one
 * whose volume is nearest the peers' median. Each is a different pool.
 */
export function pickDefaults(pools: readonly ComparePool[]): string[] {
  const own = pools.find((p) => p.ours);
  const peers = pools
    .filter((p) => !p.ours)
    .sort((a, b) => a.address.localeCompare(b.address));
  const chosen: ComparePool[] = [];
  const take = (best: ComparePool | undefined) => {
    if (best) chosen.push(best);
  };
  const free = () => peers.filter((p) => !chosen.includes(p));
  const by = (list: ComparePool[], score: (p: ComparePool) => number) =>
    list.reduce<ComparePool | undefined>(
      (best, p) => (best === undefined || score(p) < score(best) ? p : best),
      undefined,
    );
  take(by(free(), (p) => -(p.volume24h ?? -Infinity)));
  if (own)
    take(
      by(free(), (p) =>
        gap(Date.parse(p.createdAt), Date.parse(own.createdAt)),
      ),
    );
  const median = medianOf(peers.flatMap((p) => p.volume24h ?? []));
  if (median !== null)
    take(
      by(
        free().filter((p) => p.volume24h !== null),
        (p) => gap(p.volume24h ?? 0, median),
      ),
    );
  return chosen.slice(0, MAX_COMPARED).map((p) => p.address);
}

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
