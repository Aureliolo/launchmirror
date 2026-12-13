import { useLayoutEffect, useState } from 'preact/hooks';
import type { Figure } from '../shared/evidence';
import { formatUtc } from '../shared/cohort-wording';
import {
  fitAxis,
  rangeSummary,
  tickLabels,
  scaleSeries,
  supplyOf,
  toSeries,
  type Series,
} from '../shared/chart';
import { getChart, type Mirror } from './api';
import { Change, formatValue, fullValue, SourcesMark, useRemote } from './ui';

type Range = '1h' | '6h' | '24h' | '7d' | '30d';
type Remote = Exclude<Range, '24h'>;
type Mode = 'line' | 'candles';
type Metric = 'price' | 'cap';

const METRICS: Readonly<Record<Metric, string>> = {
  price: 'Price',
  cap: 'Market cap',
};

const WEEK_SECONDS = 7 * 86_400;

/** Minute candles only help a token young enough to have a short history. */
export function rangesFor(
  createdAt: string | null | undefined,
  nowSeconds: number,
): readonly Range[] {
  const born = createdAt ? Date.parse(createdAt) / 1000 : Number.NaN;
  return nowSeconds - born < WEEK_SECONDS
    ? ['1h', '6h', '24h', '7d', '30d']
    : ['24h', '7d', '30d'];
}

const RANGES: Readonly<
  Record<
    Range,
    {
      name: string;
      words: string;
      interval: string;
      candle: string;
      caption: string;
      step: number;
      seconds: number;
    }
  >
> = {
  '1h': {
    name: '1 hour',
    candle: '1-minute',
    words: 'the last hour',
    interval: '1m',
    caption: '1-minute candles from the main pool, times in UTC.',
    step: 60,
    seconds: 3600,
  },
  '6h': {
    name: '6 hour',
    candle: '5-minute',
    words: 'the last 6 hours',
    interval: '5m',
    caption: '5-minute candles from the main pool, times in UTC.',
    step: 300,
    seconds: 21_600,
  },
  '24h': {
    name: '24 hour',
    candle: '15-minute',
    words: 'the last 24 hours',
    interval: '15m',
    caption: '15-minute candles from the main pool, times in UTC.',
    step: 900,
    seconds: 86_400,
  },
  '7d': {
    name: '7 day',
    candle: 'hourly',
    words: 'the last 7 days',
    interval: '1h',
    caption: 'Hourly candles from the main pool, times in UTC.',
    step: 3600,
    seconds: 604_800,
  },
  '30d': {
    name: '30 day',
    candle: '4-hour',
    words: 'the last 30 days',
    interval: '4h',
    caption: '4-hour candles from the main pool, times in UTC.',
    step: 14_400,
    seconds: 2_592_000,
  },
};

const MODES: Readonly<Record<Mode, string>> = {
  line: 'Line',
  candles: 'Candles',
};

const TIME_STEPS = [
  300, 600, 900, 1800, 3600, 7200, 10_800, 14_400, 21_600, 43_200, 86_400,
  172_800, 345_600,
];
const MIN_TICK_GAP = 96;
const FALLBACK_WIDTH = 720;
const PAD = { top: 12, left: 8, axis: 40, gap: 12 };
const VOLUME_HEIGHT = 110;
const VOLUME_SHORT = 56;
const SHORT_BOX = 400;
const VOLUME_LABEL = 18;
const MIN_PLOT = 160;
const TIP = { width: 196, height: 84 };
const LABEL_CHAR = 7.6;

/** A span as whole days and hours, or hours and minutes under a day. */
function spanText(seconds: number): string {
  const [days, hours, minutes] = [
    Math.floor(seconds / 86_400),
    Math.floor((seconds % 86_400) / 3600),
    Math.floor((seconds % 3600) / 60),
  ];
  const part = (n: number, unit: string) =>
    `${String(n)} ${unit}${n === 1 ? '' : 's'}`;
  if (days > 0)
    return hours > 0
      ? `${part(days, 'day')} ${part(hours, 'hour')}`
      : part(days, 'day');
  return hours > 0
    ? `${part(hours, 'hour')} ${part(minutes, 'minute')}`
    : part(minutes, 'minute');
}

