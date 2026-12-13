import { useEffect, useState } from 'preact/hooks';
import { formatFetched } from '../shared/cohort-wording';
import { ageText, type LaunchList } from '../shared/launches';
import { shortMint } from '../shared/activity';
import { EXAMPLE_NAMES } from '../shared/examples';
import { dexName, formatFigure } from '../shared/format';
import { Change, SourcesMark } from './ui';

const REFRESH_MS = 30_000;

const usd = (value: number) =>
  formatFigure({
    id: 'usd',
    value,
    label: '',
    unit: 'USD',
    source: { endpoint: '/', fetchedAt: '' },
  });

export const initial = (name: string): string =>
  Array.from(name.trim())[0] ?? '?';

/** The newest pump.fun and PumpSwap launches, each row opening that token's page. */
export function LaunchesView({
  list,
  now,
}: {
  readonly list: LaunchList;
  readonly now?: number;
}) {
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    if (now !== undefined) return;
    const timer = setInterval(() => {
      setClock(Date.now());
    }, REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, [now]);
  const at = now ?? clock;
  const seen = new Map<string, number>();
  for (const { name } of list.launches) {
    const key = name.toLowerCase();
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const alike = (name: string): boolean =>
    (seen.get(name.toLowerCase()) ?? 0) > 1 ||
    EXAMPLE_NAMES.includes(name.toLowerCase());
  return (
    <section class="card launches" id="launches" aria-labelledby="launches-h">
      <h2 id="launches-h">New on Solana</h2>
      <p class="muted small">
        The newest pump.fun and PumpSwap launches. Open one to see how it ranks.
        List fetched {formatFetched(list.source.fetchedAt)}.
      </p>
      {list.launches.length === 0 ? (
        <p class="muted empty">No new launches right now. Try again shortly.</p>
      ) : (
        <ul class="launch-list" data-scroll-list>
          {list.launches.map((launch) => (
            <li key={launch.mint}>
              <a href={`/?mint=${launch.mint}`} class="launch">
                {launch.image === null ? (
                  <span class="logo" aria-hidden="true">
                    {initial(launch.name)}
                  </span>
                ) : (
                  <img src={launch.image} alt="" width="32" height="32" />
                )}
                <span class="launch-name">
                  <strong>{launch.name}</strong>
                  {alike(launch.name) && (
                    <code class="muted">{shortMint(launch.mint)}</code>
                  )}
                  <span class="muted">
                    {launch.symbol === null ? '' : `${launch.symbol}, `}
                    {dexName(launch.dex)}, {ageText(launch.createdAt, at)}
                  </span>
                </span>
                <span class="launch-figures">
                  <span class="num">
                    {launch.liquidityUsd === null
                      ? 'n/a'
                      : `${usd(launch.liquidityUsd)} liquidity`}
                  </span>
                  {launch.marketCapUsd !== null && (
                    <span class="num muted">
                      {usd(launch.marketCapUsd)} market cap
                    </span>
                  )}
                  {launch.changeH24Pct === 0 ? (
                    <span class="muted">new</span>
                  ) : (
                    launch.changeH24Pct !== null && (
                      <span>
                        <Change value={launch.changeH24Pct} />{' '}
                        <span class="muted">24h</span>
                      </span>
                    )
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
