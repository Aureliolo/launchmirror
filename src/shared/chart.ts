export type Point = readonly [number, number];

/** A chart's candles as the page draws them, with the last price carried forward to now. */
export interface Series {
  readonly points: readonly Point[];
  readonly volumes: readonly number[];
  /** Open, high and low per point, so a candle can be drawn. */
  readonly ohlc: readonly (readonly [number, number, number])[];
  /** Points from this index on were not traded, only carried forward. */
  readonly real: number;
  /** When the last traded candle ended, in unix seconds. Null when nothing traded. */
  readonly lastTrade: number | null;
}

interface Candles {
  readonly points: readonly Point[];
  readonly volumes?: readonly number[] | undefined;
  readonly ohlc?: readonly (readonly [number, number, number])[] | undefined;
}

/**
 * CoinGecko fills empty candles only between trades, so a pool that went quiet
 * ends early. One flat point at the current candle closes that gap.
 */
export function toSeries(chart: Candles, nowSeconds: number, step: number) {
  const { points } = chart;
  const volumes = points.map((_, i) => chart.volumes?.[i] ?? 0);
  const ohlc = points.map(
    ([, close], i) => chart.ohlc?.[i] ?? ([close, close, close] as const),
  );
  const last = points.at(-1);
  const lastIndex = volumes.findLastIndex((v) => v > 0);
  const lastTrade = lastIndex < 0 ? null : (points[lastIndex]?.[0] ?? 0) + step;
  const current = Math.floor(nowSeconds / step) * step;
  const real = points.length;
  if (last === undefined || current <= last[0])
    return { points, volumes, ohlc, real, lastTrade } satisfies Series;
  return {
    points: [...points, [current, last[1]] as const],
    volumes: [...volumes, 0],
    ohlc: [...ohlc, [last[1], last[1], last[1]] as const],
    real,
    lastTrade,
  } satisfies Series;
}

/**
 * The lowest and highest price the candles reached, wicks included, so every
 * range reads its extremes from the same candles it draws. `short` is true when
 * the history does not reach back over the whole range.
 */
export function rangeSummary(
  series: Series,
  rangeSeconds: number,
  step: number,
) {
  const [first, last] = [series.points[0], series.points.at(-1)];
  const highs = series.ohlc.map(([, high]) => high);
  const lows = series.ohlc.map(([, , low]) => low);
  const closes = series.points.map(([, close]) => close);
  const spanSeconds = first && last ? last[0] - first[0] : 0;
  return {
    low: Math.min(...lows, ...closes),
    high: Math.max(...highs, ...closes),
    spanSeconds,
    short: spanSeconds < rangeSeconds - 2 * step,
  };
}

const STEP_FACTORS = [1, 2, 2.5, 5];
const MAX_TICKS = 6;
const AXIS_PAD = 0.06;

/** Tokens in circulation, from a value figure (market cap or FDV) and the price it was struck at. */
export const supplyOf = (
  value: number | undefined,
  price: number | undefined,
) =>
  value === undefined || price === undefined || !(price > 0) || !(value > 0)
    ? null
    : value / price;

/** The series with every price multiplied by one factor, as market cap is price times supply. */
export function scaleSeries(series: Series, factor: number): Series {
  return {
    ...series,
    points: series.points.map(([time, close]) => [time, close * factor]),
    ohlc: series.ohlc.map(([o, h, l]) => [o * factor, h * factor, l * factor]),
  };
}

/** An axis that hugs the data, with round tick values inside it and one at or below the lowest value. */
export function fitAxis(low: number, high: number) {
  const span = high - low || Math.abs(high) * 0.1 || 1;
  const floor = low - span * AXIS_PAD;
  const bottom = low >= 0 ? Math.max(0, floor) : floor;
  const top = high + span * AXIS_PAD;
  const magnitude = 10 ** Math.floor(Math.log10((top - bottom) / MAX_TICKS));
  const ticksAt = (step: number) => {
    const ticks: number[] = [];
    for (let k = Math.floor(low / step + 1e-9); k * step <= top; k += 1)
      ticks.push(Number((k * step).toPrecision(12)));
    return ticks;
  };
  // A price is never zero, so the axis carries no $0 tick.
  const kept = (ticks: number[]) =>
    low > 0 ? ticks.filter((tick) => tick !== 0) : ticks;
  for (const scale of [magnitude, magnitude * 10]) {
    for (const factor of STEP_FACTORS) {
      const ticks = ticksAt(factor * scale);
      if (ticks.length <= MAX_TICKS) {
        const shown = kept(ticks);
        return {
          bottom: Math.min(bottom, shown[0] ?? bottom),
          top,
          ticks: shown,
        };
      }
    }
  }
  const halves = kept(ticksAt((top - bottom) / 2));
  return { bottom: Math.min(bottom, halves[0] ?? bottom), top, ticks: halves };
}

/** Subscript prices such as $0.0₅9 and $0.0₅85 get trailing zeros, so every tick has the same digits. */
function sameDigits(labels: string[]): string[] {
  const parts = labels.map((l) => /^(-?\$0\.0[₀-₉]+)(\d+)$/.exec(l));
  if (parts.some((p) => p === null)) return labels;
  const width = Math.max(...parts.map((p) => p?.[2]?.length ?? 0));
  return parts.map(
    (p) => `${p?.[1] ?? ''}${(p?.[2] ?? '').padEnd(width, '0')}`,
  );
}

const PLAIN_FROM = 1e-4;
const PLAIN_BELOW = 1000;

/**
 * Axis labels that carry the same decimals on every tick, so $0.0005 and $0.0010 read alike.
 * Ticks that need a suffix or a subscript go through format as they are.
 */
export function tickLabels(
  ticks: readonly number[],
  format: (value: number) => string,
): string[] {
  const plain = ticks.every(
    (t) => t === 0 || (Math.abs(t) >= PLAIN_FROM && Math.abs(t) < PLAIN_BELOW),
  );
  if (!plain) return sameDigits(ticks.map(format));
  const decimals = Math.max(
    0,
    ...ticks.map((t) => {
      let d = 0;
      while (d < 12 && Number(t.toFixed(d)) !== t) d += 1;
      return d;
    }),
  );
  return ticks.map(
    (t) => `${t < 0 ? '-' : ''}$${Math.abs(t).toFixed(decimals)}`,
  );
}
