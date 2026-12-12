import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Figure } from '../shared/evidence';
import { formatUtc } from '../shared/cohort-wording';
import { getChart, type Chart, type Mirror } from './api';
import { Change, formatValue, SourcesMark, useRemote } from './ui';

type Range = '24h' | '7d';

const RANGES: Readonly<
  Record<Range, { label: string; words: string; caption: string }>
> = {
  '24h': {
    label: '24h',
    words: 'the last 24 hours',
    caption: '15-minute closes from the main pool, times in UTC.',
  },
  '7d': {
    label: '7d',
    words: 'the last 7 days',
    caption: 'Hourly closes from the main pool, times in UTC.',
  },
};

const STEPS = [1, 2, 5, 10, 20];
const PRICE_INTERVALS = 4;
const TIME_STEPS = [
  3600, 7200, 10_800, 14_400, 21_600, 43_200, 86_400, 172_800,
];
const MIN_TICK_GAP = 84;
const FALLBACK_WIDTH = 720;
const PAD = { top: 12, left: 8, axis: 38, gap: 12 };
const VOLUME_HEIGHT = 72;
const TIP = { width: 176, height: 62 };

const usd = (value: number): string => formatValue(value, 'USD');

/** Round values at an even step that enclose the range. */
function priceTicks(low: number, high: number) {
  const span = high - low || Math.abs(high) || 1;
  const magnitude = 10 ** Math.floor(Math.log10(span / PRICE_INTERVALS));
  for (const factor of STEPS) {
    const step = factor * magnitude;
    const start = Math.floor(low / step) * step;
    if (start + PRICE_INTERVALS * step >= high)
      return {
        values: Array.from(
          { length: PRICE_INTERVALS + 1 },
          (_, i) => start + i * step,
        ),
        step,
      };
  }
  throw new RangeError('no tick step covers the range');
}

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

