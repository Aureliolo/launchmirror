import type { ComparePool } from './compare';
import type { Figure } from './evidence';
import { rankAmong } from './rank';

/** The mirror figure that holds each ranked metric for the main pool. */
const MIRROR_FIGURE: Readonly<Record<string, readonly string[]>> = {
  liquidity: ['liquidity_usd'],
  volume24h: ['volume_24h_usd'],
  fdv: ['fdv_usd'],
  transactions24h: ['buys_24h', 'sells_24h'],
  uniqueTraders24h: ['unique_traders_24h'],
  priceChange24h: ['price_change_24h_pct'],
};

const mirrorFigure = (
  metric: string,
  mirror: readonly Figure[],
):
  { readonly value: number; readonly source: Figure['source'] } | undefined => {
  const parts = (MIRROR_FIGURE[metric] ?? []).map((id) =>
    mirror.find((f) => f.id === id),
  );
  const [head] = parts;
  return head === undefined || parts.some((f) => f === undefined)
    ? undefined
    : {
        value: parts.reduce((sum, f) => sum + (f?.value ?? 0), 0),
        source: head.source,
      };
};

/**
 * Our own value of every ranked metric, taken from the page's main pool
 * snapshot so one figure shows one value. A second read of the pool a minute
 * later would differ. Peer values and medians stay as the cohort read them,
 * and each rank is worked out again against those peers with our value.
 */
export function ownFromMirror<
  C extends {
    readonly owns?: Readonly<Record<string, Figure>>;
    readonly ranks: readonly Figure[];
    readonly peerValues?: Readonly<Record<string, readonly number[]>>;
  },
>(cohort: C, mirror: readonly Figure[]): C {
  if (cohort.owns === undefined) return cohort;
  const metricOf = (rankId: string) =>
    /^cohort\.(.+)\.rank$/.exec(rankId)?.[1] ?? '';
  const owns = Object.fromEntries(
    Object.entries(cohort.owns).map(([rankId, own]) => {
      const found = mirrorFigure(metricOf(rankId), mirror);
      return [rankId, found ? { ...own, ...found } : own];
    }),
  );
  const ranks = cohort.ranks.map((rank) => {
    const own = owns[rank.id];
    const peers = cohort.peerValues?.[rank.id];
    const placed = own && peers ? rankAmong(own.value, peers) : null;
    return placed
      ? { ...rank, value: placed.position, outOf: placed.outOf }
      : rank;
  });
  return { ...cohort, owns, ranks };
}

const POOL_KEY = {
  liquidity: 'liquidity',
  volume24h: 'volume24h',
  fdv: 'fdv',
  transactions24h: 'transactions24h',
  uniqueTraders24h: 'uniqueTraders24h',
  priceChange24h: 'priceChange24h',
} as const satisfies Record<string, keyof ComparePool>;

/** Puts the page's main pool snapshot into our row of a side-by-side comparison. */
export function compareFromMirror<
  C extends { readonly pools: readonly ComparePool[] },
>(data: C, mirror: readonly Figure[]): C {
  return {
    ...data,
    pools: data.pools.map((pool) => {
      if (!pool.ours) return pool;
      const own: Record<string, number> = {};
      for (const key of Object.keys(POOL_KEY)) {
        const found = mirrorFigure(key, mirror);
        if (found) own[key] = found.value;
      }
      return { ...pool, ...own };
    }),
  };
}
