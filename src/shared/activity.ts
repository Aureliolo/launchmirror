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
}

/** One row for the snapshot and one per alert it raised. */
export function activityRows(
  mint: string,
  at: string,
  alerts: readonly Alert[],
): ActivityRow[] {
  return [
    { at, mint, text: SNAPSHOT_TEXT },
    ...alerts.map((alert) => ({ at, mint, text: ALERT_TEXT[alert.kind] })),
  ];
}

/** Newest first. Rows of one run keep their order, with the last one on top. */
export function mergeActivity(
  existing: readonly ActivityRow[],
  fresh: readonly ActivityRow[],
): ActivityRow[] {
  return [...fresh.toReversed(), ...existing].slice(0, ACTIVITY_LIMIT);
}

export const shortMint = (mint: string): string =>
  mint.length > 10 ? `${mint.slice(0, 4)}...${mint.slice(-4)}` : mint;
