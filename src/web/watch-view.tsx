import { useRef, useState } from 'preact/hooks';
import type { Figure, Source } from '../shared/evidence';
import { ALERT_TEXT } from '../shared/activity';
import { formatDate, formatUtc } from '../shared/cohort-wording';
import {
  replayHolders,
  THRESHOLDS,
  type Alert,
  type AlertKind,
} from '../shared/watch-diff';
import { addWatch, ApiError, runWatch, type WatchData } from './api';
import { Async, FigureValue, message, type Remote } from './ui';

interface HistoryPoint {
  readonly day: string;
  readonly seeded: boolean;
  readonly holders: Figure;
}

const SHOWN_DAYS = 14;
const COOLDOWN_MS = 3_600_000;

const utcTime = (ms: number): string =>
  new Date(ms).toISOString().slice(11, 16);

function history(data: WatchData): HistoryPoint[] {
  const byDay = new Map<string, HistoryPoint>();
  for (const point of data.seeded)
    byDay.set(point.day, {
      day: point.day,
      seeded: true,
      holders: point.holders,
    });
  for (const snapshot of data.snapshots)
    byDay.set(snapshot.day, {
      day: snapshot.day,
      seeded: false,
      holders: {
        id: `holders.snapshot.${snapshot.day}`,
        value: snapshot.holders,
        label: 'Holders',
        unit: 'holders',
        source: snapshot.sources.info,
      },
    });
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

type Row = HistoryPoint | { readonly day: string; readonly missing: true };

/** The last 14 days up to the newest point, with a row for each day that has no data. */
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

function SourceLine({ source }: { readonly source: Source }) {
  return (
    <span class="source-line">
      Source: CoinGecko{' '}
      {source.page === undefined ? (
        <code class="api">{source.endpoint}</code>
      ) : (
        <>
          (
          <a href={source.page} target="_blank" rel="noreferrer">
            {source.page.includes('/pools/')
              ? 'GeckoTerminal pool page'
              : 'GeckoTerminal token page'}
          </a>
          )
        </>
      )}
    </span>
  );
}

const pct = (fraction: number) => `${String(Math.round(fraction * 100))}%`;

const RULE_TEXT: Readonly<Record<AlertKind, string>> = {
  'liquidity-down': `Liquidity drops ${pct(THRESHOLDS.liquidityDrop)} or more`,
  'holders-down': `Holders drop ${pct(THRESHOLDS.holdersDrop)} or more`,
  'wallet-share-up': `A wallet's share rises ${String(THRESHOLDS.walletSharePoints)} points or more`,
  'top10-share-up': `Top 10 share rises ${String(THRESHOLDS.top10SharePoints)} points or more`,
};

const RULE_KINDS = Object.keys(RULE_TEXT) as AlertKind[];

/** One fired rule: what fired, the values either side of the rule, when and where from. */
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
        <SourceLine source={alert.after.source} />
      </p>
    </li>
  );
}

