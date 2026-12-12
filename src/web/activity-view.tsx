import { useState } from 'preact/hooks';
import { shortMint, SNAPSHOT_TEXT, type ActivityRow } from '../shared/activity';
import { formatUtc } from '../shared/cohort-wording';
import { initial } from './launches-view';

const isAlert = (row: ActivityRow): boolean => row.text !== SNAPSHOT_TEXT;

export function ActivityView({
  rows,
}: {
  readonly rows: readonly ActivityRow[];
}) {
  const [alertsOnly, setAlertsOnly] = useState(false);
  const alerts = rows.filter(isAlert).length;
  const shown = alertsOnly ? rows.filter(isAlert) : rows;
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
                {String(rows.length - alerts)} snapshots, {String(alerts)}{' '}
                {alerts === 1 ? 'alert' : 'alerts'} in the latest{' '}
                {String(rows.length)} events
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
          <ul class="activity">
            {shown.map((row, index) => {
              const label = row.name ?? shortMint(row.mint);
              return (
                <li
                  key={`${row.at}${row.mint}${String(index)}`}
                  class={isAlert(row) ? 'alerted' : ''}
                >
                  <span class="muted when">{formatUtc(row.at)}</span>
                  <a class="token" href={`/?mint=${row.mint}`}>
                    {row.image === undefined ? (
                      <span class="logo" aria-hidden="true">
                        {row.name === undefined ? '' : initial(row.name)}
                      </span>
                    ) : (
                      <img src={row.image} alt="" width="28" height="28" />
                    )}
                    <span class="token-name">{label}</span>
                    {row.symbol !== undefined && (
                      <span class="muted">{row.symbol}</span>
                    )}
                    {row.name !== undefined && (
                      <code class="muted">{shortMint(row.mint)}</code>
                    )}
                  </a>
                  <span class="what">
                    {row.text}
                    {!isAlert(row) && (
                      <span class="muted checked">
                        Checked liquidity, holders and the top 10 wallets
                      </span>
                    )}
                  </span>
                  <a
                    class="open"
                    href={`/?mint=${row.mint}`}
                    aria-label={`Open ${label}`}
                  >
                    Open token
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
