import { useLayoutEffect, useState } from 'preact/hooks';
import type { Figure } from '../shared/evidence';
import { formatUtc } from '../shared/cohort-wording';
import { fitAxis, toSeries, type Series } from '../shared/chart';
import { getChart, type Mirror } from './api';
import { Change, formatValue, fullValue, SourcesMark, useRemote } from './ui';

type Range = '24h' | '7d' | '30d';
type Mode = 'line' | 'candles';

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
    }
  >
> = {
  '24h': {
    name: '24 hour',
    candle: '15-minute',
    words: 'the last 24 hours',
    interval: '15m',
    caption: '15-minute candles from the main pool, times in UTC.',
    step: 900,
  },
  '7d': {
    name: '7 day',
    candle: 'hourly',
    words: 'the last 7 days',
    interval: '1h',
    caption: 'Hourly candles from the main pool, times in UTC.',
    step: 3600,
  },
  '30d': {
    name: '30 day',
    candle: '4-hour',
    words: 'the last 30 days',
    interval: '4h',
    caption: '4-hour candles from the main pool, times in UTC.',
    step: 14_400,
  },
};

const MODES: Readonly<Record<Mode, string>> = {
  line: 'Line',
  candles: 'Candles',
};

const TIME_STEPS = [
  3600, 7200, 10_800, 14_400, 21_600, 43_200, 86_400, 172_800, 345_600,
];
const MIN_TICK_GAP = 96;
const FALLBACK_WIDTH = 720;
const PAD = { top: 12, left: 8, axis: 40, gap: 12 };
const VOLUME_HEIGHT = 72;
const MIN_PLOT = 160;
const TIP = { width: 196, height: 84 };
const LABEL_CHAR = 7.6;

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
  readonly width: number;
  readonly height: number;
}) {
  const { series, range, mode, width: W, height: boxHeight } = props;
  const { points, volumes, ohlc, real } = series;
  const [hover, setHover] = useState<number | null>(null);
  const [first, last] = [points[0], points[points.length - 1]];
  if (first === undefined || last === undefined) return null;
  const candles = mode === 'candles';
  const [low, high] = [
    Math.min(
      ...(candles ? ohlc.map(([, , l]) => l) : points.map(([, c]) => c)),
    ),
    Math.max(...(candles ? ohlc.map(([, h]) => h) : points.map(([, c]) => c))),
  ];
  const { bottom, top, ticks } = fitAxis(low, high);
  const labelWidth =
    Math.max(...ticks.map((value) => usd(value).length)) * LABEL_CHAR + 14;
  const topVolume = Math.max(0, ...volumes);
  const volumeHeight = topVolume > 0 ? VOLUME_HEIGHT : 0;
  const priceHeight = plotHeight(W, boxHeight, volumeHeight);
  const priceBottom = PAD.top + priceHeight;
  const volumeTop = priceBottom + PAD.gap;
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
  const area = `${path(points)} L${x(last[0]).toFixed(1)} ${String(priceBottom)} L${x(first[0]).toFixed(1)} ${String(priceBottom)} Z`;
  const direction = last[1] >= first[1] ? 'up' : 'down';
  const slot = plotW / points.length;
  const barWidth = Math.max(1, slot * 0.7);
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
      aria-label={`Price over ${RANGES[range].words}, from ${usd(first[1])} to ${usd(last[1])}, low ${usd(low)}, high ${usd(high)}`}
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
      <defs>
        <linearGradient id="price-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="currentColor" stop-opacity="0.32" />
          <stop offset="1" stop-color="currentColor" stop-opacity="0" />
        </linearGradient>
      </defs>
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
            {usd(value)}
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
        <>
          <path class="area" d={area} fill="url(#price-fill)" />
          <path class="trace" d={line} />
        </>
      )}
      {carried !== null && <path class="trace carried" d={carried} />}
      <circle class="end" cx={x(last[0])} cy={y(last[1])} r="4" />
      {volumeHeight > 0 && (
        <g>
          <text class="axis" x={PAD.left + 2} y={volumeTop + 12}>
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

/** The chart's own first-to-last move, which differs from the pool's 24h change in the header. */
function RangeStats({ series }: { readonly series: Series }) {
  const closes = series.points.map(([, close]) => close);
  const [first = 0, last = 0] = [closes[0], closes.at(-1)];
  const volume = series.volumes.reduce((sum, v) => sum + v, 0);
  return (
    <dl class="range-stats">
      <div>
        <dt title="First to last point drawn below. The header's 24h change comes from the pool's own snapshot.">
          Chart change
        </dt>
        <dd>
          {first > 0 ? <Change value={((last - first) / first) * 100} /> : '-'}
        </dd>
      </div>
      <div>
        <dt>Low</dt>
        <dd class="num" title={fullValue(Math.min(...closes))}>
          {usd(Math.min(...closes))}
        </dd>
      </div>
      <div>
        <dt>High</dt>
        <dd class="num" title={fullValue(Math.max(...closes))}>
          {usd(Math.max(...closes))}
        </dd>
      </div>
      {volume > 0 && (
        <div>
          <dt>Volume</dt>
          <dd class="num">{usd(volume)}</dd>
        </div>
      )}
    </dl>
  );
}

function Legend(props: { readonly mode: Mode; readonly series: Series }) {
  const { mode, series } = props;
  const volume = series.volumes.some((v) => v > 0);
  return (
    <ul class="legend">
      {mode === 'line' ? (
        <li>
          <span class="swatch line" />
          Price (close), USD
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
}) {
  const { mirror, fetchFn, price, change, headline } = props;
  const [range, setRange] = useState<Range>('24h');
  const [mode, setMode] = useState<Mode>('line');
  const [asked, setAsked] = useState<ReadonlySet<Range>>(new Set());
  const pool = mirror.mainPool?.address ?? null;
  const longer = (r: '7d' | '30d') =>
    useRemote(asked.has(r) && pool !== null ? pool : null, () =>
      pool === null
        ? Promise.reject(new Error('no pool'))
        : getChart(fetchFn, mirror.mint, pool, r),
    )[0];
  const [week, month] = [longer('7d'), longer('30d')];
  const [ref, { width, height }] = useSize();
  const day = mirror.chart ?? null;
  const remote = range === '7d' ? week : month;
  const longChart = remote.status === 'ok' ? remote.data : null;
  const shown = range === '24h' ? day : longChart;
  const { step } = RANGES[range];
  const series =
    shown === null
      ? null
      : toSeries(shown, Date.parse(shown.source.fetchedAt) / 1000, step);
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
              <span class="change-24h">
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
              {(Object.keys(RANGES) as Range[]).map((r) => (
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
            <RangeStats series={series} />
            <div class="chart-box" ref={ref}>
              <PriceChart
                series={series}
                range={range}
                mode={mode}
                width={width}
                height={height}
              />
            </div>
            <Legend mode={mode} series={series} />
            {gap?.lastTrade != null && (
              <p class="muted chart-note">
                No trades since {stamp(gap.lastTrade).slice(-5)} UTC. The line
                carries the last price forward to now.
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
            ...(week.status === 'ok' && week.data
              ? [{ label: '7 day price chart', source: week.data.source }]
              : []),
            ...(month.status === 'ok' && month.data
              ? [{ label: '30 day price chart', source: month.data.source }]
              : []),
          ]}
        />
      </p>
    </div>
  );
}
