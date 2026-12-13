import { useEffect, useRef, useState } from 'preact/hooks';
import type { Figure, Source } from '../shared/evidence';
import { ALERT_TEXT } from '../shared/activity';
import { formatDate, formatUtc } from '../shared/cohort-wording';
import { formatFigure } from '../shared/format';
import {
  measure,
  LIQUIDITY_LABEL,
  replayHolders,
  THRESHOLDS,
  topShare,
  type Alert,
  type AlertKind,
  type Measures,
  type ReplayedAlert,
  type Snapshot,
} from '../shared/watch-diff';
import {
  alertDay,
  baseOf,
  lastFired,
  fittedAxis,
  percentFrom,
  ruleLevel,
  seededLabel,
  showsLine,
  visibleSeeded,
} from '../shared/watch-series';
import { Segments } from './views';
import { addWatch, ApiError, runWatch, type WatchData } from './api';
import {
  Async,
  FigureValue,
  message,
  PHONE,
  SourcesMark,
  useMedia,
  type Remote,
} from './ui';

type SeriesKey = 'holders' | 'liquidity' | 'top10';

interface HistoryPoint {
  readonly day: string;
  readonly seeded: boolean;
  readonly holders: Figure;
  /** Only the watch's own snapshots carry these two. */
  readonly liquidity?: Figure;
  readonly top10?: Figure;
}

const SHOWN_DAYS = 30;

const shortDate = (iso: string) => formatDate(iso).replace(/ \d{4}$/, '');

const SCHEDULE =
  'The agent checks hourly and takes one snapshot per token per UTC day.';
const COOLDOWN_MS = 3_600_000;

const utcTime = (ms: number): string =>
  new Date(ms).toISOString().slice(11, 16);

const SERIES: readonly {
  readonly key: SeriesKey;
  readonly label: string;
}[] = [
  { key: 'holders', label: 'Holders' },
  { key: 'liquidity', label: LIQUIDITY_LABEL },
  { key: 'top10', label: 'Top 10 share' },
];

function snapshotPoint(snapshot: Snapshot): HistoryPoint {
  const figure = (
    key: string,
    label: string,
    unit: string,
    value: number,
    source: Source,
  ): Figure => ({
    id: `${key}.snapshot.${snapshot.day}`,
    value,
    label,
    unit,
    source,
  });
  return {
    day: snapshot.day,
    seeded: false,
    holders: figure(
      'holders',
      'Holders',
      'holders',
      snapshot.holders,
      snapshot.sources.info,
    ),
    liquidity: figure(
      'liquidity',
      LIQUIDITY_LABEL,
      'USD',
      snapshot.liquidityUsd,
      snapshot.sources.pools,
    ),
    top10: figure(
      'top10',
      'Top 10 share, without pool wallets',
      '%',
      Math.round(topShare(snapshot) * 1e6) / 1e6,
      snapshot.sources.topHolders,
    ),
  };
}