function Rules({ alerts }: { readonly alerts: readonly Alert[] }) {
  return (
    <>
      <h3>Rules</h3>
      <ul class="rules">
        {RULE_KINDS.map((kind) => {
          const fired = alerts.some((alert) => alert.kind === kind);
          return (
            <li key={kind} class={fired ? 'fired' : ''}>
              <span>{RULE_TEXT[kind]}</span>
              <span class="rule-state">
                {fired ? 'Fired' : 'Not triggered'}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Live alerts first, then what the same rules would have flagged in the seeded history. */
function AlertList(props: {
  readonly alerts: readonly Alert[];
  readonly seeded: WatchData['seeded'];
}) {
  const replayed = replayHolders(props.seeded);
  return (
    <>
      <h3>Alerts</h3>
      <ul class="alerts">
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

const CHART = { w: 640, h: 250, left: 68, right: 16, top: 14, bottom: 34 };

/** The axis spans at least the holders rule's threshold, so a small drift stays small. */
function holdersAxis(lo: number, hi: number): { lo: number; hi: number } {
  const minSpan = hi * THRESHOLDS.holdersDrop;
  const mid = (lo + hi) / 2;
  const half = Math.max(hi - lo, minSpan) / 2;
  const pad = half * 0.1;
  return { lo: Math.max(0, mid - half - pad), hi: mid + half + pad };
}

/** Three round ticks that cover the axis, so labels read 7,000 and 7,500 and never 7,514. */
function niceAxis(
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

const shortDate = (iso: string) => formatDate(iso).replace(/ \d{4}$/, '');

/** Holders over the shown days: a line with a dot per day, red where the replay would have alerted. */
function HolderChart(props: {
  readonly rows: readonly Row[];
  readonly flagged: ReadonlySet<string>;
}) {
  const { rows, flagged } = props;
  const known = rows.flatMap((row) => ('missing' in row ? [] : [row]));
  if (known.length === 0)
    return (
      <p class="muted">
        No holder counts yet. The first daily snapshot draws the chart.
      </p>
    );
  const values = known.map((p) => p.holders.value);
  const wide = holdersAxis(Math.min(...values), Math.max(...values));
  const axis = niceAxis(wide.lo, wide.hi);
  const span = axis.hi - axis.lo || 1;
  const { w, h, left, right, top, bottom } = CHART;
  const x = (i: number) =>
    left + (i * (w - left - right)) / Math.max(1, rows.length - 1);
  const y = (v: number) =>
    top + (1 - (v - axis.lo) / span) * (h - top - bottom);
  const runs: string[][] = [[]];
  rows.forEach((row, i) => {
    if ('missing' in row) runs.push([]);
    else
      runs
        .at(-1)
        ?.push(`${x(i).toFixed(1)},${y(row.holders.value).toFixed(1)}`);
  });
  const area = (run: string[]) => {
    const first = run[0]?.split(',')[0] ?? '0';
    const last = run.at(-1)?.split(',')[0] ?? '0';
    return `${run.join(' ')} ${last},${String(h - bottom)} ${first},${String(h - bottom)}`;
  };
  const lastKnown = known.at(-1);
  const ticks = [0, 0.5, 1].map((t) => ({
    at: top + t * (h - top - bottom),
    value: Math.round(axis.hi - t * span),
  }));
  const every = Math.ceil(rows.length / 6);
  const dated = rows.flatMap((row, i) =>
    (rows.length - 1 - i) % every === 0 ? [{ day: row.day, i }] : [],
  );
  return (
    <svg
      class="chart"
      viewBox={`0 0 ${String(w)} ${String(h)}`}
      role="img"
      aria-label="Holders by day"
    >
      <defs>
        <linearGradient id="holders-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--good)" stop-opacity="0.35" />
          <stop offset="1" stop-color="var(--good)" stop-opacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((tick) => (
        <g key={tick.at}>
          <line
            class="grid-line"
            x1={left}
            x2={w - right}
            y1={tick.at}
            y2={tick.at}
          />
          <text
            class="axis axis-y"
            x={left - 8}
            y={tick.at + 4}
            text-anchor="end"
          >
            {tick.value.toLocaleString('en-US')}
          </text>
        </g>
      ))}
      {runs
        .filter((run) => run.length > 1)
        .map((run) => (
          <g key={run[0]}>
            <polygon points={area(run)} fill="url(#holders-fill)" />
            <polyline class="trace" points={run.join(' ')} />
          </g>
        ))}
      {rows.map((row, i) =>
        'missing' in row ? null : (
          <circle
            key={row.day}
            class={
              flagged.has(row.day)
                ? 'dot flagged'
                : row.seeded
                  ? 'dot seeded'
                  : 'dot'
            }
            cx={x(i)}
            cy={y(row.holders.value)}
            r={flagged.has(row.day) ? 5.5 : 4}
          >
            <title>
              {formatDate(row.day)}: {row.holders.value.toLocaleString('en-US')}
            </title>
          </circle>
        ),
      )}
      {lastKnown && (
        <text
          class="last-label"
          x={x(rows.indexOf(lastKnown))}
          y={y(lastKnown.holders.value) - 12}
          text-anchor="end"
        >
          {lastKnown.holders.value.toLocaleString('en-US')} on{' '}
          {formatDate(lastKnown.day)},{' '}
          {lastKnown.seeded
            ? 'daily chart'
            : `${lastKnown.holders.source.fetchedAt.slice(11, 16)} UTC`}
        </text>
      )}
      {dated.map(({ day, i }) => (
        <text
          key={day}
          class="axis axis-x"
          x={x(i)}
          y={h - 10}
          text-anchor={
            i === 0 ? 'start' : i === rows.length - 1 ? 'end' : 'middle'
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
}) {
  const { rows, flagged } = props;
  const known = rows.flatMap((row) => ('missing' in row ? [] : [row]));
  const items: [string, string][] = [
    ['own', 'Watch snapshot, one a day'],
    ['seeded', "Seeded day, from CoinGecko's holders chart"],
    ['flagged', 'Day a rule would have fired'],
  ];
  const present = (kind: string) =>
    kind === 'flagged'
      ? known.some((row) => flagged.has(row.day))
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

function HolderHistory({
  points,
  flagged,
}: {
  readonly points: readonly HistoryPoint[];
  readonly flagged: ReadonlySet<string>;
}) {
  const { rows, cut } = lastDays(points);
  return (
    <>
      <h3>Holders by day{cut ? `, last ${String(SHOWN_DAYS)} days` : ''}</h3>
      <HolderChart rows={rows} flagged={flagged} />
      <Legend rows={rows} flagged={flagged} />
      {rows.some((row) => 'seeded' in row && row.seeded) && (
        <p class="muted small">
          Seeded days come from before the watch began and raise no alerts.
        </p>
      )}
      <details class="daily">
        <summary>Daily values</summary>
        <ol class="history">
          {rows.map((row) =>
            'missing' in row ? (
              <li key={row.day} class="missing">
                <span class="day">{formatDate(row.day)}</span>
                <span class="muted">no data for this day</span>
              </li>
            ) : (
              <li key={row.day} class={row.seeded ? 'seeded' : ''}>
                <span class="day">{formatDate(row.day)}</span>
                <FigureValue figure={row.holders} />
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

/** What the agent last did, from the watch's own snapshots only. */
function AgentStrip(props: {
  readonly data: WatchData;
  readonly busy: boolean;
  readonly onCheck: () => void;
  readonly notes: readonly (string | null)[];
}) {
  const { data, busy, onCheck, notes } = props;
  const last = data.snapshots.at(-1);
  const today = new Date().toISOString().slice(0, 10);
  const next = new Date(
    Date.parse(last?.day ?? today) + 86_400_000,
  ).toISOString();
  const pending = last?.day !== today;
  const count = data.alerts.length;
  const cells: [string, string][] = [
    ['Last run', last ? formatUtc(last.sources.info.fetchedAt) : 'Not yet'],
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
    [
      'Next run',
      pending ? 'Within the hour' : `${formatDate(next)}, 00:00 UTC`,
    ],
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
}) {
  const { mint, fetchFn, remote, reload } = props;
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

  return (
    <section class="card watch" aria-labelledby="watch-h">
      <h2 id="watch-h">
        Daily watch
        {view.status === 'ok' && (
          <span class={view.data === null ? 'chip' : 'chip good'}>
            {view.data === null
              ? 'Not watched yet'
              : 'Watched daily by the agent'}
          </span>
        )}
      </h2>
      <Async remote={view} what="watch">
        {(data) =>
          data === null ? (
            <>
              <p>
                The agent takes one snapshot a day and raises an alert when
                liquidity, holders or the biggest wallets move sharply.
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
              <details class="note">
                <summary>How the watch works</summary>
                <p>
                  Each snapshot is compared with the latest stored one. Check
                  now runs at most once an hour per token.
                </p>
              </details>
            </>
          ) : (
            <>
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
              <div class="watch-grid">
                <div>
                  <HolderHistory
                    points={history(data)}
                    flagged={
                      new Set(replayHolders(data.seeded).map((item) => item.to))
                    }
                  />
                </div>
                <div>
                  <AlertList alerts={data.alerts} seeded={data.seeded} />
                  <Rules alerts={data.alerts} />
                  <details class="note">
                    <summary>How the watch works</summary>
                    <p>
                      The watch takes one snapshot a day. Check now runs at most
                      once an hour per token.
                    </p>
                    <p>
                      Alerts also appear in the agent activity list on the home
                      page. Nothing is sent anywhere else.
                    </p>
                  </details>
                </div>
              </div>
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