const usd = (value: number): string => formatValue(value, 'USD');

/** Day, month and UTC time, so the axis never reads as time running backwards. */
const stamp = (seconds: number): string =>
  formatUtc(new Date(seconds * 1000).toISOString())
    .replace(/ \d{4} /, ' ')
    .replace(' UTC', '');

/** Whole-hour marks that fit the width, aligned to UTC so a day starts on a mark. */
function timeTicks(first: number, last: number, width: number): number[] {
  const fits = Math.max(2, Math.floor(width / MIN_TICK_GAP));
  const step =
    TIME_STEPS.find((s) => (last - first) / s <= fits) ??
    TIME_STEPS.at(-1) ??
    1;
  const ticks: number[] = [];
  for (let at = Math.ceil(first / step) * step; at <= last; at += step)
    ticks.push(at);
  return ticks;
}

/** Volume bar height: shorter in a box too small to give the price line its minimum beside full-height bars. */
export function volumeBarHeight(boxHeight: number): number {
  return boxHeight > 0 && boxHeight < SHORT_BOX ? VOLUME_SHORT : VOLUME_HEIGHT;
}

/** The price plot height: what a box of that height leaves after the volume bars and axis, else a share of the width. */
export function plotHeight(
  width: number,
  boxHeight: number,
  volumeHeight: number,
): number {
  if (boxHeight <= 0)
    return Math.round(Math.min(440, Math.max(240, width * 0.3)));
  const spare = boxHeight - PAD.top - PAD.gap - volumeHeight - PAD.axis;
  return Math.max(MIN_PLOT, Math.round(spare));
}

/** The measured size of the element, so the drawing keeps its text size on any screen and fills what the card gives it. */
function useSize() {
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: FALLBACK_WIDTH, height: 0 });
  useLayoutEffect(() => {
    if (el === null) return;
    const read = () => {
      const box = el.getBoundingClientRect();
      const width = Math.round(box.width);
      if (width > 0) setSize({ width, height: Math.round(box.height) });
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const watcher = new ResizeObserver(read);
    watcher.observe(el);
    return () => {
      watcher.disconnect();
    };
  }, [el]);
  return [ref, size] as const;
}