function history(data: WatchData): HistoryPoint[] {
  const byDay = new Map<string, HistoryPoint>();
  for (const point of data.seeded)
    byDay.set(point.day, {
      day: point.day,
      seeded: true,
      holders: point.holders,
    });
  for (const snapshot of data.snapshots)
    byDay.set(snapshot.day, snapshotPoint(snapshot));
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

type Row = HistoryPoint | { readonly day: string; readonly missing: true };

/** The last 30 days up to the newest point, with a row for each day that has no data. */
function lastDays(points: readonly HistoryPoint[]): {
  rows: Row[];
  cut: boolean;
} {
  const last = points.at(-1);
  if (last === undefined) return { rows: [], cut: false };
  const end = Date.parse(last.day);
  const rows: Row[] = [];
  for (let back = SHOWN_DAYS - 1; back >= 0; back -= 1) {
    const day = new Date(end - back * 86_400_000).toISOString().slice(0, 10);
    const point = points.find((p) => p.day === day);
    if (point) rows.push(point);
    else if (rows.length > 0) rows.push({ day, missing: true });
  }
  return { rows, cut: points.some((p) => p.day < (rows[0]?.day ?? '')) };
}

const pct = (fraction: number) => `${String(Math.round(fraction * 100))}%`;

const RULE_TEXT: Readonly<Record<AlertKind, string>> = {
  'liquidity-down': `Liquidity drops ${pct(THRESHOLDS.liquidityDrop)} or more`,
  'holders-down': `Holders drop ${pct(THRESHOLDS.holdersDrop)} or more`,
  'wallet-share-up': `A wallet's share rises ${String(THRESHOLDS.walletSharePoints)} points or more`,
  'top10-share-up': `Top 10 share rises ${String(THRESHOLDS.top10SharePoints)} points or more`,
};

const RULE_KINDS = Object.keys(RULE_TEXT) as AlertKind[];

/** One fired rule: what fired, the values either side of the rule and when. Its source sits behind the watch's Sources. */
function AlertCard(props: {
  readonly alert: Alert;
  readonly when: string;
  readonly replay?: boolean;
}) {
  const { alert, when, replay = false } = props;
  return (
    <li class={replay ? 'alert replayed' : 'alert'}>
      <div class="alert-head">
        <span class="alert-badge">{replay ? 'Replay' : 'Live'}</span>
        <strong>{ALERT_TEXT[alert.kind]}</strong>
        {alert.wallet !== undefined && (
          <span class="muted">{alert.wallet}</span>
        )}
      </div>
      <p class="change">
        {alert.before.label}: <span class="k">before</span>{' '}
        <FigureValue figure={alert.before} />
        <span class="arrow" aria-hidden="true">
          {' '}
          →{' '}
        </span>
        <span class="k">after</span> <FigureValue figure={alert.after} />
      </p>
      <p class="alert-meta">
        <span>Rule: {RULE_TEXT[alert.kind]}</span>
        <span>{when}</span>
      </p>
    </li>
  );
}

const signedPct = (change: number): string => {
  const rounded = Math.round(change * 1000) / 10;
  const text = Math.abs(rounded).toFixed(1);
  return `${rounded > 0 ? '+' : rounded < 0 ? '-' : ''}${text}%`;
};

const signedPoints = (rise: number): string =>
  `${rise > 0 ? '+' : ''}${(Math.round(rise * 10) / 10).toFixed(1)} pts`;

const direction = (change: number, text: string): string => {
  const rounded = Math.round(Math.abs(change) * 10) / 10;
  return rounded === 0 ? 'Unchanged' : `${change > 0 ? 'Up' : 'Down'} ${text}`;
};

/** A drop rule measures the drop, so the move is its negative. */
const movedPct = (drop: number): string =>
  direction(
    -drop * 100,
    `${Math.abs(Math.round(drop * 1000) / 10).toFixed(1)}%`,
  );

const movedPoints = (rise: number): string =>
  direction(rise, `${Math.abs(Math.round(rise * 10) / 10).toFixed(1)} pts`);

/** The day a move is measured against, in words. */
function basisLabel(before: string, day: string): string {
  const gap = (Date.parse(day) - Date.parse(before)) / 86_400_000;
  return gap === 1 ? 'vs yesterday' : `vs ${shortDate(before)}`;
}

interface Standing {
  readonly measures: Partial<Measures>;
  readonly basis: string;
  /** The same wording the chips and the read-out use for the move. */
  readonly against: string;
}

/** What the rules measure now: the two newest snapshots, else the two newest holder counts. */
function standing(
  data: WatchData,
  points: readonly HistoryPoint[],
): Standing | null {
  const [prev, next] = data.snapshots.slice(-2);
  if (prev !== undefined && next !== undefined)
    return {
      measures: measure(prev, next),
      basis: `Snapshot of ${formatDate(next.day)} against ${formatDate(prev.day)}`,
      against: basisLabel(prev.day, next.day),
    };
  const [before, after] = points.slice(-2);
  if (before === undefined || after === undefined || before.holders.value <= 0)
    return null;
  return {
    measures: {
      holdersDrop:
        (before.holders.value - after.holders.value) / before.holders.value,
    },
    basis: `Holder counts of ${formatDate(after.day)} against ${formatDate(before.day)}. Liquidity and wallets need two snapshots`,
    against: basisLabel(before.day, after.day),
  };
}

const RULE_MEASURE: Readonly<
  Record<
    AlertKind,
    {
      readonly threshold: number;
      readonly value: (m: Partial<Measures>) => number | null | undefined;
      readonly show: (value: number) => string;
      readonly limit: string;
    }
  >
> = {
  'liquidity-down': {
    threshold: THRESHOLDS.liquidityDrop,
    value: (m) => m.liquidityDrop,
    show: movedPct,
    limit: `a drop of ${pct(THRESHOLDS.liquidityDrop)} or more`,
  },
  'holders-down': {
    threshold: THRESHOLDS.holdersDrop,
    value: (m) => m.holdersDrop,
    show: movedPct,
    limit: `a drop of ${pct(THRESHOLDS.holdersDrop)} or more`,
  },
  'wallet-share-up': {
    threshold: THRESHOLDS.walletSharePoints,
    value: (m) => m.walletRise,
    show: movedPoints,
    limit: `a rise of ${String(THRESHOLDS.walletSharePoints)} pts or more`,
  },
  'top10-share-up': {
    threshold: THRESHOLDS.top10SharePoints,
    value: (m) => m.top10Rise,
    show: movedPoints,
    limit: `a rise of ${String(THRESHOLDS.top10SharePoints)} pts or more`,
  },
};

/** The figure of the token page that each rule watches, so the rules show a value before two snapshots exist. */
const RULE_FIGURE: Readonly<Record<AlertKind, string | null>> = {
  'liquidity-down': 'total_liquidity_usd',
  'holders-down': 'holders_count',
  'top10-share-up': 'top10_holder_share_pct',
  'wallet-share-up': null,
};

function Rules(props: {
  readonly alerts: readonly Alert[];
  readonly standing: Standing | null;
  readonly figures?: readonly Figure[];
}) {
  const { alerts, standing: now, figures = [] } = props;
  return (
    <>
      <h3>Rules</h3>
      <ul class="rules">
        {RULE_KINDS.map((kind) => {
          const firedOn = lastFired(alerts, kind);
          const fired = firedOn !== undefined;
          const current = figures.find((f) => f.id === RULE_FIGURE[kind]);
          const rule = RULE_MEASURE[kind];
          const value = now === null ? null : rule.value(now.measures);
          const near =
            value === null || value === undefined
              ? 0
              : Math.min(1, Math.max(0, value / rule.threshold));
          const level = ruleLevel(fired, near);
          return (
            <li key={kind} class={fired ? 'fired' : ''}>
              <span>{RULE_TEXT[kind]}</span>
              <span class="rule-state">
                {fired ? `Fired ${formatDate(firedOn)}` : 'Not triggered'}
              </span>
              <span class="rule-now">
                {value === null || value === undefined ? (
                  <>
                    {current !== undefined && (
                      <>
                        {kind === 'liquidity-down'
                          ? LIQUIDITY_LABEL
                          : current.label}{' '}
                        now <FigureValue figure={current} mark={false} />.{' '}
                      </>
                    )}
                    Needs two snapshots to measure
                  </>
                ) : (
                  `${rule.show(value)} ${now?.against ?? ''}. Fires on ${rule.limit}`
                )}
              </span>
              <span class={`meter ${level}`} aria-hidden="true">
                <span style={{ width: `${String(Math.round(near * 100))}%` }} />
              </span>
            </li>
          );
        })}
      </ul>
      {now !== null && <p class="muted small">{now.basis}.</p>}
    </>
  );
}

/** Live alerts first, then what the same rules would have flagged in the seeded history. */
function AlertList(props: {
  readonly alerts: readonly Alert[];
  readonly replayed: readonly ReplayedAlert[];
}) {
  const replayed = props.replayed;
  return (
    <>
      <h3>Alerts</h3>
      <ul class="alerts" data-scroll-list>
        {props.alerts.map((alert, index) => (
          <AlertCard
            key={`${alert.kind}${String(index)}`}
            alert={alert}
            when={formatUtc(alert.after.source.fetchedAt)}
          />
        ))}
        {replayed.map(({ from, to, alert }) => (
          <AlertCard
            key={`${to}${alert.kind}`}
            alert={alert}
            when={`${formatDate(from)} to ${formatDate(to)}`}
            replay
          />
        ))}
      </ul>
      {props.alerts.length === 0 && <p class="muted">No live alerts so far.</p>}
      <p class="muted small">
        {replayed.length === 0
          ? "No day in CoinGecko's holder history would have raised an alert."
          : "Replay tags what the same rules would have flagged in CoinGecko's holder history. They are not live alerts."}
      </p>
    </>
  );
}

const CHART = {
  w: 800,
  right: 16,
  top: 16,
  bottom: 40,
};

/** One chart per series, side by side while each keeps this width, with this gap between them. */
const CHART_MIN_W = 200;
const CHART_GAP = 12;

/** Narrow cards get a shorter axis margin and a squarer plot, and the chart is drawn at its real width so its text stays readable. */
const chartBox = (w: number) => ({
  left: w < 520 ? 52 : 68,
  h: Math.max(180, Math.round(w * 0.425)),
});

const percentLabel = (value: number, unit = '%') =>
  `${value > 0 ? '+' : ''}${String(Math.round(value))}${unit}`;

/** Width of an axis label at 11px, with the gap to the plot, so a long figure is never clipped at the card's edge. */
const axisRoom = (labels: readonly string[]) =>
  Math.max(...labels.map((text) => text.length)) * 7 + 14;

const figureOf = (row: Row, key: SeriesKey): Figure | undefined =>
  'missing' in row ? undefined : row[key];

interface Mark {
  readonly day: string;
  readonly kind: 'live' | 'replay';
  readonly text: string;
}

/** What the same rules would have flagged among the seeded days the table shows. */
const replays = (data: WatchData) =>
  replayHolders(visibleSeeded(data.seeded, data.snapshots));

function alertMarks(data: WatchData): Mark[] {
  return [
    ...data.alerts.map((alert) => ({
      day: alertDay(alert),
      kind: 'live' as const,
      text: ALERT_TEXT[alert.kind],
    })),
    ...replays(data).map(({ to, alert }) => ({
      day: to,
      kind: 'replay' as const,
      text: ALERT_TEXT[alert.kind],
    })),
  ];
}

/** Percent change of one series from its first value in each row, undefined where the row has no value. */
function seriesChanges(
  rows: readonly Row[],
  key: SeriesKey,
): (number | undefined)[] {
  const values = rows.map((row) => figureOf(row, key)?.value);
  const base = baseOf(values);
  return values.map((value) =>
    value === undefined || base === undefined
      ? undefined
      : key === 'top10'
        ? value - base
        : percentFrom(base, value),
  );
}

/** Holders, liquidity and top 10 share as percent change from their first value on one shared axis, with alerts marked on their day. */
function HistoryChart(props: {
  readonly rows: readonly Row[];
  readonly w: number;
  readonly flagged: ReadonlySet<string>;
  readonly marks: readonly Mark[];
  readonly shown: readonly SeriesKey[];
  readonly active: number | null;
  readonly onActive: (index: number | null) => void;
}) {
  const { w, flagged, marks, shown } = props;
  const known = props.rows.flatMap((row) => ('missing' in row ? [] : [row]));
  if (known.length === 0)
    return (
      <p class="muted">
        No holder counts yet. The first daily snapshot draws the chart.
      </p>
    );
  const { top, bottom, right } = CHART;
  const { h } = chartBox(w);
  const plotH = h - top - bottom;
  const drawn = shown.slice(0, 1);
  const readings = props.rows.filter(
    (row) => figureOf(row, drawn[0] ?? 'holders') !== undefined,
  ).length;
  const few = !showsLine(readings);
  // With few readings the empty days are left off, so the points fill the plot over their own dates.
  const rows = few
    ? props.rows.filter(
        (row) => figureOf(row, drawn[0] ?? 'holders') !== undefined,
      )
    : props.rows;
  const active =
    props.active === null
      ? null
      : rows.findIndex((row) => row.day === props.rows[props.active ?? 0]?.day);
  const onActive = (index: number | null) => {
    const day = index === null ? undefined : rows[index]?.day;
    props.onActive(
      day === undefined ? null : props.rows.findIndex((row) => row.day === day),
    );
  };
  const unit = drawn[0] === 'top10' ? ' pts' : '%';
  const [label = ''] = drawn.map(
    (key) => SERIES.find((s) => s.key === key)?.label ?? key,
  );
  const changes = new Map(drawn.map((key) => [key, seriesChanges(rows, key)]));
  const scale = fittedAxis(
    [...changes.values()].flatMap((list) => list.flatMap((n) => n ?? [])),
  );
  const left = Math.max(
    chartBox(w).left,
    axisRoom(scale.ticks.map((tick) => percentLabel(tick, unit))),
  );
  const inset = few ? (w - left - right) / (2 * rows.length) : 0;
  const x = (i: number) =>
    left +
    inset +
    (i * (w - left - right - 2 * inset)) / Math.max(1, rows.length - 1);
  const yOf = (percent: number) =>
    top + (1 - (percent - scale.lo) / (scale.hi - scale.lo || 1)) * plotH;
  const y = (key: SeriesKey, i: number) => yOf(changes.get(key)?.[i] ?? 0);
  const runs = (key: SeriesKey): string[][] => {
    const out: string[][] = [[]];
    rows.forEach((_, i) => {
      if (changes.get(key)?.[i] === undefined) out.push([]);
      else out.at(-1)?.push(`${x(i).toFixed(1)},${y(key, i).toFixed(1)}`);
    });
    return out.filter((run) => run.length > 0);
  };
  const area = (run: string[]) => {
    const first = run[0]?.split(',')[0] ?? '0';
    const last = run.at(-1)?.split(',')[0] ?? '0';
    return `${run.join(' ')} ${last},${String(h - bottom)} ${first},${String(h - bottom)}`;
  };
  const every = Math.ceil(
    rows.length / Math.max(2, Math.floor((w - left - right) / 80)),
  );
  const dated = rows.flatMap((row, i) =>
    (rows.length - 1 - i) % every === 0 ? [{ day: row.day, i }] : [],
  );
  const step = (w - left - right - 2 * inset) / Math.max(1, rows.length - 1);
  const seededRuns = rows.flatMap((row, i) =>
    !few && 'seeded' in row && row.seeded && known.some((k) => !k.seeded)
      ? [i]
      : [],
  );
  const lastSeeded = seededRuns.at(-1);
  const bandWidth =
    lastSeeded === undefined
      ? 0
      : Math.min(w - right, x(lastSeeded) + step / 2) - left;
  const at = (event: PointerEvent) => {
    const box = (event.currentTarget as SVGElement).getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * w;
    return Math.min(
      rows.length - 1,
      Math.max(0, Math.round((px - left - inset) / step)),
    );
  };
  return (
    <svg
      class="chart"
      viewBox={`0 0 ${String(w)} ${String(h)}`}
      role="img"
      tabIndex={0}
      aria-label={`${label} by day`}
      onPointerMove={(event) => {
        onActive(at(event));
      }}
      onPointerLeave={() => {
        onActive(null);
      }}
      onBlur={() => {
        onActive(null);
      }}
      onKeyDown={(event) => {
        const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (move === undefined) return;
        event.preventDefault();
        const from = active ?? rows.length - 1;
        onActive(Math.min(rows.length - 1, Math.max(0, from + move)));
      }}
    >
      <defs>
        <linearGradient id="holders-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--good)" stop-opacity="0.35" />
          <stop offset="1" stop-color="var(--good)" stop-opacity="0" />
        </linearGradient>
      </defs>
      {seededRuns.length > 0 && lastSeeded !== undefined && (
        <g>
          <rect
            class="seeded-band"
            x={left}
            y={top}
            width={bandWidth}
            height={plotH}
          />
          <text class="seeded-label" x={left + 6} y={h - bottom - 6}>
            {seededLabel(bandWidth)}
          </text>
        </g>
      )}
      <text
        class="chart-title"
        x={w - right - 6}
        y={top + 14}
        text-anchor="end"
      >
        {unit === '%' ? label : `${label}, change in points`}
      </text>
      {scale.ticks.map((tick) => (
        <line
          key={tick}
          class="grid-line"
          x1={left}
          x2={w - right}
          y1={yOf(tick)}
          y2={yOf(tick)}
        />
      ))}
      {scale.lo < 0 && scale.hi > 0 && (
        <line
          class="zero-line"
          x1={left}
          x2={w - right}
          y1={yOf(0)}
          y2={yOf(0)}
        />
      )}
      {scale.ticks.map((tick) => (
        <text
          key={tick}
          class="axis axis-y"
          x={left - 8}
          y={yOf(tick) + 4}
          text-anchor="end"
        >
          {percentLabel(tick, unit)}
        </text>
      ))}
      {marks.flatMap((mark) => {
        const i = rows.findIndex((row) => row.day === mark.day);
        if (i < 0) return [];
        const mx = x(i);
        return (
          <g
            key={`${mark.kind}${mark.day}${mark.text}`}
            class={`mark mark-${mark.kind}`}
          >
            <line class="alert-line" x1={mx} x2={mx} y1={top} y2={h - bottom} />
            <path
              class="alert-flag"
              d={`M${String(mx - 6)},${String(h - bottom + 12)} L${String(mx + 6)},${String(h - bottom + 12)} L${String(mx)},${String(h - bottom + 1)} Z`}
            />
            <title>
              {mark.kind === 'live' ? 'Live' : 'Replay'}: {mark.text} on{' '}
              {formatDate(mark.day)}
            </title>
          </g>
        );
      })}
      {drawn.flatMap((key) =>
        runs(key)
          .filter((run) => run.length > 1)
          .map((run) => (
            <g key={`${key}${run[0] ?? ''}`}>
              {key === 'holders' && !few && (
                <polygon points={area(run)} fill="url(#holders-fill)" />
              )}
              <polyline class={`trace ${key}`} points={run.join(' ')} />
            </g>
          )),
      )}
      {drawn.flatMap((key) =>
        rows.map((row, i) => {
          const figure = figureOf(row, key);
          if (figure === undefined) return null;
          const flag = key === 'holders' && flagged.has(row.day);
          return (
            <circle
              key={`${key}${row.day}`}
              class={
                key !== 'holders'
                  ? `dot ${key}`
                  : flag
                    ? 'dot flagged'
                    : 'seeded' in row && row.seeded
                      ? 'dot seeded'
                      : 'dot'
              }
              cx={x(i)}
              cy={y(key, i)}
              r={flag ? 5.5 : key === 'holders' || !showsLine(readings) ? 4 : 3}
            >
              <title>
                {formatDate(row.day)}: {formatFigure(figure)}
                {sinceSuffix(known, key, row.day)}
              </title>
            </circle>
          );
        }),
      )}
      {active !== null && (
        <g class="cursor">
          <line x1={x(active)} x2={x(active)} y1={top} y2={h - bottom} />
          {drawn.map((key) => {
            const row = rows[active];
            const figure = row === undefined ? undefined : figureOf(row, key);
            return figure === undefined ? null : (
              <circle
                key={key}
                class={`dot hover ${key}`}
                cx={x(active)}
                cy={y(key, active)}
                r="6"
              />
            );
          })}
        </g>
      )}
      {dated.map(({ day, i }) => (
        <text
          key={day}
          class="axis axis-x"
          x={x(i)}
          y={h - 8}
          text-anchor={
            few
              ? 'middle'
              : i === 0
                ? 'start'
                : i === rows.length - 1
                  ? 'end'
                  : 'middle'
          }
        >
          {shortDate(day)}
        </text>
      ))}
    </svg>
  );
}

function Legend(props: {
  readonly rows: readonly Row[];
  readonly flagged: ReadonlySet<string>;
  readonly marks: readonly Mark[];
}) {
  const { rows, flagged, marks } = props;
  const known = rows.flatMap((row) => ('missing' in row ? [] : [row]));
  const items: [string, string][] = [
    ['own', 'Watch snapshot, one a day'],
    ['seeded', "Seeded day, from CoinGecko's holders chart"],
    ['flagged', 'Day a rule would have fired'],
    ['live', 'Alert that fired on a live snapshot'],
    ['replayed', 'Replay: a rule would have fired on this day'],
  ];
  const present = (kind: string) =>
    kind === 'flagged'
      ? known.some((row) => flagged.has(row.day))
      : kind === 'live'
        ? marks.some((mark) => mark.kind === 'live')
        : kind === 'replayed'
          ? marks.some((mark) => mark.kind === 'replay')
          : known.some((row) => (kind === 'seeded') === row.seeded);
  return (
    <ul class="legend">
      {items
        .filter(([kind]) => present(kind))
        .map(([kind, text]) => (
          <li key={kind}>
            <span class={`swatch ${kind}`} aria-hidden="true" />
            {text}
          </li>
        ))}
    </ul>
  );
}

const changeText = (key: SeriesKey, now: number, before: number): string =>
  key === 'top10'
    ? signedPoints(now - before)
    : before === 0
      ? ''
      : signedPct((now - before) / before);

/** A point's own reading time, so a snapshot is not mistaken for the live figures beside the chart. */
const takenAt = (point: HistoryPoint): string =>
  point.seeded
    ? `Snapshot ${shortDate(point.day)}, daily chart`
    : `Snapshot ${shortDate(point.day)} at ${point.holders.source.fetchedAt.slice(11, 16)} UTC`;

/** The move of a series on a day since its previous reading, with the day it is measured against. */
function sinceText(
  points: readonly HistoryPoint[],
  key: SeriesKey,
  day: string,
): string {
  const own = points.filter((point) => point[key] !== undefined);
  const at = own.findIndex((point) => point.day === day);
  const previous = own[at - 1];
  const now = own[at]?.[key]?.value;
  const before = previous?.[key]?.value;
  if (previous === undefined || now === undefined || before === undefined)
    return '';
  const change = changeText(key, now, before);
  return change === '' ? '' : `${change} ${basisLabel(previous.day, day)}`;
}

const sinceSuffix = (
  points: readonly HistoryPoint[],
  key: SeriesKey,
  day: string,
): string => {
  const text = sinceText(points, key, day);
  return text === '' ? '' : ` (${text})`;
};

/** One toggle per series that carries its latest value, when it was read and its move since the previous reading. */
function SeriesChips(props: {
  readonly known: readonly HistoryPoint[];
  readonly shown: readonly SeriesKey[];
  readonly onToggle: (key: SeriesKey) => void;
}) {
  const { known, shown, onToggle } = props;
  return (
    <div class="series-chips" role="group" aria-label="Series on the chart">
      {SERIES.flatMap(({ key, label }) => {
        const own = known.filter((point) => point[key] !== undefined);
        const point = own.at(-1);
        const latest = point?.[key];
        if (point === undefined || latest === undefined) return [];
        const on = shown.includes(key);
        return (
          <button
            key={key}
            type="button"
            class={`series-chip ${key}`}
            aria-pressed={on}
            disabled={on && shown.length === 1}
            onClick={() => {
              onToggle(key);
            }}
          >
            <span class={`swatch-line ${key}`} aria-hidden="true" />
            <span class="s-label">{label}</span>
            <span class="s-value">{formatFigure(latest)}</span>
            <span class="s-at">{takenAt(point)}</span>
            <span class="s-change">
              {own.length > 1
                ? sinceText(known, key, point.day)
                : 'first reading, no line yet'}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function HolderHistory({
  points,
  flagged,
  marks,
}: {
  readonly points: readonly HistoryPoint[];
  readonly flagged: ReadonlySet<string>;
  readonly marks: readonly Mark[];
}) {
  const { rows, cut } = lastDays(points);
  const [hidden, setHidden] = useState<readonly SeriesKey[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(CHART.w);
  const phone = useMedia(PHONE);
  const [pick, setPick] = useState<SeriesKey | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const known = rows.flatMap((row) => ('missing' in row ? [] : [row]));
  const present = SERIES.filter(({ key }) =>
    known.some((point) => point[key] !== undefined),
  ).map(({ key }) => key);
  const picked = present.find((key) => key === pick) ?? present[0];
  const shown = phone
    ? present.filter((key) => key === picked)
    : present.filter((key) => !hidden.includes(key));
  const drawable = present.some(
    (key) => known.filter((point) => point[key] !== undefined).length > 1,
  );
  useEffect(() => {
    const el = box.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const read = () => {
      if (el.clientWidth > 0)
        setWidth(Math.min(CHART.w, Math.max(280, Math.round(el.clientWidth))));
    };
    read();
    const watcher = new ResizeObserver(read);
    watcher.observe(el);
    return () => {
      watcher.disconnect();
    };
  }, [drawable]);
  const columns = Math.max(
    1,
    Math.min(shown.length, Math.floor(width / CHART_MIN_W)),
  );
  const cellW = Math.floor((width - CHART_GAP * (columns - 1)) / columns);
  return (
    <>
      <h3>History by day{cut ? `, last ${String(SHOWN_DAYS)} days` : ''}</h3>
      <p class="muted small">
        Each chart shows the change since its first day. The chips show today's
        values and the table lists every day. CG after a figure links to its
        CoinGecko source.
      </p>
      <SeriesChips
        known={known}
        shown={shown}
        onToggle={(key) => {
          if (phone) setPick(key);
          else
            setHidden((now) =>
              now.includes(key) ? now.filter((k) => k !== key) : [...now, key],
            );
        }}
      />
      {drawable ? (
        <>
          <div class="chart-scroll" ref={box}>
            <div
              class="chart-row"
              style={{ gridTemplateColumns: `repeat(${String(columns)}, 1fr)` }}
            >
              {shown.map((key) => (
                <HistoryChart
                  key={key}
                  rows={rows}
                  w={cellW}
                  flagged={flagged}
                  marks={marks}
                  shown={[key]}
                  active={hover}
                  onActive={setHover}
                />
              ))}
            </div>
          </div>
          <Legend rows={rows} flagged={flagged} marks={marks} />
        </>
      ) : (
        <p class="muted small no-chart">
          The chart starts after the second daily snapshot.
        </p>
      )}
      {rows.some((row) => 'seeded' in row && row.seeded) && (
        <p class="muted small">
          Seeded days come from before the watch began and raise no alerts. They
          hold holder counts only.
        </p>
      )}
      <details class="daily" open={!phone}>
        <summary>Daily values</summary>
        <div class="history-head" aria-hidden="true">
          <span>Day</span>
          <span class="values">
            {SERIES.filter(({ key }) => present.includes(key)).map(
              ({ key, label }) => (
                <span key={key}>{label}</span>
              ),
            )}
          </span>
          <span>Taken</span>
        </div>
        <ol class="history" data-scroll-list>
          {rows.map((row) =>
            'missing' in row ? (
              <li key={row.day} class="missing">
                <span class="day">{formatDate(row.day)}</span>
                <span class="muted">no data for this day</span>
              </li>
            ) : (
              <li key={row.day} class={row.seeded ? 'seeded' : ''}>
                <span class="day">{formatDate(row.day)}</span>
                <span class="values">
                  {SERIES.filter(({ key }) => present.includes(key)).map(
                    ({ key, label }) => {
                      const figure = row[key];
                      return (
                        <span key={key} class="cell" data-label={label}>
                          {figure === undefined ? (
                            <span class="muted">seeded day, holders only</span>
                          ) : (
                            <FigureValue figure={figure} />
                          )}
                        </span>
                      );
                    },
                  )}
                </span>
                <span class="tag">
                  {row.seeded
                    ? 'seeded'
                    : `at ${row.holders.source.fetchedAt.slice(11, 16)} UTC`}
                </span>
              </li>
            ),
          )}
        </ol>
      </details>
    </>
  );
}

function watchSources(data: WatchData): { label: string; source: Source }[] {
  const last = data.snapshots.at(-1);
  const seed = data.seeded.at(-1);
  return [
    ...(last
      ? [
          { label: LIQUIDITY_LABEL, source: last.sources.pools },
          { label: 'Holders', source: last.sources.info },
          { label: 'Top 10 wallets', source: last.sources.topHolders },
        ]
      : []),
    ...(seed ? [{ label: 'Seeded holders', source: seed.holders.source }] : []),
    ...data.alerts.map((alert) => ({
      label: `Alert, ${ALERT_TEXT[alert.kind]}`,
      source: alert.after.source,
    })),
    ...replays(data).map(({ alert }) => ({
      label: `Replay, ${ALERT_TEXT[alert.kind]}`,
      source: alert.after.source,
    })),
  ];
}

/** The cron runs at the top of every hour and skips a token that already has today's snapshot. */
export function nextRun(lastDay: string | undefined, now: Date): string {
  const hour = Math.floor(now.getTime() / 3_600_000) + 1;
  const next =
    lastDay === now.toISOString().slice(0, 10)
      ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
      : hour * 3_600_000;
  const at = new Date(next).toISOString();
  return `${formatDate(at)}, ${at.slice(11, 13)}:00 UTC`;
}

/** Tokens watched before the date was kept fall back to their earliest snapshot, then their earliest seeded day. */
const watchStart = (data: WatchData): string | undefined =>
  data.since ?? data.snapshots[0]?.day ?? data.seeded[0]?.day;

export const watchedLine = (data: WatchData, now = new Date()): string => {
  const start = watchStart(data);
  return `${start === undefined ? 'Watched' : `Watched since ${formatDate(start)}`}. First snapshot ${nextRun(undefined, now)}.`;
};

/** What the agent last did, from the watch's own snapshots only. */
function AgentStrip(props: {
  readonly data: WatchData;
  readonly busy: boolean;
  readonly onCheck: () => void;
  readonly notes: readonly (string | null)[];
}) {
  const { data, busy, onCheck, notes } = props;
  const last = data.snapshots.at(-1);
  const count = data.alerts.length;
  const cells: [string, string][] = [
    ['Last run', last ? formatUtc(last.sources.info.fetchedAt) : 'Not yet'],
    ...(watchStart(data) === undefined
      ? []
      : ([['Watched since', formatDate(watchStart(data) ?? '')]] as [
          string,
          string,
        ][])),
    ['Looks at', 'Liquidity, holders, top 10 wallets'],
    ...(last
      ? [
          [
            'Found',
            count === 0
              ? 'No rule triggered'
              : `${String(count)} alert${count === 1 ? '' : 's'}`,
          ] as [string, string],
        ]
      : []),
    ['Next snapshot', nextRun(last?.day, new Date())],
  ];
  return (
    <div class="agent-strip">
      <dl>
        {cells.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd class={label === 'Found' && count > 0 ? 'bad' : ''}>{value}</dd>
          </div>
        ))}
      </dl>
      <div class="strip-action">
        <button type="button" class="ghost" disabled={busy} onClick={onCheck}>
          {busy ? 'Checking...' : 'Check now'}
        </button>
        {notes.map(
          (note) =>
            note !== null && (
              <p key={note} class="muted small" role="status">
                {note}
              </p>
            ),
        )}
      </div>
    </div>
  );
}

export function WatchView(props: {
  readonly mint: string;
  readonly fetchFn: typeof fetch;
  readonly remote: Remote<WatchData | null>;
  readonly reload: () => void;
  /** The token page's figures, which give the rules a current value before the first snapshot. */
  readonly figures?: readonly Figure[];
}) {
  const { mint, fetchFn, remote, reload, figures } = props;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [checked, setChecked] = useState<string | null>(null);
  const [limit, setLimit] = useState<string | null>(null);
  const shown = useRef<WatchData | null | undefined>(undefined);
  if (remote.status === 'ok') shown.current = remote.data;
  // A reload after Check now keeps the last answer on screen instead of blanking the section.
  const view: Remote<WatchData | null> =
    remote.status === 'loading' && shown.current !== undefined
      ? { status: 'ok', data: shown.current }
      : remote;

  const act = (work: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(null);
    setLimit(null);
    work()
      .then(reload, (error: unknown) => {
        if (error instanceof ApiError && error.lastCheckedAt !== undefined) {
          const last = Date.parse(error.lastCheckedAt);
          setLimit(
            `Last checked ${utcTime(last)} UTC. Next check possible at ${utcTime(last + COOLDOWN_MS)} UTC`,
          );
        } else setFailure(message(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const historyCard = (data: WatchData) => (
    <HolderHistory
      points={history(data)}
      flagged={new Set(replays(data).map((item) => item.to))}
      marks={alertMarks(data)}
    />
  );
  const stripCard = (data: WatchData) => (
    <AgentStrip
      data={data}
      busy={busy}
      notes={[checked, limit]}
      onCheck={() => {
        act(() =>
          runWatch(fetchFn, mint).then(({ alerts }) => {
            const at = utcTime(Date.now());
            setChecked(
              `Checked ${at} UTC, ${
                alerts.length === 0
                  ? 'no alert'
                  : `${String(alerts.length)} alert${alerts.length === 1 ? '' : 's'} found`
              }`,
            );
          }),
        );
      }}
    />
  );
  const alertsCard = (data: WatchData) => (
    <AlertList alerts={data.alerts} replayed={replays(data)} />
  );
  const rulesCard = (data: WatchData) => (
    <>
      <Rules
        alerts={data.alerts}
        standing={standing(data, history(data))}
        figures={figures ?? []}
      />
      <details class="note">
        <summary>How the watch works</summary>
        <p>{SCHEDULE} Check now runs at most once an hour per token.</p>
        <p>
          Alerts also appear in the agent activity list on the home page.
          Nothing is sent anywhere else.
        </p>
      </details>
    </>
  );
  return (
    <section class="card watch" aria-labelledby="watch-h">
      <h2 id="watch-h">
        Daily watch
        {view.status === 'ok' && (
          <span class={view.data === null ? 'chip' : 'chip good'}>
            {view.data === null
              ? 'Not watched yet'
              : view.data.snapshots.length === 0
                ? 'Watched, first snapshot due'
                : 'Watched daily by the agent'}
          </span>
        )}
      </h2>
      <Async remote={view} what="watch">
        {(data) =>
          data === null ? (
            <>
              <p>
                The agent raises an alert when liquidity, holders or the biggest
                wallets move sharply.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  act(() => addWatch(fetchFn, mint));
                }}
              >
                Watch this token daily
              </button>
              <Rules alerts={[]} standing={null} figures={figures ?? []} />
              <details class="note">
                <summary>How the watch works</summary>
                <p>
                  {SCHEDULE} Each snapshot is compared with the latest stored
                  one. Check now runs at most once an hour per token.
                </p>
              </details>
            </>
          ) : (
            <>
              {data.snapshots.length === 0 && (
                <p class="waiting" role="status">
                  {watchedLine(data)}
                </p>
              )}
              <Segments
                label="Watch sections"
                parts={[
                  { id: 'history', name: 'History', node: historyCard(data) },
                  { id: 'alerts', name: 'Alerts', node: alertsCard(data) },
                  { id: 'rules', name: 'Rules', node: rulesCard(data) },
                  { id: 'agent', name: 'Agent', node: stripCard(data) },
                ]}
              >
                {stripCard(data)}
                <div class="watch-grid">
                  <div>{historyCard(data)}</div>
                  <div>
                    {alertsCard(data)}
                    {rulesCard(data)}
                  </div>
                </div>
              </Segments>
              <SourcesMark
                line
                ariaLabel="Sources of the daily watch"
                entries={watchSources(data)}
              />
            </>
          )
        }
      </Async>
      {busy && (
        <p class="muted" role="status">
          Working...
        </p>
      )}
      {failure !== null && (
        <p class="error" role="alert">
          {failure}
        </p>
      )}
    </section>
  );
}
