import type { Alert, AlertKind } from './watch-diff';

/** Percent change of a value from the first value of its series, or undefined when there is no usable base. */
export function percentFrom(
  base: number | undefined,
  value: number,
): number | undefined {
  return base === undefined || base <= 0
    ? undefined
    : ((value - base) / base) * 100;
}

/** The first value that is present, which a series is measured from. */
export const baseOf = (values: readonly (number | undefined)[]) =>
  values.find((value) => value !== undefined);

const MIN_SPAN = 10;

/** Three round ticks that cover the axis, so labels read 7,000 and 7,500 and never 7,514. */
export function niceAxis(
  lo: number,
  hi: number,
): { lo: number; hi: number; step: number } {
  const raw = Math.max((hi - lo) / 2, 1);
  const base = 10 ** Math.floor(Math.log10(raw));
  let step = base * ([1, 2, 2.5, 5, 10].find((n) => n * base >= raw) ?? 10);
  let floor = Math.floor(lo / step) * step;
  while (floor + 2 * step < hi) {
    step *= 2;
    floor = Math.floor(lo / step) * step;
  }
  return { lo: floor, hi: floor + 2 * step, step };
}

/** One axis for every series: it holds zero and spans at least ten points, so a small drift stays small. */
export function percentAxis(changes: readonly number[]) {
  const lo = Math.min(0, ...changes);
  const hi = Math.max(0, ...changes);
  const grow = Math.max(0, MIN_SPAN - (hi - lo)) / 2;
  const pad = (hi - lo) * 0.08;
  return niceAxis(lo - grow - pad, hi + grow + pad);
}

/** Seeded points that no snapshot replaces, which are the ones the table shows as seeded. */
export function visibleSeeded<T extends { readonly day: string }>(
  seeded: readonly T[],
  snapshots: readonly { readonly day: string }[],
): T[] {
  const taken = new Set(snapshots.map((snapshot) => snapshot.day));
  return seeded.filter((point) => !taken.has(point.day));
}

/** The day of a fired alert, the last ten characters of its figure id. */
export const alertDay = (alert: Alert): string => alert.after.id.slice(-10);

/** The latest day a rule fired, or undefined when it never did. */
export function lastFired(
  alerts: readonly Alert[],
  kind: AlertKind,
): string | undefined {
  return alerts
    .filter((alert) => alert.kind === kind)
    .map(alertDay)
    .sort()
    .at(-1);
}