function PriceChart(props: {
  readonly series: Series;
  readonly range: Range;
  readonly mode: Mode;
  readonly metric: Metric;
  readonly width: number;
  readonly height: number;
}) {
  const { series, range, mode, metric, width: W, height: boxHeight } = props;
  const { points, volumes, ohlc, real } = series;
  const [hover, setHover] = useState<number | null>(null);
  const [first, last] = [points[0], points[points.length - 1]];
  if (first === undefined || last === undefined) return null;
  const candles = mode === 'candles';
  const { low, high } = rangeSummary(
    series,
    RANGES[range].seconds,
    RANGES[range].step,
  );
  const fitted = fitAxis(low, high);
  const { bottom, top } = fitted;
  const names = tickLabels(fitted.ticks, usd);
  const ticks = fitted.ticks.filter(
    (_, i) => i === 0 || names[i] !== names[i - 1],
  );
  const labelOf = (value: number) =>
    names[fitted.ticks.indexOf(value)] ?? usd(value);
  const labelWidth =
    Math.max(...ticks.map((value) => labelOf(value).length)) * LABEL_CHAR + 14;
  const topVolume = Math.max(0, ...volumes);
  const volumeHeight = topVolume > 0 ? volumeBarHeight(boxHeight) : 0;
  const volumeRow = volumeHeight > 0 ? VOLUME_LABEL : 0;
  const priceHeight = plotHeight(W, boxHeight, volumeHeight + volumeRow);
  const priceBottom = PAD.top + priceHeight;
  const volumeTop = priceBottom + PAD.gap + volumeRow;
  const H = volumeTop + volumeHeight + PAD.axis;
  const plotW = W - PAD.left - labelWidth;
  const x = (time: number) =>
    PAD.left + ((time - first[0]) / (last[0] - first[0])) * plotW;
  const y = (value: number) =>
    PAD.top + (1 - (value - bottom) / (top - bottom)) * priceHeight;
  const path = (list: typeof points) =>
    list
      .map(
        ([time, close], i) =>
          `${i === 0 ? 'M' : 'L'}${x(time).toFixed(1)} ${y(close).toFixed(1)}`,
      )
      .join(' ');
  const traded = points.slice(0, real);
  const line = path(traded);
  const carried = real < points.length ? path(points.slice(real - 1)) : null;
  const direction = last[1] >= first[1] ? 'up' : 'down';
  const slot = plotW / points.length;
  const barWidth = Math.min(16, Math.max(1, slot * 0.7));
  const marks = timeTicks(first[0], last[0], plotW);
  const at = hover === null ? undefined : points[hover];
  const move = (clientX: number, svg: SVGSVGElement) => {
    const box = svg.getBoundingClientRect();
    const scale = box.width > 0 ? W / box.width : 1;
    const target = (clientX - box.left) * scale - PAD.left;
    const time = first[0] + (target / plotW) * (last[0] - first[0]);
    let best = 0;
    points.forEach(([t], i) => {
      if (Math.abs(t - time) < Math.abs((points[best]?.[0] ?? 0) - time))
        best = i;
    });
    setHover(best);
  };
  const tipLeft = at !== undefined && x(at[0]) > W / 2;
  const hoverCandle = hover === null ? undefined : ohlc[hover];
  return (
    <svg
      class={`price-chart ${direction}`}
      width={W}
      height={H}
      viewBox={`0 0 ${String(W)} ${String(H)}`}
      role="img"
      tabIndex={0}
      aria-label={`${METRICS[metric]} over ${RANGES[range].words}, from ${usd(first[1])} to ${usd(last[1])}, low ${usd(low)}, high ${usd(high)}`}
      onPointerMove={(e) => {
        move(e.clientX, e.currentTarget);
      }}
      onPointerLeave={() => {
        setHover(null);
      }}
      onBlur={() => {
        setHover(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setHover(null);
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const from = hover ?? points.length - 1;
        setHover(
          Math.min(
            points.length - 1,
            Math.max(0, from + (e.key === 'ArrowLeft' ? -1 : 1)),
          ),
        );
      }}
    >
      {ticks.map((value) => (
        <g key={value}>
          <line
            class="grid-line"
            x1={PAD.left}
            x2={PAD.left + plotW}
            y1={y(value)}
            y2={y(value)}
          />
          <text class="axis" x={W - 4} y={y(value) + 5} text-anchor="end">
            {labelOf(value)}
          </text>
        </g>
      ))}
      {marks.map((time) => {
        const label = stamp(time);
        const [date, clock] = [label.slice(0, -6), label.slice(-5)];
        const midnight = clock === '00:00';
        const wholeDays = last[0] - first[0] > 2 * 86_400;
        const anchor = x(time) - PAD.left < 24 ? 'start' : 'middle';
        return (
          <g key={time}>
            <line
              class="grid-line tick"
              x1={x(time)}
              x2={x(time)}
              y1={PAD.top}
              y2={volumeTop + volumeHeight}
            />
            <text
              class="axis"
              x={x(time)}
              y={volumeTop + volumeHeight + 18}
              text-anchor={anchor}
            >
              {wholeDays && midnight ? date : clock}
            </text>
            {!wholeDays && (midnight || time === marks[0]) && (
              <text
                class="axis date"
                x={x(time)}
                y={volumeTop + volumeHeight + 34}
                text-anchor={anchor}
              >
                {date}
              </text>
            )}
          </g>
        );
      })}
      {candles ? (
        <g>
          {points.slice(0, real).map(([time, close], i) => {
            const [open = close, wickHigh = close, wickLow = close] =
              ohlc[i] ?? [];
            const rising = close >= open;
            const [bodyTop, bodyBottom] = [
              y(Math.max(open, close)),
              y(Math.min(open, close)),
            ];
            return (
              <g key={time} class={rising ? 'candle up' : 'candle down'}>
                <line
                  x1={x(time)}
                  x2={x(time)}
                  y1={y(wickHigh)}
                  y2={y(wickLow)}
                />
                <rect
                  x={x(time) - barWidth / 2}
                  y={bodyTop}
                  width={barWidth}
                  height={Math.max(1.5, bodyBottom - bodyTop)}
                />
              </g>
            );
          })}
        </g>
      ) : (
        <path class="trace" d={line} />
      )}
      {carried !== null && <path class="trace carried" d={carried} />}
      <circle class="end" cx={x(last[0])} cy={y(last[1])} r="4" />
      {volumeHeight > 0 && (
        <g>
          <text class="axis" x={PAD.left + 2} y={volumeTop - 6}>
            Volume, top {usd(topVolume)}
          </text>
          {points.slice(0, real).map(([time, close], i) => {
            const height = ((volumes[i] ?? 0) / topVolume) * volumeHeight;
            const previous = points[i - 1]?.[1] ?? close;
            return (
              <rect
                key={time}
                class={close >= previous ? 'volume up' : 'volume down'}
                x={x(time) - barWidth / 2}
                y={volumeTop + volumeHeight - height}
                width={barWidth}
                height={height}
              />
            );
          })}
        </g>
      )}
      {at !== undefined && (
        <g class="crosshair" pointer-events="none">
          <line
            x1={x(at[0])}
            x2={x(at[0])}
            y1={PAD.top}
            y2={volumeTop + volumeHeight}
          />
          <circle cx={x(at[0])} cy={y(at[1])} r="4.5" />
          <g
            transform={`translate(${String(Math.round(tipLeft ? x(at[0]) - TIP.width - 12 : x(at[0]) + 12))} ${String(PAD.top + 6)})`}
          >
            <rect width={TIP.width} height={TIP.height} rx="6" />
            <text x="10" y="20" class="tip-time">
              {stamp(at[0])} UTC
            </text>
            <text x="10" y="40">
              {hover !== null && hover >= real
                ? `No trades, ${usd(at[1])}`
                : `Close ${usd(at[1])}`}
            </text>
            {candles &&
            hoverCandle !== undefined &&
            hover !== null &&
            hover < real ? (
              <text x="10" y="60">
                O {usd(hoverCandle[0])} H {usd(hoverCandle[1])}
              </text>
            ) : null}
            {candles &&
            hoverCandle !== undefined &&
            hover !== null &&
            hover < real ? (
              <text x="10" y="78">
                L {usd(hoverCandle[2])}
              </text>
            ) : (
              volumeHeight > 0 && (
                <text x="10" y="60">
                  Volume {usd(volumes[hover ?? 0] ?? 0)}
                </text>
              )
            )}
          </g>
        </g>
      )}
    </svg>
  );
}

/** A move shown only for the other windows, since the header already holds the one 24h change. */
function RangeStats(props: { readonly series: Series; readonly range: Range }) {
  const { series, range } = props;
  const closes = series.points.map(([, close]) => close);
  const [first = 0, last = 0] = [closes[0], closes.at(-1)];
  const volume = series.volumes.reduce((sum, v) => sum + v, 0);
  const { low, high, spanSeconds, short } = rangeSummary(
    series,
    RANGES[range].seconds,
    RANGES[range].step,
  );
  return (
    <dl class="range-stats">
      {range !== '24h' && (
        <div>
          <dt title="First to last point drawn below.">
            Since {stamp(series.points[0]?.[0] ?? 0)} UTC
          </dt>
          <dd>
            {first > 0 ? (
              <Change value={((last - first) / first) * 100} />
            ) : (
              '-'
            )}
          </dd>
        </div>
      )}
      {short && (
        <div>
          <dt
            title={`CoinGecko holds less history than ${RANGES[range].words}.`}
          >
            History
          </dt>
          <dd>{spanText(spanSeconds)} only</dd>
        </div>
      )}
      <div>
        <dt title="Lowest price any candle drawn below reached, wicks included.">
          Low
        </dt>
        <dd class="num" title={fullValue(low)}>
          {usd(low)}
        </dd>
      </div>
      <div>
        <dt title="Highest price any candle drawn below reached, wicks included.">
          High
        </dt>
        <dd class="num" title={fullValue(high)}>
          {usd(high)}
        </dd>
      </div>
      {volume > 0 && (
        <div>
          <dt title="Added up over the candles drawn below. The main pool card holds the pool's own 24-hour figure.">
            Volume, charted
          </dt>
          <dd class="num">{usd(volume)}</dd>
        </div>
      )}
    </dl>
  );
}

function Legend(props: {
  readonly mode: Mode;
  readonly metric: Metric;
  readonly series: Series;
}) {
  const { mode, metric, series } = props;
  const volume = series.volumes.some((v) => v > 0);
  return (
    <ul class="legend">
      {mode === 'line' ? (
        <li>
          <span class="swatch line" />
          {METRICS[metric]} (close), USD
        </li>
      ) : (
        <>
          <li>
            <span class="swatch candle up" />
            Candle that closed up
          </li>
          <li>
            <span class="swatch candle down" />
            Candle that closed down
          </li>
        </>
      )}
      {volume && (
        <>
          <li>
            <span class="swatch vol up" />
            Volume, price closed up
          </li>
          <li>
            <span class="swatch vol down" />
            Volume, price closed down
          </li>
        </>
      )}
      {series.real < series.points.length && (
        <li>
          <span class="swatch dash" />
          Last price carried forward
        </li>
      )}
    </ul>
  );
}

/** The price card: headline price, a 24h, 7d or 30d chart as a line or candles with volume, and its sources. */
export function PriceCard(props: {
  readonly mirror: Mirror;
  readonly fetchFn: typeof fetch;
  readonly price: Figure | undefined;
  readonly change: Figure | undefined;
  readonly headline: readonly Figure[];
  /** Unix seconds of the latest trade's own timestamp, when known. */
  readonly lastTradeAt?: number | null;
}) {
  const {
    mirror,
    fetchFn,
    price,
    change,
    headline,
    lastTradeAt = null,
  } = props;
  const [range, setRange] = useState<Range>('24h');
  const [mode, setMode] = useState<Mode>('line');
  const [metric, setMetric] = useState<Metric>('price');
  const [asked, setAsked] = useState<ReadonlySet<Range>>(new Set());
  const pool = mirror.mainPool?.address ?? null;
  const longer = (r: Remote) =>
    useRemote(asked.has(r) && pool !== null ? pool : null, () =>
      pool === null
        ? Promise.reject(new Error('no pool'))
        : getChart(fetchFn, mirror.mint, pool, r),
    )[0];
  const remotes: Record<Remote, ReturnType<typeof longer>> = {
    '1h': longer('1h'),
    '6h': longer('6h'),
    '7d': longer('7d'),
    '30d': longer('30d'),
  };
  const [ref, { width, height }] = useSize();
  const day = mirror.chart ?? null;
  const remote = range === '24h' ? remotes['7d'] : remotes[range];
  const longChart = remote.status === 'ok' ? remote.data : null;
  const shown = range === '24h' ? day : longChart;
  const { step } = RANGES[range];
  const priceSeries =
    shown === null
      ? null
      : toSeries(shown, Date.parse(shown.source.fetchedAt) / 1000, step);
  const byId = new Map(mirror.figures.map((fig) => [fig.id, fig.value]));
  const supply = supplyOf(
    byId.get('market_cap_usd') ?? byId.get('fdv_usd'),
    byId.get('price_usd'),
  );
  const asCap = metric === 'cap' && supply !== null;
  const series =
    priceSeries !== null && asCap
      ? scaleSeries(priceSeries, supply)
      : priceSeries;
  const ranges = rangesFor(
    mirror.mainPool?.createdAt,
    Date.parse(day?.source.fetchedAt ?? '') / 1000,
  );
  const text =
    price === undefined ? undefined : formatValue(price.value, 'USD');
  const gap =
    series !== null && series.real < series.points.length ? series : null;
  return (
    <div class="card price-card">
      <div class="price-head">
        {price !== undefined && text !== undefined ? (
          <p class="price-line" data-figure={price.id}>
            <span class="price" title={fullValue(price.value)}>
              {text}
            </span>
            {change !== undefined && (
              <span
                class="change-24h"
                title="The main pool's 24-hour change, as CoinGecko reports it."
              >
                <Change value={change.value} />
                <span class="muted period">24h</span>
              </span>
            )}
          </p>
        ) : (
          <p class="muted">Price not available from CoinGecko</p>
        )}
        {day !== null && pool !== null && (
          <div class="chart-controls">
            <div class="seg" role="group" aria-label="Chart range">
              {ranges.map((r) => (
                <button
                  key={r}
                  type="button"
                  class={r === range ? 'on' : ''}
                  aria-pressed={r === range}
                  title={`${RANGES[r].interval} candles`}
                  onClick={() => {
                    setRange(r);
                    if (r !== '24h') setAsked(new Set([...asked, r]));
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
            {supply !== null && (
              <div class="seg" role="group" aria-label="Chart value">
                {(Object.keys(METRICS) as Metric[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    class={m === metric ? 'on' : ''}
                    aria-pressed={m === metric}
                    onClick={() => {
                      setMetric(m);
                    }}
                  >
                    {METRICS[m]}
                  </button>
                ))}
              </div>
            )}
            <div class="seg" role="group" aria-label="Chart type">
              {(Object.keys(MODES) as Mode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  class={m === mode ? 'on' : ''}
                  aria-pressed={m === mode}
                  onClick={() => {
                    setMode(m);
                  }}
                >
                  {MODES[m]}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div class="chart-slot">
        {range !== '24h' && remote.status === 'loading' && (
          <p class="muted" role="status">
            Loading the {RANGES[range].name} chart...
          </p>
        )}
        {range !== '24h' && remote.status === 'error' && (
          <p class="error" role="alert">
            Could not load the {RANGES[range].name} chart. {remote.message}
          </p>
        )}
        {range !== '24h' && remote.status === 'ok' && longChart === null && (
          <p class="muted">
            CoinGecko has too few {RANGES[range].candle} candles for a{' '}
            {RANGES[range].name} chart.
          </p>
        )}
        {series !== null && (
          <>
            <RangeStats series={series} range={range} />
            <div class="chart-box" ref={ref}>
              <PriceChart
                series={series}
                range={range}
                mode={mode}
                metric={asCap ? 'cap' : 'price'}
                width={width}
                height={height}
              />
            </div>
            <Legend
              mode={mode}
              metric={asCap ? 'cap' : 'price'}
              series={series}
            />
            {gap !== null && (
              <p class="muted chart-note">
                {lastTradeAt !== null &&
                  `No trades since ${stamp(lastTradeAt)} UTC. `}
                The line carries the last price forward to now.
              </p>
            )}
          </>
        )}
      </div>
      <p class="muted caption source-row">
        {shown !== null && <span>{RANGES[range].caption}</span>}
        <SourcesMark
          line
          ariaLabel={`Sources of ${price?.label ?? 'the price'}`}
          entries={[
            ...headline.map((f) => ({ label: f.label, source: f.source })),
            ...(day ? [{ label: 'Price chart', source: day.source }] : []),
            ...(Object.keys(remotes) as Remote[]).flatMap((r) => {
              const got = remotes[r];
              return got.status === 'ok' && got.data
                ? [
                    {
                      label: `${RANGES[r].name} price chart`,
                      source: got.data.source,
                    },
                  ]
                : [];
            }),
          ]}
        />
      </p>
    </div>
  );
}
