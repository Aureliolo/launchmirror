import { useEffect, useState } from 'preact/hooks';
import type { Figure, Source } from '../shared/evidence';
import {
  fdvBelowLiquidity,
  hourTicks,
  linearPercentAxis,
  logPercentAxis,
  MAX_COMPARED,
  percentSeries,
  ratioLog,
  placeLabels,
  spacedTicks,
  labelPeers,
  type ComparePool,
  type CompareResult,
} from '../shared/compare';
import { shortMint } from '../shared/activity';
import { compareFromMirror } from '../shared/cohort-align';
import { formatDate, formatUtc } from '../shared/cohort-wording';
import { formatFigure } from '../shared/format';
import { MIN_LIVE_VOLUME_USD, isLivePeer, rankAmong } from '../shared/rank';
import { getCompare, type Mirror } from './api';
import { Pane, Segments, type ViewId } from './views';
import {
  Async,
  FigureValue,
  SourcesMark,
  WhenVisible,
  sourceTitle,
  useRemote,
  useWidth,
} from './ui';

type Pointer = PointerEvent & { currentTarget: SVGSVGElement };
type Key = KeyboardEvent;

type Metric = Exclude<
  keyof ComparePool,
  'address' | 'name' | 'createdAt' | 'ours' | 'mint' | 'image'
>;

const METRICS: readonly (readonly [Metric, string, string])[] = [
  ['liquidity', 'Liquidity', 'USD'],
  ['volume24h', '24h volume', 'USD'],
  ['fdv', 'Fully diluted value', 'USD'],
  ['transactions24h', '24h transaction count', 'trades'],
  ['uniqueTraders24h', '24h trader count', 'wallets'],
  ['priceChange24h', '24h price change', '%'],
];

const SWAP_LIST_LIMIT = 40;
const STEP_SECONDS = 900;

const figureOf = (
  pool: ComparePool,
  metric: Metric,
  source: Source,
): Figure | null => {
  const value = pool[metric];
  const row = METRICS.find(([id]) => id === metric);
  return value === null || !row
    ? null
    : { id: metric, value, label: row[1], unit: row[2], source };
};

const usd = (value: number, source: Source): string =>
  formatFigure({ id: 'axis', value, label: '', unit: 'USD', source }, true);

const shortName = (pool: ComparePool, mirror: Mirror): string =>
  pool.ours
    ? (mirror.name ?? mirror.symbol ?? pool.name)
    : (pool.name.split(' / ')[0] ?? pool.name);

/** The name on a chart mark, with ours always marked. */
const markName = (pool: ComparePool, mirror: Mirror): string =>
  pool.ours ? `${shortName(pool, mirror)} (ours)` : shortName(pool, mirror);

/** Day, month and UTC time of a chart tick. */
const stamp = (seconds: number): string =>
  formatUtc(new Date(seconds * 1000).toISOString())
    .replace(/ \d{4} /, ' ')
    .replace(' UTC', '');

/** Axis labels stay short so both scatter axes read alike. */
const compactUsd = (value: number): string => {
  const [unit, suffix] =
    value >= 1e9
      ? [1e9, 'B']
      : value >= 1e6
        ? [1e6, 'M']
        : value >= 1e3
          ? [1e3, 'k']
          : [1, ''];
  return `$${String(+(value / unit).toPrecision(3))}${suffix}`;
};

/** A line that did not move, or fell to nothing, would stretch the axis for no reason. */
const offAxis = (
  points: readonly (readonly [number, number])[],
): string | null => {
  const values = points.map(([, v]) => v);
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  if (lo <= -99.9) return 'fell 100%, not drawn';
  return hi - lo < 0.05 ? 'did not move' : null;
};

