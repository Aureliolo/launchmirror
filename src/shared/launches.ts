import type { Source } from './evidence';

export interface Launch {
  readonly mint: string;
  readonly name: string;
  readonly symbol: string | null;
  readonly image: string | null;
  readonly dex: string;
  readonly createdAt: string | null;
  readonly liquidityUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly changeH24Pct: number | null;
}

export interface LaunchList {
  readonly launches: readonly Launch[];
  readonly source: Source;
}

const MINUTE_MS = 60_000;

const DAY_MS = 24 * 60 * MINUTE_MS;

/** A pool under a day old has no 24h window of its own, so its change runs from launch. */
export function isNewToday(createdAt: string | null, now: number): boolean {
  const created = createdAt === null ? Number.NaN : Date.parse(createdAt);
  return !Number.isNaN(created) && now - created < DAY_MS;
}

/** How long ago a pool was created, in the largest whole unit. */
export function ageText(createdAt: string | null, now: number): string {
  const created = createdAt === null ? Number.NaN : Date.parse(createdAt);
  if (Number.isNaN(created)) return '';
  const minutes = Math.max(0, Math.floor((now - created) / MINUTE_MS));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${String(minutes)} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} h ago`;
  return `${String(Math.floor(hours / 24))} d ago`;
}
