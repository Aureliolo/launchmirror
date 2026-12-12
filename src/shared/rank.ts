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
