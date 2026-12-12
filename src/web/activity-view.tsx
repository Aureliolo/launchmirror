import { shortMint, type ActivityRow } from '../shared/activity';
import { formatUtc } from '../shared/cohort-wording';

export function ActivityView({
  rows,
}: {
  readonly rows: readonly ActivityRow[];
}) {
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="activity-h">
      <h2 id="activity-h">What the agent did</h2>
      <ul class="activity">
        {rows.map((row, index) => (
          <li key={`${row.at}${row.mint}${String(index)}`}>
            <span class="muted">{formatUtc(row.at)}</span>{' '}
            <a href={`/?mint=${row.mint}`}>{shortMint(row.mint)}</a>: {row.text}
          </li>
        ))}
      </ul>
    </section>
  );
}
