import { useState } from 'preact/hooks';
import type { Figure } from '../shared/evidence';
import type { Alert, AlertKind } from '../shared/watch-diff';
import { addWatch, runWatch, type WatchData } from './api';
import { Async, FigureValue, message, type Remote } from './ui';

const ALERT_TEXT: Readonly<Record<AlertKind, string>> = {
  'wallet-share-up': 'A wallet now holds a larger share',
  'liquidity-down': 'Liquidity fell',
  'holders-down': 'Holders fell',
  'top10-share-up': 'The top 10 wallets hold more',
};

interface HistoryPoint {
  readonly day: string;
  readonly seeded: boolean;
  readonly holders: Figure;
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

function HolderHistory({
  points,
}: {
  readonly points: readonly HistoryPoint[];
}) {
  const max = Math.max(1, ...points.map((p) => p.holders.value));
  return (
    <>
      <p class="muted">
        Holders by day. Bars marked seeded come from CoinGecko's holders chart,
        the others from this watch's own daily snapshots.
      </p>
      <ol class="history">
        {points.map((point) => (
          <li key={point.day} class={point.seeded ? 'seeded' : ''}>
            <span class="day">{point.day}</span>
            <span class="bar" aria-hidden="true">
              <span
                class="fill"
                style={{
                  width: `${String((point.holders.value / max) * 100)}%`,
                }}
              />
            </span>
            <FigureValue figure={point.holders} />
            {point.seeded && <span class="tag">seeded</span>}
          </li>
        ))}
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

  const act = (work: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(null);
    work()
      .then(reload, (error: unknown) => {
        setFailure(message(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <section aria-labelledby="watch-h">
      <h2 id="watch-h">Daily watch</h2>
      <Async remote={remote} what="watch">
        {(data) =>
          data === null ? (
            <>
              <p>
                Get one snapshot a day and an alert when liquidity, holders or
                the biggest wallets move sharply.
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
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  act(() => runWatch(fetchFn, mint));
                }}
              >
                Check now
              </button>
              <HolderHistory points={history(data)} />
              <h3>Alerts</h3>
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