const signed = (value: number): string =>
  `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;

function Avatar(props: {
  readonly pool: ComparePool;
  readonly mirror: Mirror;
  readonly index: number;
}) {
  const { pool, mirror, index } = props;
  const image = pool.ours ? mirror.image : (pool.image ?? null);
  if (image !== null)
    return (
      <img
        class={`avatar s${String(index)}`}
        src={image}
        alt=""
        width="32"
        height="32"
      />
    );
  return (
    <span class={`avatar s${String(index)}`} aria-hidden="true">
      {shortName(pool, mirror).charAt(0).toUpperCase()}
    </span>
  );
}

function Table(props: {
  readonly data: CompareResult;
  readonly columns: readonly ComparePool[];
  readonly mirror: Mirror;
  readonly onSwap: (slot: number) => void;
  readonly onRemove: (address: string) => void;
}) {
  const { data, columns, mirror, onSwap, onRemove } = props;
  const [view, setView] = useState(1);
  const phoneCol = Math.min(view, columns.length - 1);
  const others = (metric: Metric, pool: ComparePool) =>
    data.pools
      .filter((p) => p.address !== pool.address && (p.ours || isLivePeer(p)))
      .flatMap((p) => p[metric] ?? []);
  return (
    <div class="cmp-scroll">
      {columns.length > 2 && (
        <label class="cmp-pick">
          Compare ours with
          <select
            value={String(phoneCol)}
            onChange={(e) => {
              setView(Number(e.currentTarget.value));
            }}
          >
            {columns.slice(1).map((pool, i) => (
              <option key={pool.address} value={String(i + 1)}>
                {shortName(pool, mirror)}
              </option>
            ))}
          </select>
        </label>
      )}
      <table class="cmp-table" data-view={String(phoneCol)}>
        <thead>
          <tr>
            <th scope="col">Metric</th>
            {columns.map((pool, i) => (
              <th
                scope="col"
                key={pool.address}
                class={`s${String(i)}`}
                data-col={i}
              >
                <span class="col-head">
                  <Avatar pool={pool} mirror={mirror} index={i} />
                  <span class="col-name">
                    <strong>{shortName(pool, mirror)}</strong>
                    <span class="muted">
                      {pool.ours ? 'Ours, ' : ''}launched{' '}
                      {formatUtc(pool.createdAt)}
                    </span>
                    {pool.mint !== null && (
                      <span class="muted mint" title={pool.mint}>
                        {shortMint(pool.mint)}
                      </span>
                    )}
                    {fdvBelowLiquidity(pool) && (
                      <span class="flag">
                        FDV below liquidity, so unreliable
                      </span>
                    )}
                  </span>
                </span>
                {!pool.ours && (
                  <span class="col-actions">
                    <button
                      type="button"
                      class="ghost"
                      aria-label={`Change ${shortName(pool, mirror)} for another peer`}
                      onClick={() => {
                        onSwap(i - 1);
                      }}
                    >
                      Change
                    </button>
                    <button
                      type="button"
                      class="ghost"
                      aria-label={`Remove ${shortName(pool, mirror)} from the comparison`}
                      onClick={() => {
                        onRemove(pool.address);
                      }}
                    >
                      Remove
                    </button>
                  </span>
                )}
              </th>
            ))}
            {columns.length <= MAX_COMPARED && (
              <th scope="col" class="add-col">
                <button
                  type="button"
                  class="ghost"
                  onClick={() => {
                    onSwap(columns.length - 1);
                  }}
                >
                  Add a peer
                </button>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {METRICS.map(([metric, label]) => {
            const shown = columns.flatMap((p) => p[metric] ?? []);
            const top = Math.max(...shown.map(Math.abs), 0);
            const best = Math.max(...shown);
            const signedRow = metric === 'priceChange24h';
            return (
              <tr key={metric}>
                <th scope="row">{label}</th>
                {columns.map((pool, i) => {
                  const figure = figureOf(pool, metric, data.sources.peers);
                  if (!figure)
                    return (
                      <td key={pool.address} class="muted" data-col={i}>
                        not available
                      </td>
                    );
                  const rank = rankAmong(figure.value, others(metric, pool));
                  const leads =
                    figure.value === best && shown.some((v) => v !== best);
                  return (
                    <td
                      key={pool.address}
                      data-col={i}
                      class={leads ? 'lead' : undefined}
                      title={`Source: ${sourceTitle(pool.ours ? data.sources.own : data.sources.peers)}`}
                    >
                      <FigureValue
                        figure={figure}
                        change={figure.unit === '%'}
                        mark={false}
                      />
                      <span
                        class={signedRow ? 'track diverging' : 'track'}
                        aria-hidden="true"
                      >
                        <span
                          class={`fill s${String(i)}${signedRow ? (figure.value < 0 ? ' neg' : ' pos') : ''}`}
                          style={{
                            width: `${String(top === 0 ? 0 : Math.round((Math.abs(figure.value) / top) * (signedRow ? 50 : 100)))}%`,
                          }}
                        />
                      </span>
                      {rank && (
                        <span class="rank muted">
                          #{rank.position} of {rank.outOf} in the set
                        </span>
                      )}
                      {leads && (
                        <strong class="lead-tag">
                          Best of these {columns.length}
                        </strong>
                      )}
                    </td>
                  );
                })}
                {columns.length <= MAX_COMPARED && <td />}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Swapper(props: {
  readonly data: CompareResult;
  readonly mirror: Mirror;
  readonly slot: number;
  readonly onPick: (address: string) => void;
  readonly onCancel: () => void;
}) {
  const { data, mirror, slot, onPick, onCancel } = props;
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const free = data.pools.filter(
    (p) => !p.ours && !data.selected.includes(p.address),
  );
  const found = free.filter(
    (p) =>
      needle === '' ||
      p.name.toLowerCase().includes(needle) ||
      p.address.toLowerCase().startsWith(needle),
  );
  const replaced = data.pools.find((p) => p.address === data.selected[slot]);
  return (
    <div class="swapper">
      <h3>
        {replaced
          ? `Change ${shortName(replaced, mirror)} for another peer`
          : 'Add a peer'}
      </h3>
      <div class="swap-bar">
        <input
          type="search"
          aria-label="Search the peer set by name or address"
          placeholder={`Search ${String(free.length)} peers`}
          value={search}
          onInput={(e) => {
            setSearch(e.currentTarget.value);
          }}
        />
        <button type="button" class="ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {found.length === 0 ? (
        <p class="muted">No peer matches that search.</p>
      ) : (
        <ul class="swap-list">
          {found.slice(0, SWAP_LIST_LIMIT).map((pool) => (
            <li key={pool.address}>
              <button
                type="button"
                class="ghost"
                onClick={() => {
                  onPick(pool.address);
                }}
              >
                <strong>{shortName(pool, mirror)}</strong>
                {fdvBelowLiquidity(pool) && (
                  <span class="flag">FDV below liquidity, so unreliable</span>
                )}
                <span class="muted">
                  {formatDate(pool.createdAt)} ·{' '}
                  {pool.volume24h === null
                    ? 'no volume'
                    : `${usd(pool.volume24h, data.sources.peers)} 24h volume`}
                  {pool.liquidity === null
                    ? ''
                    : ` · ${usd(pool.liquidity, data.sources.peers)} liquidity`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {found.length > SWAP_LIST_LIMIT && (
        <p class="muted caption">
          Showing {SWAP_LIST_LIMIT} of {found.length}. Search to narrow it.
        </p>
      )}
    </div>
  );
}

/** Spread of the lines, in percentage points, from which the overlay opens on a log scale. */
const LOG_FROM = 300;

/** Taller drawings on a big screen, so the panel is not left part empty. */
const roomy = (boxWidth: number) =>
  boxWidth >= 900 && typeof innerHeight === 'number' && innerHeight >= 900;

const TICK_GAP = 16;

const OV = { left: 56, right: 16, top: 14, bottom: 30 };

function Overlay(props: {
  readonly data: CompareResult;
  readonly columns: readonly ComparePool[];
  readonly mirror: Mirror;
}) {
  const { data, columns, mirror } = props;
  const [at, setAt] = useState<number | null>(null);
  const [chosen, setChosen] = useState<'linear' | 'log' | null>(null);
  const { ref, width: boxWidth } = useWidth();
  const boxHeight = boxWidth < 520 ? 220 : roomy(boxWidth) ? 480 : 360;
  const all = columns.flatMap((pool, i) => {
    const series = data.series.find((s) => s.address === pool.address);
    const points = series ? percentSeries(series.points) : [];
    return points.length > 1
      ? [
          {
            pool,
            i,
            points,
            name: markName(pool, mirror),
            off: offAxis(points),
          },
        ]
      : [];
  });
  const moving = all.filter((l) => l.off === null);
  const lines = moving.length > 0 ? moving : all;
  const missing = columns.filter(
    (p) => !all.some((l) => l.pool.address === p.address),
  );
  const times = lines.flatMap((l) => l.points.map(([t]) => t));
  const [t0, t1] = [Math.min(...times), Math.max(...times)];
  const values = lines.flatMap((l) => l.points.map(([, v]) => v));
  const note = (address: string) =>
    all.find((l) => l.pool.address === address && !lines.includes(l))?.off;
  const [low, high] = [Math.min(...values, 0), Math.max(...values, 0)];
  const scale = chosen ?? (high - low > LOG_FROM ? 'log' : 'linear');
  const { lo, hi, ticks } = (
    scale === 'log' ? logPercentAxis : linearPercentAxis
  )(low, high);
  const warp = scale === 'log' ? ratioLog : (v: number) => v;
  const [w, h] = [
    boxWidth - OV.left - OV.right,
    boxHeight - OV.top - OV.bottom,
  ];
  const x = (t: number) => OV.left + ((t - t0) / (t1 - t0)) * w;
  const y = (v: number) =>
    OV.top + (1 - (warp(v) - warp(lo)) / (warp(hi) - warp(lo))) * h;
  const clamp = (t: number) => Math.min(t1, Math.max(t0, t));
  const valueAt = (points: readonly (readonly [number, number])[], t: number) =>
    points.reduce<readonly [number, number] | undefined>(
      (best, p) => (p[0] <= t ? p : best),
      undefined,
    ) ?? points[0];
  const xTicks = hourTicks(t0, t1, boxWidth < 520 ? 3 : boxWidth < 900 ? 5 : 8);

  const move = (e: Pointer) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const px = ((e.clientX - box.left) / box.width) * boxWidth;
    setAt(clamp(t0 + ((px - OV.left) / w) * (t1 - t0)));
  };
  const key = (e: Key) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (e.key === 'Escape') setAt(null);
    if (dir === 0) return;
    e.preventDefault();
    setAt(
      clamp(
        (at ?? (dir > 0 ? t0 - STEP_SECONDS : t1 + STEP_SECONDS)) +
          dir * STEP_SECONDS,
      ),
    );
  };

  if (lines.length === 0)
    return (
      <div ref={ref}>
        <p class="muted">CoinGecko has no 24-hour chart for these pools.</p>
      </div>
    );
  const label = lines
    .map((l) => `${l.name} ${signed(l.points[l.points.length - 1]?.[1] ?? 0)}`)
    .join(', ');
  return (
    <div ref={ref}>
      <ul class="legend" aria-label="Chart legend">
        {columns.map((pool, i) => {
          const line = all.find((l) => l.pool.address === pool.address);
          const skipped = note(pool.address);
          return (
            <li key={pool.address} class={`s${String(i)}`}>
              <span class="swatch" aria-hidden="true" />
              {markName(pool, mirror)}
              <span class="muted">
                {line === undefined ? (
                  'no chart'
                ) : (
                  <>
                    {signed(line.points[line.points.length - 1]?.[1] ?? 0)}
                    <span class="legend-note">{` from the chart's first candle, not the 24h change${skipped ? `, ${skipped}` : ''}`}</span>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <div class="seg" role="group" aria-label="Chart scale">
        {(['linear', 'log'] as const).map((s) => (
          <button
            key={s}
            type="button"
            class={s === scale ? 'on' : ''}
            aria-pressed={s === scale}
            onClick={() => {
              setChosen(s);
            }}
          >
            {s === 'log' ? 'Log scale' : 'Linear'}
          </button>
        ))}
      </div>
      <svg
        class="cmp-chart"
        viewBox={`0 0 ${String(boxWidth)} ${String(boxHeight)}`}
        role="img"
        tabIndex={0}
        aria-label={`Price change over the last 24 hours from the start of the window. Ends: ${label}. Use the arrow keys to read each time.`}
        onPointerMove={move}
        onPointerLeave={() => {
          setAt(null);
        }}
        onKeyDown={key}
        onBlur={() => {
          setAt(null);
        }}
      >
        {spacedTicks(ticks, y, TICK_GAP).map((v) => (
          <g key={v}>
            <line
              class={v === 0 ? 'zero-line' : 'grid-line'}
              x1={OV.left}
              x2={OV.left + w}
              y1={y(v)}
              y2={y(v)}
            />
            <text class="axis" x={OV.left - 8} y={y(v) + 4} text-anchor="end">
              {v > 0 ? '+' : ''}
              {v.toLocaleString('en-US')}%
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <g key={t}>
            <line
              class="grid-line"
              x1={x(t)}
              x2={x(t)}
              y1={OV.top}
              y2={OV.top + h}
            />
            <text
              class="axis"
              x={x(t)}
              y={boxHeight - 8}
              text-anchor={x(t) > boxWidth - 40 ? 'end' : 'middle'}
            >
              {stamp(t)}
            </text>
          </g>
        ))}
        {[...lines].reverse().map((l) => (
          <path
            key={l.pool.address}
            class={`line s${String(l.i)}${l.pool.ours ? ' ours' : ''}`}
            d={l.points
              .map(
                ([t, v], k) =>
                  `${k === 0 ? 'M' : 'L'}${x(t).toFixed(1)} ${y(v).toFixed(1)}`,
              )
              .join(' ')}
          />
        ))}
        {at !== null && (
          <g>
            <line
              class="cursor"
              x1={x(at)}
              x2={x(at)}
              y1={OV.top}
              y2={OV.top + h}
            />
            {lines.map((l) => {
              const p = valueAt(l.points, at);
              return p ? (
                <circle
                  key={l.pool.address}
                  class={`dot s${String(l.i)}`}
                  cx={x(p[0])}
                  cy={y(p[1])}
                  r="4.5"
                />
              ) : null;
            })}
          </g>
        )}
      </svg>
      <p class="readout" aria-live="polite">
        {at === null ? (
          <span class="muted">
            Hover the chart or use the arrow keys to read every line at one
            time.
          </span>
        ) : (
          <>
            <strong>{stamp(at)} UTC</strong>
            {lines.map((l) => {
              const p = valueAt(l.points, at);
              return (
                <span key={l.pool.address} class={`read s${String(l.i)}`}>
                  <span class="swatch" aria-hidden="true" />
                  {l.name} <strong class="num">{p ? signed(p[1]) : ''}</strong>
                </span>
              );
            })}
          </>
        )}
      </p>
      {missing.length > 0 && (
        <p class="muted caption">
          No chart from CoinGecko for{' '}
          {missing.map((p) => shortName(p, mirror)).join(', ')}.
        </p>
      )}
    </div>
  );
}

