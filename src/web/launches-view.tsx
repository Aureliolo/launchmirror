import { ageText, type LaunchList } from '../shared/launches';
import { dexName, formatFigure } from '../shared/format';
import { Change, SourcesMark } from './ui';

const usd = (value: number) =>
  formatFigure({
    id: 'usd',
    value,
    label: '',
    unit: 'USD',
    source: { endpoint: '/', fetchedAt: '' },
  });

/** The newest pump.fun and PumpSwap launches, each row opening that token's page. */
export function LaunchesView({
  list,
  now = Date.now(),
}: {
  readonly list: LaunchList;
  readonly now?: number;
}) {
  return (
    <section class="card launches" aria-labelledby="launches-h">
      <h2 id="launches-h">New on Solana</h2>
      <p class="muted small">
        The newest pump.fun and PumpSwap launches. Open one to see how it ranks.
      </p>
      {list.launches.length === 0 ? (
        <p class="muted empty">No new launches right now. Try again shortly.</p>
      ) : (
        <ul class="launch-list">
          {list.launches.map((launch) => (
            <li key={launch.mint}>
              <a href={`/?mint=${launch.mint}`} class="launch">
                {launch.image === null ? (
                  <span class="logo" aria-hidden="true" />
                ) : (
                  <img src={launch.image} alt="" width="32" height="32" />
                )}
                <span class="launch-name">
                  <strong>{launch.name}</strong>
                  <span class="muted">
                    {launch.symbol === null ? '' : `${launch.symbol}, `}
                    {dexName(launch.dex)}, {ageText(launch.createdAt, now)}
                  </span>
                </span>
                <span class="launch-figures">
                  <span class="num">
                    {launch.liquidityUsd === null
                      ? 'n/a'
                      : `${usd(launch.liquidityUsd)} liquidity`}
                  </span>
                  {launch.changeH24Pct !== null && (
                    <Change value={launch.changeH24Pct} />
                  )}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <SourcesMark
        line
        ariaLabel="Source of the new launches"
        entries={[{ label: 'New pools', source: list.source }]}
      />
    </section>
  );
}
