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

/** An axis that hugs the data, with round tick values inside it. */
export function fitAxis(low: number, high: number) {
  const span = high - low || Math.abs(high) * 0.1 || 1;
  const floor = low - span * AXIS_PAD;
  const bottom = low >= 0 ? Math.max(0, floor) : floor;
  const top = high + span * AXIS_PAD;
  const magnitude = 10 ** Math.floor(Math.log10((top - bottom) / MAX_TICKS));
  const ticksAt = (step: number) => {
    const ticks: number[] = [];
    for (let k = Math.ceil(bottom / step); k * step <= top; k += 1)
      ticks.push(Number((k * step).toPrecision(12)));
    return ticks;
  };
  for (const scale of [magnitude, magnitude * 10]) {
    for (const factor of STEP_FACTORS) {
      const ticks = ticksAt(factor * scale);
      if (ticks.length <= MAX_TICKS) return { bottom, top, ticks };
    }
  }
  return { bottom, top, ticks: ticksAt((top - bottom) / 2) };
}