const SC = { left: 64, right: 20, top: 24, bottom: 46 };
const FLOOR = 26;

function Scatter(props: {
  readonly data: CompareResult;
  readonly columns: readonly ComparePool[];
  readonly mirror: Mirror;
}) {
  const { data, columns, mirror } = props;
  const [active, setActive] = useState<number | null>(null);
  const { ref, width: boxWidth } = useWidth();
  const boxHeight = boxWidth < 520 ? 300 : roomy(boxWidth) ? 540 : 400;
  const drawn = data.pools
    .filter((p) => (p.liquidity ?? 0) > 0)
    .sort((a, b) => (a.liquidity ?? 0) - (b.liquidity ?? 0));
  const traded = drawn.filter((p) => (p.volume24h ?? 0) > 0);
  const floored = drawn.length - traded.length;
  const hidden = data.pools.length - drawn.length;
  if (traded.length === 0)
    return (
      <div ref={ref}>
        <p class="muted">No pool has traded.</p>
      </div>
    );
  const decade = (
    pools: readonly ComparePool[],
    pick: (p: ComparePool) => number | null,
  ) => {
    const logs = pools.map((p) => Math.log10(pick(p) ?? 1));
    return [
      Math.floor(Math.min(...logs)),
      Math.ceil(Math.max(...logs)) || 1,
    ] as const;
  };
  const [[xl, xh], [yl, yh]] = [
    decade(drawn, (p) => p.liquidity),
    decade(traded, (p) => p.volume24h),
  ];
  const [w, h] = [
    boxWidth - SC.left - SC.right,
    boxHeight - SC.top - SC.bottom - FLOOR,
  ];
  const gx = (v: number) =>
    SC.left + ((Math.log10(v) - xl) / (xh - xl || 1)) * w;
  const gy = (v: number) =>
    SC.top + (1 - (Math.log10(v) - yl) / (yh - yl || 1)) * h;
  const floorY = SC.top + h + FLOOR / 2 + 6;
  const pos = (p: ComparePool) =>
    [
      gx(p.liquidity ?? 1),
      (p.volume24h ?? 0) > 0 ? gy(p.volume24h ?? 1) : floorY,
    ] as const;
  const decades = (a: number, b: number) =>
    Array.from({ length: b - a + 1 }, (_, k) => a + k);
  const column = (p: ComparePool) =>
    columns.findIndex((c) => c.address === p.address);
  const current = active === null ? undefined : drawn[active];
  const colored = drawn.filter((p) => column(p) >= 0);
  const parity = [Math.max(xl, yl), Math.min(xh, yh)] as const;

  const move = (e: Pointer) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const px = ((e.clientX - box.left) / box.width) * boxWidth;
    const py = ((e.clientY - box.top) / box.height) * boxHeight;
    let best: number | null = null;
    let bestGap = 28 ** 2;
    drawn.forEach((p, k) => {
      const [cx, cy] = pos(p);
      const gap = (cx - px) ** 2 + (cy - py) ** 2;
      if (gap < bestGap) [best, bestGap] = [k, gap];
    });
    setActive(best);
  };
  const key = (e: Key) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (e.key === 'Escape') setActive(null);
    if (dir === 0) return;
    e.preventDefault();
    setActive(
      Math.min(
        drawn.length - 1,
        Math.max(0, (active ?? (dir > 0 ? -1 : drawn.length)) + dir),
      ),
    );
  };
  const ownPool = drawn.find((p) => p.ours);
  const radiusOf = (p: ComparePool) => (column(p) < 0 ? 3.5 : p.ours ? 8 : 6);
  const parityText = 'volume = liquidity';
  const parityBox = parity[0] < parity[1] && {
    x: gx(10 ** parity[1]) - 8 - parityText.length * 11 * 0.6,
    y: gy(10 ** parity[1]) - 8 - 11,
    w: parityText.length * 11 * 0.6,
    h: 13,
  };
  const labelAt = placeLabels(
    colored.map((p) => ({
      text: shortName(p, mirror),
      x: pos(p)[0],
      y: pos(p)[1],
      radius: radiusOf(p),
      size: p.ours ? 13 : 11.2,
    })),
    drawn.map((p) => ({
      x: pos(p)[0] - radiusOf(p),
      y: pos(p)[1] - radiusOf(p),
      w: radiusOf(p) * 2,
      h: radiusOf(p) * 2,
    })),
    [
      ...(parityBox ? [parityBox] : []),
      { x: 0, y: 0, w: SC.left, h: boxHeight },
      { x: 0, y: boxHeight - SC.bottom, w: boxWidth, h: SC.bottom },
    ],
    { w: boxWidth, h: boxHeight },
  );
  return (
    <div ref={ref}>
      <svg
        class="cmp-chart scatter"
        viewBox={`0 0 ${String(boxWidth)} ${String(boxHeight)}`}
        role="img"
        tabIndex={0}
        aria-label={`Liquidity against 24-hour volume for ${String(drawn.length)} pools on log scales${ownPool ? `. Ours: ${usd(ownPool.liquidity ?? 0, data.sources.peers)} liquidity, ${usd(ownPool.volume24h ?? 0, data.sources.peers)} volume` : ''}. Use the arrow keys to step through the pools.`}
        onPointerMove={move}
        onPointerLeave={() => {
          setActive(null);
        }}
        onKeyDown={key}
        onBlur={() => {
          setActive(null);
        }}
      >
        {decades(yl, yh).map((d) => (
          <g key={`y${String(d)}`}>
            <line
              class="grid-line"
              x1={SC.left}
              x2={SC.left + w}
              y1={gy(10 ** d)}
              y2={gy(10 ** d)}
            />
            <text
              class="axis"
              x={SC.left - 8}
              y={gy(10 ** d) + 4}
              text-anchor="end"
            >
              {compactUsd(10 ** d)}
            </text>
          </g>
        ))}
        <g>
          <rect
            class="floor"
            x={SC.left}
            y={SC.top + h + 6}
            width={w}
            height={FLOOR}
          />
          <text class="axis" x={SC.left - 8} y={floorY + 4} text-anchor="end">
            none
          </text>
        </g>
        {decades(xl, xh).map((d) => (
          <g key={`x${String(d)}`}>
            <line
              class="grid-line"
              x1={gx(10 ** d)}
              x2={gx(10 ** d)}
              y1={SC.top}
              y2={SC.top + h + FLOOR + 6}
            />
            <text
              class="axis"
              x={gx(10 ** d)}
              y={boxHeight - 26}
              text-anchor="middle"
            >
              {compactUsd(10 ** d)}
            </text>
          </g>
        ))}
        <text
          class="axis title"
          x={SC.left + w / 2}
          y={boxHeight - 6}
          text-anchor="middle"
        >
          Liquidity
        </text>
        <text
          class="axis title"
          x={14}
          y={SC.top + h / 2}
          text-anchor="middle"
          transform={`rotate(-90 14 ${String(SC.top + h / 2)})`}
        >
          24h volume
        </text>
        {parity[0] < parity[1] && (
          <g>
            <line
              class="parity"
              x1={gx(10 ** parity[0])}
              y1={gy(10 ** parity[0])}
              x2={gx(10 ** parity[1])}
              y2={gy(10 ** parity[1])}
            />
            <text
              class="axis"
              x={gx(10 ** parity[1]) - 8}
              y={gy(10 ** parity[1]) - 8}
              text-anchor="end"
            >
              volume = liquidity
            </text>
          </g>
        )}
        {drawn
          .filter((p) => column(p) < 0)
          .map((p) => {
            const [cx, cy] = pos(p);
            return (
              <circle
                key={p.address}
                class="pool-dot"
                cx={cx}
                cy={cy}
                r="3.5"
              />
            );
          })}
        {colored.map((p, k) => {
          const [cx, cy] = pos(p);
          const label = labelAt[k];
          return (
            <g key={p.address} class={`s${String(column(p))}`}>
              <circle class="pick-dot" cx={cx} cy={cy} r={p.ours ? 8 : 6} />
              {label && (
                <text
                  class={p.ours ? 'own-label' : 'peer-label'}
                  x={label.x}
                  y={label.y}
                  text-anchor={label.anchor}
                >
                  {shortName(p, mirror)}
                </text>
              )}
            </g>
          );
        })}
        {current && (
          <circle
            class="ring"
            cx={pos(current)[0]}
            cy={pos(current)[1]}
            r="10"
          />
        )}
      </svg>
      <p class="readout" aria-live="polite">
        {current ? (
          <>
            <strong>
              {current.ours
                ? `${shortName(current, mirror)} (ours)`
                : current.name}
            </strong>
            <span>
              Liquidity{' '}
              <strong class="num">
                {usd(current.liquidity ?? 0, data.sources.peers)}
              </strong>
            </span>
            <span>
              24h volume{' '}
              <strong class="num">
                {usd(current.volume24h ?? 0, data.sources.peers)}
              </strong>
            </span>
            <span>
              Launched <strong>{formatUtc(current.createdAt)}</strong>
            </span>
          </>
        ) : (
          <span class="muted">
            Hover a dot or use the arrow keys to read a pool.
          </span>
        )}
      </p>
      {(floored > 0 || hidden > 0) && (
        <p class="muted caption">
          {floored > 0 &&
            `${String(floored)} ${floored === 1 ? 'pool has' : 'pools have'} no 24h volume and sit on the marked row at the bottom, since a log scale cannot draw zero. `}
          {hidden > 0 &&
            `${String(hidden)} ${hidden === 1 ? 'pool has' : 'pools have'} no liquidity figure and ${hidden === 1 ? 'is' : 'are'} left out.`}
        </p>
      )}
    </div>
  );
}

