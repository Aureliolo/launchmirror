import { useState } from 'preact/hooks';
import {
  groupRuns,
  shortMint,
  SNAPSHOT_TEXT,
  type ActivityRow,
} from '../shared/activity';
import { formatUtcSeconds } from '../shared/cohort-wording';
import { initial } from './launches-view';

const isAlert = (row: ActivityRow): boolean => row.text !== SNAPSHOT_TEXT;

export function ActivityView({
  rows,
}: {
  readonly rows: readonly ActivityRow[];
}) {
  const [alertsOnly, setAlertsOnly] = useState(false);
  const shown = alertsOnly ? rows.filter(isAlert) : rows;
  const entries = groupRuns(shown);
  const hasAlert = (entry: { readonly rows: readonly ActivityRow[] }) =>
    entry.rows.some(isAlert);
  const alerts = entries.filter(hasAlert).length;
  const runs = groupRuns(rows).filter((entry) => !hasAlert(entry)).length;
  return (
    <section class="card agent-log" aria-labelledby="activity-h">
      <h2 id="activity-h">What the agent did</h2>
      {rows.length === 0 ? (
        <p class="muted empty">
          No runs yet. The agent takes one snapshot a day of each watched token.
          Open a token and press Watch this token daily.
        </p>
      ) : (
        <>
          <div class="log-head">
            <p class="muted">
              One snapshot a day per watched token. Alerts are marked in red.
              <span class="log-count">
                {String(runs)} {runs === 1 ? 'snapshot run' : 'snapshot runs'},{' '}
                {String(alerts)} {alerts === 1 ? 'alert' : 'alerts'} shown
              </span>
            </p>
            <button
              type="button"
              class="ghost"
              aria-pressed={alertsOnly}
              onClick={() => {
                setAlertsOnly(!alertsOnly);
              }}
            >
              Alerts only
            </button>
          </div>
          {shown.length === 0 && (
            <p class="muted empty">No alerts among the latest events.</p>
          )}
          <ul class="activity" data-scroll-list>
            {entries.map((entry, index) => {
              const [row] = entry.rows;
              if (row === undefined) return null;
              const when = (
                <span class="muted when">{formatUtcSeconds(entry.at)}</span>
              );
              if (entry.rows.length > 1)
                return (
                  <li key={`${entry.at}${String(index)}`} class="run">
                    {when}
                    <span class="run-title">
                      Snapshot of {String(entry.rows.length)} watched tokens
                    </span>
                    <span class="muted what run-tokens">
                      {entry.rows
                        .map((r) => r.name ?? shortMint(r.mint))
                        .join(', ')}
                    </span>
                  </li>
                );
              const label = row.name ?? shortMint(row.mint);
              return (
                <li
                  key={`${row.at}${row.mint}${String(index)}`}
                  class={isAlert(row) ? 'alerted' : ''}
                >
                  {when}
                  <span class="token-cell">
                    <a class="token" href={`/?mint=${row.mint}`}>
                      {row.image === undefined ? (
                        <span class="logo" aria-hidden="true">
                          {row.name === undefined ? '' : initial(row.name)}
                        </span>
                      ) : (
                        <img src={row.image} alt="" width="28" height="28" />
                      )}
                      <span class="token-name">{label}</span>
                    </a>
                    {row.symbol !== undefined &&
                      row.symbol.toLowerCase() !== row.name?.toLowerCase() && (
                        <span class="muted">{row.symbol}</span>
                      )}
                  </span>
                  <code class="muted mint">
                    {row.name === undefined ? '' : shortMint(row.mint)}
                  </code>
                  <span class="what">
                    {row.text}
                    {!isAlert(row) && (
                      <span class="muted checked">
                        Checked liquidity, holders and the top 10 wallets
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
