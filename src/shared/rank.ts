/** Middle value, or the mean of the two middle ones. Returns null for no values. */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? hi : ((sorted[mid - 1] ?? 0) + hi) / 2;
}

/** Fewest live peers a rank or a side-by-side comparison needs. */
export const MIN_ACTIVE_PEERS = 3;

/** Fewest comparable peers a rank is worth stating. A thinner set is reported as too thin to rank. */
export const MIN_RANKED_PEERS = 20;

/** A pool trading less than this in a day is dust, and a rank against it says nothing. */
export const MIN_LIVE_VOLUME_USD = 1000;

/** Whether a pool is live enough to rank against. */
export const isLivePeer = (pool: {
  readonly volume24h?: number | null | undefined;
}): boolean => (pool.volume24h ?? 0) >= MIN_LIVE_VOLUME_USD;

/** Where a value sits on a strip from 0 (lowest) to 1 (highest), on a log axis when every value is positive and the metric is not a signed change. */
export function stripAxis(
  values: readonly number[],
  signed: boolean,
): (value: number) => number {
  const log = !signed && values.every((v) => v > 0);
  const scale = (v: number) => (log ? Math.log10(v) : v);
  const [lo, hi] = [
    Math.min(...values.map(scale)),
    Math.max(...values.map(scale)),
  ];
  return (value) =>
    hi === lo ? 0.5 : Math.min(1, Math.max(0, (scale(value) - lo) / (hi - lo)));
}

/**
 * Position of value among peers, 1 being the highest, and the field size
 * counting the value itself. A tie counts against the value, so a rank is
 * never better than the data shows. Returns null for an empty cohort.
 */
export function rankAmong(
  value: number,
  peers: readonly number[],
): { readonly position: number; readonly outOf: number } | null {
  if (peers.length === 0) return null;
  return {
    position: 1 + peers.filter((peer) => peer >= value).length,
    outOf: peers.length + 1,
  };
}
