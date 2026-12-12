import type { Figure, Source } from './evidence';

export interface HolderShare {
  readonly address: string;
  /** Percent of supply, 0 to 100. */
  readonly share: number;
  /** CoinGecko's label for pool or vault addresses, null for plain wallets. */
  readonly label?: string | null;
}

export interface Snapshot {
  /** UTC day, YYYY-MM-DD. */
  readonly day: string;
  readonly liquidityUsd: number;
  readonly volume24hUsd: number;
  readonly fdvUsd: number;
  readonly holders: number;
  readonly top: readonly HolderShare[];
  /** Absent on snapshots stored before the name and logo were kept. */
  readonly name?: string;
  readonly symbol?: string;
  readonly image?: string;
  readonly sources: {
    readonly pools: Source;
    readonly info: Source;
    readonly topHolders: Source;
  };
}

export type AlertKind =
  'wallet-share-up' | 'liquidity-down' | 'holders-down' | 'top10-share-up';

export interface Alert {
  readonly kind: AlertKind;
  readonly wallet?: string;
  readonly before: Figure;
  readonly after: Figure;
}

/** Liquidity is always the token-wide total across its pools, never the main pool alone. */
export const LIQUIDITY_LABEL = 'Liquidity (whole token)';

export const THRESHOLDS = {
  walletSharePoints: 5,
  liquidityDrop: 0.3,
  holdersDrop: 0.1,
  top10SharePoints: 10,
} as const;

// Rounding keeps differences of decimal shares from landing just under a threshold.
const round = (value: number): number => Math.round(value * 1e9) / 1e9;

const TOP_SIZE = 10;

// Labelled addresses are pools or vaults, whose share rises when holders sell.
const wallets = (snapshot: Snapshot): HolderShare[] =>
  snapshot.top.filter((holder) => holder.label == null);

export const topShare = (snapshot: Snapshot): number =>
  wallets(snapshot).reduce((sum, holder) => sum + holder.share, 0);

function figures(
  id: string,
  label: string,
  unit: string,
  prev: { day: string; source: Source; value: number },
  next: { day: string; source: Source; value: number },
): Pick<Alert, 'before' | 'after'> {
  const figure = (side: typeof prev, which: string): Figure => ({
    id: `${id}.${which}.${side.day}`,
    value: side.value,
    label,
    unit,
    source: side.source,
  });
  return { before: figure(prev, 'before'), after: figure(next, 'after') };
}

export interface ReplayedAlert {
  readonly from: string;
  readonly to: string;
  readonly alert: Alert;
}

/** A seeded history holds only holder counts, so the holders rule is the one that can fire. */
export function replayHolders(
  points: readonly { readonly day: string; readonly holders: Figure }[],
): ReplayedAlert[] {
  const snapshot = (point: (typeof points)[number]): Snapshot => {
    const source = point.holders.source;
    return {
      day: point.day,
      liquidityUsd: 0,
      volume24hUsd: 0,
      fdvUsd: 0,
      holders: point.holders.value,
      top: [],
      sources: { pools: source, info: source, topHolders: source },
    };
  };
  const ordered = [...points].sort((a, b) => a.day.localeCompare(b.day));
  return ordered.flatMap((point, index) => {
    const next = ordered[index + 1];
    if (next === undefined) return [];
    return diffSnapshots(snapshot(point), snapshot(next)).map((alert) => ({
      from: point.day,
      to: next.day,
      alert,
    }));
  });
}

/** A wallet outside a full top 10 held at most the rank 10 share, never 0. */
function shareBefore(prev: Snapshot): (address: string) => {
  known: boolean;
  share: number;
} {
  const previousShare = new Map(prev.top.map((h) => [h.address, h.share]));
  const outsideBound =
    prev.top.length >= TOP_SIZE ? Math.min(...prev.top.map((h) => h.share)) : 0;
  return (address) => {
    const known = previousShare.get(address);
    return { known: known !== undefined, share: known ?? outsideBound };
  };
}

export interface Measures {
  /** Fraction of liquidity lost, negative when it grew. */
  readonly liquidityDrop: number | null;
  readonly holdersDrop: number | null;
  /** Points of supply the top 10 wallets gained. */
  readonly top10Rise: number;
  /** The largest points of supply any one wallet gained. */
  readonly walletRise: number;
}

/** How far each rule's measure sits from its threshold between two snapshots. */
export function measure(prev: Snapshot, next: Snapshot): Measures {
  const before = shareBefore(prev);
  return {
    liquidityDrop:
      prev.liquidityUsd > 0
        ? round((prev.liquidityUsd - next.liquidityUsd) / prev.liquidityUsd)
        : null,
    holdersDrop:
      prev.holders > 0
        ? round((prev.holders - next.holders) / prev.holders)
        : null,
    top10Rise: round(topShare(next) - topShare(prev)),
    walletRise: round(
      Math.max(
        0,
        ...wallets(next).map((h) => h.share - before(h.address).share),
      ),
    ),
  };
}

export function diffSnapshots(prev: Snapshot, next: Snapshot): Alert[] {
  const alerts: Alert[] = [];
  const shareOf = shareBefore(prev);

  for (const holder of wallets(next)) {
    const { known, share: wasShare } = shareOf(holder.address);
    if (round(holder.share - wasShare) >= THRESHOLDS.walletSharePoints) {
      alerts.push({
        kind: 'wallet-share-up',
        wallet: holder.address,
        ...figures(
          `wallet.${holder.address}`,
          !known && wasShare > 0
            ? `Share held by ${holder.address} (entered the top 10, before is an upper bound)`
            : `Share held by ${holder.address}`,
          '%',
          {
            day: prev.day,
            source: prev.sources.topHolders,
            value: wasShare,
          },
          {
            day: next.day,
            source: next.sources.topHolders,
            value: holder.share,
          },
        ),
      });
    }
  }

  if (
    prev.liquidityUsd > 0 &&
    round((prev.liquidityUsd - next.liquidityUsd) / prev.liquidityUsd) >=
      THRESHOLDS.liquidityDrop
  ) {
    alerts.push({
      kind: 'liquidity-down',
      ...figures(
        'liquidity',
        LIQUIDITY_LABEL,
        'USD',
        { day: prev.day, source: prev.sources.pools, value: prev.liquidityUsd },
        { day: next.day, source: next.sources.pools, value: next.liquidityUsd },
      ),
    });
  }

  if (
    prev.holders > 0 &&
    round((prev.holders - next.holders) / prev.holders) >=
      THRESHOLDS.holdersDrop
  ) {
    alerts.push({
      kind: 'holders-down',
      ...figures(
        'holders',
        'Holders',
        'holders',
        { day: prev.day, source: prev.sources.info, value: prev.holders },
        { day: next.day, source: next.sources.info, value: next.holders },
      ),
    });
  }

  const before = topShare(prev);
  const after = topShare(next);
  if (round(after - before) >= THRESHOLDS.top10SharePoints) {
    alerts.push({
      kind: 'top10-share-up',
      ...figures(
        'top10',
        'Top 10 holders share',
        '%',
        {
          day: prev.day,
          source: prev.sources.topHolders,
          value: round(before),
        },
        {
          day: next.day,
          source: next.sources.topHolders,
          value: round(after),
        },
      ),
    });
  }
  return alerts;
}
