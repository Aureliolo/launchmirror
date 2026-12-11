/**
 * Mid-rank percentile in 0..100: peers below count fully, ties count half.
 * Returns null for an empty cohort, since no rank exists.
 */
export function percentileRank(
  value: number,
  peers: readonly number[],
): number | null {
  if (peers.length === 0) return null;
  let below = 0;
  let equal = 0;
  for (const peer of peers) {
    if (peer < value) below += 1;
    else if (peer === value) equal += 1;
  }
  return ((below + equal / 2) / peers.length) * 100;
}
