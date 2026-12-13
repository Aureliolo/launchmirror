import type { Source } from './evidence';
import { isLivePeer, stripAxis } from './rank';

export const MAX_COMPARED = 3;

export interface ComparePool {
  readonly address: string;
  readonly name: string;
  /** The base token's mint, which tells apart pools that share a name. */
  readonly mint: string | null;
  readonly createdAt: string;
  readonly ours: boolean;
  readonly liquidity: number | null;
  readonly volume24h: number | null;
  readonly fdv: number | null;
  readonly transactions24h: number | null;
  readonly uniqueTraders24h: number | null;
  readonly priceChange24h: number | null;
  /** CoinGecko's image of the base token, set for the peers set side by side. */
  readonly image?: string | null;
}

/** A pool's last 24 hours as 15-minute closes, oldest first: Unix seconds and USD. */
export interface CompareSeries {
  readonly address: string;
  readonly points: readonly (readonly [number, number])[];
  readonly source: Source;
}

export interface CompareResult {
  readonly pool: string;
  readonly window: { readonly from: string; readonly to: string };
  readonly truncated: boolean;
  /** Ours first, then the peers by 24h volume, highest first. */
  readonly pools: readonly ComparePool[];
  /** The compared peers' addresses, in column order. */
  readonly selected: readonly string[];
  /** Ours and each compared peer whose chart CoinGecko returned. */
  readonly series: readonly CompareSeries[];
  /** Where the pool figures came from: the peer list and our own pool. */
  readonly sources: { readonly peers: Source; readonly own: Source };
  readonly status: 'ok' | 'too_small';
}

export interface StripMark {
  readonly address: string;
  readonly name: string;
  /** The peer's colour slot, which is its column in Side by side and its line in Charts. */
  readonly slot: number;
  /** 0 is the lowest value of the set on the metric and 1 the highest, on the strip's value axis. */
  readonly at: number;
}

/** Where each side-by-side peer sits on a rank strip, from the pools that have the metric. */
export function stripMarks(
  data: Pick<CompareResult, 'pools' | 'selected'>,
  metric: string,
): StripMark[] {
  const key = (
    [
      'liquidity',
      'volume24h',
      'fdv',
      'transactions24h',
      'uniqueTraders24h',
      'priceChange24h',
    ] as const
  ).find((k) => k === metric);
  if (key === undefined) return [];
  const values = data.pools
    .filter((p) => p.ours || isLivePeer(p))
    .flatMap((p) => p[key] ?? []);
  if (values.length < 2) return [];
  const axis = stripAxis(values, key === 'priceChange24h');
  return data.selected.flatMap((address, index) => {
    const pool = data.pools.find((p) => p.address === address);
    const value = pool?.[key];
    if (!pool || value === null || value === undefined) return [];
    return [
      {
        address,
        name: pool.name.split(' / ')[0] ?? pool.name,
        slot: index + 1,
        at: axis(value),
      },
    ];
  });
}

/**
 * Gives a peer whose ticker equals ours, or another peer's, a short pool
 * address after it, so two marks never carry one label.
 */
export function labelPeers<C extends Pick<CompareResult, 'pools'>>(
  data: C,
  own: { readonly name: string | null; readonly symbol: string | null },
): C {
  const baseOf = (pool: ComparePool): string =>
    (pool.name.split(' / ')[0] ?? pool.name).toLowerCase();
  const ownNames = [own.name, own.symbol].flatMap((n) =>
    n === null ? [] : [n.toLowerCase()],
  );
  const peers = data.pools.filter((p) => !p.ours);
  const clashes = (pool: ComparePool): boolean =>
    ownNames.includes(baseOf(pool)) ||
    peers.some((p) => p !== pool && baseOf(p) === baseOf(pool));
  return {
    ...data,
    pools: data.pools.map((pool) => {
      if (pool.ours || !clashes(pool)) return pool;
      const [base = pool.name, ...rest] = pool.name.split(' / ');
      const suffix = ` (${pool.address.slice(0, 4)})`;
      return { ...pool, name: [base + suffix, ...rest].join(' / ') };
    }),
  };
}

/** A pool whose fully diluted value is below its liquidity has a broken figure. */
export const fdvBelowLiquidity = (pool: ComparePool): boolean =>
  pool.fdv !== null && pool.liquidity !== null && pool.fdv < pool.liquidity;

/**
 * Peers worth setting beside ours, best first: the active pool just above
 * ours on liquidity, the one just below, then the rest by closeness. Idle
 * pools and pools with an impossible FDV are left out.
 */
