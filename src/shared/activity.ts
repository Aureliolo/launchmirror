import type { Alert, AlertKind } from './watch-diff';

export const ACTIVITY_LIMIT = 10;

export const SNAPSHOT_TEXT = 'Snapshot taken';

export const ALERT_TEXT: Readonly<Record<AlertKind, string>> = {
  'wallet-share-up': 'A wallet now holds a larger share',
  'liquidity-down': 'Liquidity fell',
  'holders-down': 'Holders fell',
  'top10-share-up': 'The top 10 wallets hold more',
};

export interface ActivityRow {
  /** ISO time of the run. */
  readonly at: string;
  readonly mint: string;
  readonly text: string;
  /** The token's name, ticker and logo, filled in by the worker when it serves the log. */
  readonly name?: string;
  readonly symbol?: string;
  readonly image?: string;
}

export interface TokenLabel {
  readonly name?: string;
  readonly image?: string;
}

/** One row for the snapshot and one per alert it raised. */
export function activityRows(
  mint: string,
  at: string,
  alerts: readonly Alert[],
  token: TokenLabel = {},
): ActivityRow[] {
  const label = {
    ...(token.name === undefined ? {} : { name: token.name }),
    ...(token.image === undefined ? {} : { image: token.image }),
  };
  return [
    { at, mint, text: SNAPSHOT_TEXT, ...label },
    ...alerts.map((alert) => ({
      at,
      mint,
      text: ALERT_TEXT[alert.kind],
      ...label,
    })),
  ];
}

/** Newest first. Rows of one run keep their order, with the last one on top. */
export function mergeActivity(
  existing: readonly ActivityRow[],
  fresh: readonly ActivityRow[],
): ActivityRow[] {
  return [...fresh.toReversed(), ...existing].slice(0, ACTIVITY_LIMIT);
}

/**
 * The rolling log first, since its rows carry the exact run time, then rows rebuilt
 * from the watch store that the log lacks. One row per mint, day and text.
 */
export function withStored(
  logged: readonly ActivityRow[],
  stored: readonly ActivityRow[],
  pinned: readonly string[] = [],
): ActivityRow[] {
  const key = (row: ActivityRow): string =>
    `${row.mint}|${row.at.slice(0, 10)}|${row.text}`;
  const known = new Set(logged.map(key));
  const merged = [
    ...logged,
    ...stored.filter((row) => !known.has(key(row))),
  ].sort((a, b) => b.at.localeCompare(a.at));
  // The newest row of each pinned token stays, however busy the other tokens are.
  const kept = pinned.flatMap(
    (mint) => merged.find((r) => r.mint === mint) ?? [],
  );
  return [...kept, ...merged.filter((row) => !kept.includes(row))]
    .slice(0, ACTIVITY_LIMIT)
    .sort((a, b) => b.at.localeCompare(a.at));
}

export const shortMint = (mint: string): string =>
  mint.length > 10 ? `${mint.slice(0, 4)}...${mint.slice(-4)}` : mint;
