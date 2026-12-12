/** Middle value, or the mean of the two middle ones. Returns null for no values. */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? hi : ((sorted[mid - 1] ?? 0) + hi) / 2;
}

/** Whether a pool had any trade in the last day, the test for a peer worth ranking against. */
/** Fewest active peers a rank or a side-by-side comparison needs. */
export const MIN_ACTIVE_PEERS = 3;

export const hasTraded = (pool: {
  readonly transactions24h?: number | null | undefined;
  readonly volume24h?: number | null | undefined;
}): boolean => (pool.transactions24h ?? 0) > 0 || (pool.volume24h ?? 0) > 0;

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