export function defaultCandidates(pools: readonly ComparePool[]): string[] {
  const own = pools.find((p) => p.ours);
  const peers = pools
    .filter((p) => !p.ours && isLivePeer(p) && !fdvBelowLiquidity(p))
    .sort((a, b) => a.address.localeCompare(b.address));
  const reference = own?.liquidity ?? null;
  if (reference === null || reference <= 0)
    return peers
      .sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0))
      .map((p) => p.address);
  const distance = (p: ComparePool): number =>
    Math.abs(Math.log((p.liquidity ?? 0) / reference));
  const sized = peers
    .filter((p) => (p.liquidity ?? 0) > 0)
    .sort((a, b) => distance(a) - distance(b));
  const above = sized.find((p) => (p.liquidity ?? 0) >= reference);
  const below = sized.find((p) => (p.liquidity ?? 0) < reference);
  const first = [above, below].flatMap((p) => p ?? []);
  return [...first, ...sized.filter((p) => !first.includes(p))].map(
    (p) => p.address,
  );
}

export const pickDefaults = (pools: readonly ComparePool[]): string[] =>
  defaultCandidates(pools).slice(0, MAX_COMPARED);

/** Round, evenly spaced values that enclose low to high, about count of them. */
export function niceTicks(low: number, high: number, count = 5): number[] {
  const span = high - low || Math.abs(high) || 1;
  const rough = span / (count - 1);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 5, 10].map((f) => f * magnitude).find((s) => s >= rough) ??
    10 * magnitude;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.max(Math.ceil(high / step - 1e-9), first + 1);
  return Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  );
}

const LOG_STEPS = [
  -90, -75, -50, -25, -10, 0, 10, 25, 50, 100, 200, 500, 1000, 2000, 5000,
  10_000, 20_000, 50_000, 100_000, 1_000_000,
];
const MAX_LOG_TICKS = 7;

/** Where a percent move sits on a log scale of the price ratio, which never reaches -100%. */
export const ratioLog = (percent: number): number =>
  Math.log10(1 + percent / 100);

export interface PercentAxis {
  readonly lo: number;
  readonly hi: number;
  readonly ticks: number[];
}

/** A linear percent axis that stops at -100%, since a price cannot fall further. */
export function linearPercentAxis(low: number, high: number): PercentAxis {
  const nice = niceTicks(Math.min(low, 0), Math.max(high, 0));
  const ticks = nice.filter((t) => t >= -100);
  return {
    lo: Math.max(nice[0] ?? 0, -100),
    hi: nice[nice.length - 1] ?? 1,
    ticks,
  };
}

/** A log axis on the price ratio, so a line far above the others leaves them room. */
export function logPercentAxis(low: number, high: number): PercentAxis {
  const lo = LOG_STEPS.filter((s) => s <= Math.min(low, 0)).at(-1) ?? -99;
  const hi =
    LOG_STEPS.find((s) => s >= Math.max(high, 0)) ??
    Math.ceil(high / 1e6) * 1e6;
  let ticks = LOG_STEPS.filter((s) => s >= lo && s <= hi);
  while (ticks.length > MAX_LOG_TICKS)
    ticks = ticks.filter(
      (s, i) => s === 0 || i === 0 || i === ticks.length - 1 || i % 2 === 0,
    );
  return { lo, hi, ticks };
}

/** The ticks that stay at least minGap apart once placed, zero first, then the rest from the outside in. */
export function spacedTicks(
  ticks: readonly number[],
  place: (tick: number) => number,
  minGap: number,
): number[] {
  const order = [...ticks].sort(
    (a, b) =>
      Number(b === 0) - Number(a === 0) ||
      Number(b === ticks[0] || b === ticks.at(-1)) -
        Number(a === ticks[0] || a === ticks.at(-1)),
  );
  const kept: number[] = [];
  for (const tick of order)
    if (kept.every((k) => Math.abs(place(k) - place(tick)) >= minGap))
      kept.push(tick);
  return ticks.filter((tick) => kept.includes(tick));
}

/** Each close as a percent move from the first close, so pools of any price share one axis. */
export function percentSeries(
  points: readonly (readonly [number, number])[],
): [number, number][] {
  const start = points[0]?.[1];
  if (start === undefined || start <= 0) return [];
  return points.map(([time, close]) => [time, (close / start - 1) * 100]);
}

const HOUR_SECONDS = 3600;

/** Round-hour times in [from, to], on the smallest whole-hour step that gives at most max ticks. */
export function hourTicks(from: number, to: number, max: number): number[] {
  const step =
    ([1, 2, 3, 4, 6, 12, 24].find(
      (hours) =>
        Math.floor(to / (hours * HOUR_SECONDS)) -
          Math.ceil(from / (hours * HOUR_SECONDS)) +
          1 <=
        max,
    ) ?? 24) * HOUR_SECONDS;
  const ticks: number[] = [];
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) ticks.push(t);
  return ticks;
}

export interface StripLabelInput {
  readonly key: string;
  readonly text: string;
  /** 0 is the left end of the strip and 1 the right end. */
  readonly at: number;
}

export interface StripLabelSpot {
  readonly key: string;
  readonly row: number;
  readonly anchor: 'start' | 'end' | 'middle';
}

