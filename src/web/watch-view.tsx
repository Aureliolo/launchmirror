import { useRef, useState } from 'preact/hooks';
import type { Figure } from '../shared/evidence';
import { ALERT_TEXT } from '../shared/activity';
import { formatDate } from '../shared/cohort-wording';
import { replayHolders, type Alert } from '../shared/watch-diff';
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

function AlertItem({ alert }: { readonly alert: Alert }) {
  return (
    <li>
      <strong>{ALERT_TEXT[alert.kind]}</strong>
      {alert.wallet !== undefined && <span class="muted"> {alert.wallet}</span>}
      <br />
      {alert.before.label}: before <FigureValue figure={alert.before} />, after{' '}
      <FigureValue figure={alert.after} />
    </li>
  );
}

function Replay({ points }: { readonly points: WatchData['seeded'] }) {
  const replayed = replayHolders(points);
  return (
    <>
      <h3>What the watch would have flagged</h3>
      <p class="muted">
        Replayed from CoinGecko's holder history with the same rules as live
        alerts. These are not live alerts.
      </p>
      {replayed.length === 0 ? (
        <p class="muted">No day in this history would have raised an alert.</p>
      ) : (
        <ul class="alerts">
          {replayed.map(({ from, to, alert }) => (
            <li key={`${to}${alert.kind}`}>
              <span class="muted">
                {formatDate(from)} to {formatDate(to)}:{' '}
              </span>
              <strong>{ALERT_TEXT[alert.kind]}</strong>
              <br />
              {alert.before.label}: before <FigureValue figure={alert.before} />
              , after <FigureValue figure={alert.after} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function HolderHistory({
  points,
}: {
  readonly points: readonly HistoryPoint[];
}) {
  const max = Math.max(1, ...points.map((p) => p.holders.value));
  const { rows, cut } = lastDays(points);
  return (
    <>
      <p class="muted">
        Holders by day{cut ? `, the last ${String(SHOWN_DAYS)} days` : ''}. Bars
        marked seeded come from CoinGecko's holders chart, the others from this
        watch's own snapshots, one a day.
      </p>
      {rows.some((row) => 'seeded' in row && row.seeded) && (
        <p class="muted">
          Seeded days come from before the watch began and raise no alerts.
        </p>
      )}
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
              <span class="bar" aria-hidden="true">
                <span
                  class="fill"
                  style={{
                    width: `${String((row.holders.value / max) * 100)}%`,
                  }}
                />
              </span>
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
    </>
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
    <section aria-labelledby="watch-h">
      <h2 id="watch-h">Daily watch</h2>
      <Async remote={view} what="watch">
        {(data) =>
          data === null ? (
            <>
              <p>
                The watch takes one snapshot a day. Each one is compared with
                the latest stored snapshot, and an alert fires when liquidity,
                holders or the biggest wallets move sharply between the two.
                Check now runs at most once an hour per token.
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
            </>
          ) : (
            <>
              <p class="muted">
                The watch takes one snapshot a day. Check now runs at most once
                an hour per token.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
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
              >
                {busy ? 'Checking...' : 'Check now'}
              </button>
              {checked !== null && (
                <p class="muted" role="status">
                  {checked}
                </p>
              )}
              {limit !== null && (
                <p class="muted" role="status">
                  {limit}
                </p>
              )}
              <HolderHistory points={history(data)} />
              <h3>Alerts</h3>
              <p class="muted">
                Alerts appear here and in the agent activity list on the home
                page. Nothing is sent anywhere else.
              </p>
              {data.alerts.length === 0 ? (
                <p class="muted">No alerts so far.</p>
              ) : (
                <ul class="alerts">
                  {data.alerts.map((alert, index) => (
                    <AlertItem
                      key={`${alert.kind}${String(index)}`}
                      alert={alert}
                    />
                  ))}
                </ul>
              )}
              <Replay points={data.seeded} />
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
