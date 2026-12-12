import { shortMint, SNAPSHOT_TEXT, type ActivityRow } from '../shared/activity';
import { formatUtc } from '../shared/cohort-wording';

export function ActivityView({
  rows,
}: {
  readonly rows: readonly ActivityRow[];
}) {
  return (
    <section class="card agent-log" aria-labelledby="activity-h">
      <h2 id="activity-h">What the agent did</h2>
      {rows.length === 0 ? (
        <p class="muted empty">
          No runs yet. Once a token is watched, the agent logs each daily
          snapshot and every alert here. Open any token and add it to the watch.
        </p>
      ) : (
        <>
          <p class="muted">
            One snapshot a day per watched token. Alerts are marked in red.
          </p>
          <ul class="activity">
            {rows.map((row, index) => (
              <li
                key={`${row.at}${row.mint}${String(index)}`}
                class={row.text === SNAPSHOT_TEXT ? '' : 'alerted'}
              >
                <span class="muted">{formatUtc(row.at)}</span>
                <a href={`/?mint=${row.mint}`}>{shortMint(row.mint)}</a>
                <span class="what">{row.text}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