const STRIP_CHAR_PX = 8;
const STRIP_LABEL_MAX_PX = 80;
const STRIP_LABEL_GAP_PX = 6;

/**
 * Puts each strip label in the first row where its box, as wide as the strip is on screen,
 * clears every label already in that row. A label that would run past an end of the strip
 * is anchored to that end.
 */
export function placeStripLabels(
  labels: readonly StripLabelInput[],
  stripPx: number,
  edgeFraction = 0,
): StripLabelSpot[] {
  const rows: { left: number; right: number }[][] = [];
  return [...labels]
    .sort((a, b) => a.at - b.at)
    .map((label) => {
      const width = Math.min(
        label.text.length * STRIP_CHAR_PX,
        STRIP_LABEL_MAX_PX,
      );
      const centre =
        (edgeFraction + label.at * (1 - 2 * edgeFraction)) * stripPx;
      const anchor =
        centre - width / 2 < 0
          ? 'start'
          : centre + width / 2 > stripPx
            ? 'end'
            : 'middle';
      const left =
        anchor === 'start'
          ? centre
          : anchor === 'end'
            ? centre - width
            : centre - width / 2;
      const box = { left, right: left + width };
      let row = rows.findIndex(
        (taken) =>
          !taken.some(
            (t) =>
              box.left < t.right + STRIP_LABEL_GAP_PX &&
              t.left < box.right + STRIP_LABEL_GAP_PX,
          ),
      );
      if (row === -1) row = rows.length;
      (rows[row] ??= []).push(box);
      return { key: label.key, row, anchor };
    });
}

export interface LabelBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Label {
  readonly text: string;
  /** The dot the label belongs to. */
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** Characters are about this fraction of the font size wide. */
  readonly size: number;
}

export interface PlacedLabel {
  readonly x: number;
  readonly y: number;
  readonly anchor: 'start' | 'end' | 'middle';
}

const overlaps = (a: LabelBox, b: LabelBox): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Puts each label beside its dot in the first of several spots that is clear
 * of the dots, the obstacles, the labels already placed and the plot edge.
 * One that fits nowhere takes the spot that overlaps least.
 */
export function placeLabels(
  labels: readonly Label[],
  dots: readonly LabelBox[],
  obstacles: readonly LabelBox[],
  bounds: { readonly w: number; readonly h: number },
): PlacedLabel[] {
  const placed: LabelBox[] = [];
  return labels.map((label) => {
    const width = label.text.length * label.size * 0.6;
    const height = label.size + 2;
    const gap = label.radius + 3;
    const spots: PlacedLabel[] = [
      { x: label.x + gap, y: label.y - gap, anchor: 'start' },
      { x: label.x + gap, y: label.y + gap + height - 2, anchor: 'start' },
      { x: label.x - gap, y: label.y - gap, anchor: 'end' },
      { x: label.x - gap, y: label.y + gap + height - 2, anchor: 'end' },
      { x: label.x, y: label.y - gap - 2, anchor: 'middle' },
      { x: label.x, y: label.y + gap + height, anchor: 'middle' },
      ...[2, 3].flatMap((ring): PlacedLabel[] => [
        { x: label.x + gap, y: label.y - gap - ring * height, anchor: 'start' },
        { x: label.x - gap, y: label.y - gap - ring * height, anchor: 'end' },
        {
          x: label.x + gap,
          y: label.y + gap + ring * height,
          anchor: 'start',
        },
        { x: label.x - gap, y: label.y + gap + ring * height, anchor: 'end' },
      ]),
    ];
    const boxOf = (spot: PlacedLabel): LabelBox => ({
      x:
        spot.anchor === 'start'
          ? spot.x
          : spot.anchor === 'end'
            ? spot.x - width
            : spot.x - width / 2,
      y: spot.y - height + 3,
      w: width,
      h: height,
    });
    const clear = (spot: PlacedLabel): boolean => {
      const box = boxOf(spot);
      return (
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.w <= bounds.w &&
        box.y + box.h <= bounds.h &&
        ![...dots, ...obstacles, ...placed].some((other) =>
          overlaps(box, other),
        )
      );
    };
    const crowd = (spot: PlacedLabel): number => {
      const box = boxOf(spot);
      return [...dots, ...obstacles, ...placed].reduce(
        (sum, other) =>
          sum +
          Math.max(
            0,
            Math.min(box.x + box.w, other.x + other.w) -
              Math.max(box.x, other.x),
          ) *
            Math.max(
              0,
              Math.min(box.y + box.h, other.y + other.h) -
                Math.max(box.y, other.y),
            ),
        0,
      );
    };
    const chosen =
      spots.find(clear) ??
      spots.reduce<PlacedLabel | undefined>(
        (best, spot) =>
          best === undefined || crowd(spot) < crowd(best) ? spot : best,
        undefined,
      );
    if (chosen === undefined) throw new Error('no label spot');
    placed.push(boxOf(chosen));
    return chosen;
  });
}