function Body(props: {
  readonly data: CompareResult;
  readonly mirror: Mirror;
  readonly view: ViewId | undefined;
  readonly onChoose: (peers: readonly string[]) => void;
  readonly onData?: ((data: CompareResult) => void) | undefined;
}) {
  const { data, mirror, view, onChoose, onData } = props;
  const usd1k = `$${MIN_LIVE_VOLUME_USD.toLocaleString('en-US')}`;
  const [slot, setSlot] = useState<number | null>(null);
  useEffect(() => {
    onData?.(data);
  }, [data, onData]);
  const own = data.pools.find((p) => p.ours);
  if (data.status === 'too_small' || !own) return null;
  const columns = [
    own,
    ...data.selected.flatMap(
      (a) => data.pools.find((p) => p.address === a) ?? [],
    ),
  ];
  const peerSource = [
    { label: 'Peer list', source: data.sources.peers },
    { label: 'Our pool', source: data.sources.own },
  ];
  const overlayCard = (
    <section class="card compare-card wide" aria-labelledby="overlay-h">
      <h2 id="overlay-h">Price change, overlaid</h2>
      <p class="muted">
        Each line is the price move in percent from the first 15-minute candle
        of the last 24 hours, so pools of any price share one axis. The figure
        by each name is where its line ends. The tables show CoinGecko&apos;s
        24h change, which is measured over a different span, so the two can
        differ. Hover the chart to bring the peers forward.
      </p>
      <WhenVisible height={420}>
        <Overlay data={data} columns={columns} mirror={mirror} />
      </WhenVisible>
      <p class="muted caption source-row">
        <span />
        <SourcesMark
          line
          ariaLabel="Sources of the overlaid chart"
          entries={data.series.map((s) => ({
            label:
              data.pools.find((p) => p.address === s.address)?.name ??
              s.address,
            source: s.source,
          }))}
        />
      </p>
    </section>
  );
  const scatterCard = (
    <section class="card compare-card wide" aria-labelledby="scatter-h">
      <h2 id="scatter-h">The whole peer set</h2>
      <p class="muted">
        Liquidity against 24h volume on log scales. Pools above the dashed line
        trade more than they hold.
      </p>
      <WhenVisible height={460}>
        <Scatter data={data} columns={columns} mirror={mirror} />
      </WhenVisible>
      <p class="muted caption source-row">
        <span />
        <SourcesMark
          line
          ariaLabel="Sources of the peer scatter"
          entries={peerSource}
        />
      </p>
    </section>
  );
  return (
    <>
      <Pane id="side" active={view} className="compare">
        <section class="card compare-card wide" aria-labelledby="compare-h">
          <h2 id="compare-h">Side by side</h2>
          <p class="muted">
            Our token against up to {MAX_COMPARED} peers from the{' '}
            {data.pools.filter((p) => !p.ours && isLivePeer(p)).length} that
            traded {usd1k} or more in the last day. A bar shows each pool
            against the longest in its row, and the small rank is among those
            pools.
          </p>
          <Table
            data={data}
            columns={columns}
            mirror={mirror}
            onSwap={setSlot}
            onRemove={(address) => {
              onChoose(data.selected.filter((a) => a !== address));
            }}
          />
          {slot !== null && (
            <Swapper
              data={data}
              mirror={mirror}
              slot={slot}
              onCancel={() => {
                setSlot(null);
              }}
              onPick={(address) => {
                const next = [...data.selected];
                next[slot] = address;
                setSlot(null);
                onChoose(next);
              }}
            />
          )}
          <p class="muted caption source-row">
            <span />
            <SourcesMark
              line
              ariaLabel="Sources of the side-by-side comparison"
              entries={peerSource}
            />
          </p>
        </section>
      </Pane>
      <Pane id="charts" active={view} className="compare">
        <Segments
          label="Chart sections"
          parts={[
            { id: 'overlay', name: 'Price change', node: overlayCard },
            { id: 'scatter', name: 'Whole peer set', node: scatterCard },
          ]}
        >
          {overlayCard}
          {scatterCard}
        </Segments>
      </Pane>
    </>
  );
}

export function CompareView(props: {
  readonly mirror: Mirror;
  readonly fetchFn?: typeof fetch;
  readonly half?: number | null;
  readonly view?: ViewId;
  readonly onData?: (data: CompareResult) => void;
}) {
  const { mirror, fetchFn = fetch, half = null, view, onData } = props;
  const pool =
    mirror.launchpad.dexId === null ? null : (mirror.mainPool?.address ?? null);
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const [remote] = useRemote(
    pool === null
      ? null
      : `${pool}|${chosen?.join(',') ?? 'default'}|${String(half)}`,
    () =>
      getCompare(fetchFn, pool ?? '', chosen, half).then((data) =>
        labelPeers(compareFromMirror(data, mirror.figures), mirror),
      ),
    true,
  );
  if (pool === null) return null;
  const waiting = (id: ViewId) => (
    <Pane id={id} active={view}>
      <Async remote={remote} what="side-by-side comparison">
        {() => null}
      </Async>
    </Pane>
  );
  if (remote.status !== 'ok')
    return (
      <>
        {waiting('side')}
        {waiting('charts')}
      </>
    );
  return (
    <Body
      view={view}
      data={remote.data}
      mirror={mirror}
      onChoose={setChosen}
      onData={onData}
    />
  );
}
