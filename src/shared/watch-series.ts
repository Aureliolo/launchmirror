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

/** Fewer readings than this are drawn as points, since a line or area through them would pose as a trend. */
export const FEW_SAMPLES = 5;
export const showsLine = (readings: number): boolean => readings >= FEW_SAMPLES;

/** Near the limit from this share of it, the rule's bar turns amber. */
export const NEAR_LIMIT = 0.4;

export function ruleLevel(fired: boolean, near: number): '' | 'warn' | 'bad' {
  if (fired || near >= 1) return 'bad';
  return near >= NEAR_LIMIT ? 'warn' : '';
}

const SEEDED_LABEL_PX = 170;

/** The name of the grey band of seeded days, shortened when the band is narrow. */
export const seededLabel = (bandPx: number): string =>
  bandPx >= SEEDED_LABEL_PX ? 'Seeded days, from before the watch' : 'Seeded';

const MIN_SPAN = 10;
const STEPS = [1, 2, 5, 10];

/** An axis fitted to the data with round ticks, at most four steps. It stops at zero when the data starts there, and never forces zero in. */
export function fittedAxis(values: readonly number[]): {
  lo: number;
  hi: number;
  ticks: number[];
} {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const grow = Math.max(0, MIN_SPAN - (max - min)) / 2;
  const pad = (max - min) * 0.06;
  const lo0 = min === 0 ? 0 : min - grow - pad;
  const hi0 = max === 0 ? 0 : max + grow + pad;
  const raw = Math.max(hi0 - lo0, MIN_SPAN) / 4;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = base * (STEPS.find((n) => n * base >= raw) ?? 10);
  const lo = Math.floor(lo0 / step) * step;
  const hi = Math.max(Math.ceil(hi0 / step) * step, lo + step);
  const ticks: number[] = [];
  for (let tick = lo; tick <= hi + step / 2; tick += step) ticks.push(tick);
  return { lo, hi, ticks };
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