/** The measured width of the element, so the drawing keeps its text size on any screen. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const read = () => {
      const measured = Math.round(el.getBoundingClientRect().width);
      if (measured > 0) setWidth(measured);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const watcher = new ResizeObserver(read);
    watcher.observe(el);
    return () => {
      watcher.disconnect();
    };
  }, []);
  return [ref, width] as const;
}

function CandleChart(props: {
  readonly chart: Chart;
  readonly range: Range;
  readonly width: number;
}) {
  const { chart, range, width: W } = props;
  const { points } = chart;
  const [hover, setHover] = useState<number | null>(null);
  const closes = points.map(([, close]) => close);
  const [low, high] = [Math.min(...closes), Math.max(...closes)];
  const [first, last] = [points[0], points[points.length - 1]];
  if (first === undefined || last === undefined) return null;
  const { values: ticks, step } = priceTicks(low, high);
  const [floorValue = low, ceilValue = high] = [ticks[0], ticks.at(-1)];
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const tickLabel = (value: number) =>
    value === 0
      ? '$0'
      : value >= 1000
        ? usd(value)
        : `$${value.toFixed(decimals)}`;
  const labelWidth =
    Math.max(...ticks.map((value) => tickLabel(value).length)) * 6.8 + 12;
  const volumes = chart.volumes ?? [];
  const topVolume = Math.max(0, ...volumes);
  const volumeHeight = topVolume > 0 ? VOLUME_HEIGHT : 0;
  const priceHeight = Math.round(Math.min(440, Math.max(220, W * 0.3)));
  const priceBottom = PAD.top + priceHeight;
  const volumeTop = priceBottom + PAD.gap;
  const H = volumeTop + volumeHeight + PAD.axis;
  const plotW = W - PAD.left - labelWidth;
  const x = (time: number) =>
    PAD.left + ((time - first[0]) / (last[0] - first[0])) * plotW;
  const y = (close: number) =>
    PAD.top +
    (1 - (close - floorValue) / (ceilValue - floorValue)) * priceHeight;
  const line = points
    .map(
      ([time, close], i) =>
        `${i === 0 ? 'M' : 'L'}${x(time).toFixed(1)} ${y(close).toFixed(1)}`,
    )
    .join(' ');
  const area = `${line} L${x(last[0]).toFixed(1)} ${String(priceBottom)} L${x(first[0]).toFixed(1)} ${String(priceBottom)} Z`;
  const direction = last[1] >= first[1] ? 'up' : 'down';
  const barWidth = Math.max(1, (plotW / points.length) * 0.7);
  const marks = timeTicks(first[0], last[0], plotW);
  const at = hover === null ? undefined : points[hover];
  const move = (clientX: number, svg: SVGSVGElement) => {
    const box = svg.getBoundingClientRect();
    const scale = box.width > 0 ? W / box.width : 1;
    const target = PAD.left + (clientX - box.left) * scale - PAD.left;
    const time = first[0] + (target / plotW) * (last[0] - first[0]);
    let best = 0;
    points.forEach(([t], i) => {
      if (Math.abs(t - time) < Math.abs((points[best]?.[0] ?? 0) - time))
        best = i;
    });
    setHover(best);
  };
  const tipLeft = at !== undefined && x(at[0]) > W / 2;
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
          <text class="axis" x={W - 4} y={y(value) + 4} text-anchor="end">
            {tickLabel(value)}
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
              y={volumeTop + volumeHeight + 16}
              text-anchor={anchor}
            >
              {wholeDays && midnight ? date : clock}
            </text>
            {!wholeDays && (midnight || time === marks[0]) && (
              <text
                class="axis date"
                x={x(time)}
                y={volumeTop + volumeHeight + 30}
                text-anchor={anchor}
              >
                {date}
              </text>
            )}
          </g>
        );
      })}
      <path class="area" d={area} fill="url(#price-fill)" />
      <path class="trace" d={line} />
      <circle class="end" cx={x(last[0])} cy={y(last[1])} r="4" />
      {volumeHeight > 0 && (
        <g>
          <text class="axis" x={PAD.left + 2} y={volumeTop + 10}>
            Volume, top {usd(topVolume)}
          </text>
          {points.map(([time, close], i) => {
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
            <text x="10" y="18" class="tip-time">
              {stamp(at[0])} UTC
            </text>
            <text x="10" y="35">
              Price {usd(at[1])}
            </text>
            {volumeHeight > 0 && (
              <text x="10" y="52">
                Volume {usd(volumes[hover ?? 0] ?? 0)}
              </text>
            )}
          </g>
        </g>
      )}
    </svg>
  );
}

function RangeStats({ chart }: { readonly chart: Chart }) {
  const closes = chart.points.map(([, close]) => close);
  const [first = 0, last = 0] = [closes[0], closes.at(-1)];
  const volume = (chart.volumes ?? []).reduce((sum, v) => sum + v, 0);
  return (
    <dl class="range-stats">
      <div>
        <dt>Over range</dt>
        <dd>
          {first > 0 ? <Change value={((last - first) / first) * 100} /> : '-'}
        </dd>
      </div>
      <div>
        <dt>Low</dt>
        <dd class="num">{usd(Math.min(...closes))}</dd>
      </div>
      <div>
        <dt>High</dt>
        <dd class="num">{usd(Math.max(...closes))}</dd>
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

/** The price card: headline price, a 24h or 7d candle chart with volume, and its sources. */
export function PriceCard(props: {
  readonly mirror: Mirror;
  readonly fetchFn: typeof fetch;
  readonly price: Figure | undefined;
  readonly change: Figure | undefined;
  readonly headline: readonly Figure[];
}) {
  const { mirror, fetchFn, price, change, headline } = props;
  const [range, setRange] = useState<Range>('24h');
  const [asked, setAsked] = useState(false);
  const pool = mirror.mainPool?.address ?? null;
  const [week] = useRemote(asked && pool !== null ? pool : null, () =>
    pool === null
      ? Promise.reject(new Error('no pool'))
      : getChart(fetchFn, mirror.mint, pool),
  );
  const [ref, width] = useWidth();
  const day = mirror.chart ?? null;
  const weekChart = week.status === 'ok' ? week.data : null;
  const shown = range === '24h' ? day : weekChart;
  const text =
    price === undefined ? undefined : formatValue(price.value, 'USD');
  return (
    <div class="card price-card">
      <div class="price-head">
        {price !== undefined && text !== undefined ? (
          <p class="price-line" data-figure={price.id}>
            <span class="price">{text}</span>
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
          <div class="seg" role="group" aria-label="Chart range">
            {(Object.keys(RANGES) as Range[]).map((r) => (
              <button
                key={r}
                type="button"
                class={r === range ? 'on' : ''}
                aria-pressed={r === range}
                onClick={() => {
                  setRange(r);
                  if (r === '7d') setAsked(true);
                }}
              >
                {RANGES[r].label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div class="chart-slot" ref={ref}>
        {range === '7d' && week.status === 'loading' && (
          <p class="muted" role="status">
            Loading the 7 day chart...
          </p>
        )}
        {range === '7d' && week.status === 'error' && (
          <p class="error" role="alert">
            Could not load the 7 day chart. {week.message}
          </p>
        )}
        {range === '7d' && week.status === 'ok' && weekChart === null && (
          <p class="muted">
            CoinGecko has too few hourly candles for a 7 day chart.
          </p>
        )}
        {shown !== null && (
          <>
            <RangeStats chart={shown} />
            <CandleChart chart={shown} range={range} width={width} />
            <ul class="legend">
              <li>
                <span class="swatch line" />
                Price, USD
              </li>
              {(shown.volumes ?? []).some((v) => v > 0) && (
                <>
                  <li>
                    <span class="swatch bar up" />
                    Volume on a rising candle
                  </li>
                  <li>
                    <span class="swatch bar down" />
                    Volume on a falling candle
                  </li>
                </>
              )}
            </ul>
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
            ...(weekChart
              ? [{ label: '7 day price chart', source: weekChart.source }]
              : []),
          ]}
        />
      </p>
    </div>
  );
}
