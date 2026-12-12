import { poolPage } from '../shared/evidence';
import { formatFetched, formatUtc } from '../shared/cohort-wording';
import { dexName } from '../shared/format';
import type { Mirror, PoolRow, TradingWindow } from './api';
import { Change, formatValue, SourcesMark } from './ui';

const DASH = '-';

/** A dust pool holds fractions of a cent, which would read like a price. */
const poolUsd = (value: number): string =>
  value > 0 && value < 0.01 ? '< $0.01' : formatValue(value, 'USD');

const count = (value: number | null): string =>
  value === null ? DASH : value.toLocaleString('en-US');

/** Buys against sells as bars, so a one-sided window reads at a glance. */
function Pressure({ row }: { readonly row: TradingWindow }) {
  const { buys, sells } = row;
  if (buys === null || sells === null || buys + sells === 0)
    return <span class="muted">No trades</span>;
  const share = Math.round((buys / (buys + sells)) * 100);
  return (
    <span class="pressure">
      <span
        class="meter split"
        role="img"
        aria-label={`Buys ${String(share)}%, sells ${String(100 - share)}%`}
      >
        <span class="buy" style={{ width: `${String(share)}%` }} />
      </span>
      <span class="num">{share}% buys</span>
    </span>
  );
}

export function TradingCard({
  activity,
}: {
  readonly activity: NonNullable<Mirror['activity']>;
}) {
  return (
    <section class="card trading-card" aria-labelledby="trading-h">
      <h2 id="trading-h">Trading activity</h2>
      <p class="muted">
        The main pool by window. Buys and sells count trades, buyers and sellers
        count wallets.
      </p>
      <div class="table-scroll">
        <table class="data">
          <thead>
            <tr>
              <th scope="col">Window</th>
              <th scope="col" class="n">
                Price change
              </th>
              <th scope="col" class="n">
                Volume
              </th>
              <th scope="col" class="n">
                Buys
              </th>
              <th scope="col" class="n">
                Sells
              </th>
              <th scope="col" class="n">
                Buyers
              </th>
              <th scope="col" class="n">
                Sellers
              </th>
              <th scope="col">Buy and sell pressure</th>
            </tr>
          </thead>
          <tbody>
            {activity.windows.map((row) => (
              <tr key={row.window}>
                <th scope="row">{row.window}</th>
                <td class="n">
                  {row.changePct === null ? (
                    DASH
                  ) : (
                    <Change value={row.changePct} />
                  )}
                </td>
                <td class="n">
                  {row.volumeUsd === null
                    ? DASH
                    : formatValue(row.volumeUsd, 'USD')}
                </td>
                <td class="n buy-text">{count(row.buys)}</td>
                <td class="n sell-text">{count(row.sells)}</td>
                <td class="n">{count(row.buyers)}</td>
                <td class="n">{count(row.sellers)}</td>
                <td>
                  <Pressure row={row} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p class="muted caption source-row">
        <span>Price change is the pool's move over each window.</span>
        <SourcesMark
          line
          ariaLabel="Sources of the trading activity"
          entries={[{ label: 'Trading activity', source: activity.source }]}
        />
      </p>
    </section>
  );
}

/** The pool's age at the time of the data, as the two largest units. */
export function formatAge(from: string, to: string): string {
  const minutes = Math.max(
    0,
    Math.floor((Date.parse(to) - Date.parse(from)) / 60_000),
  );
  const [days, hours] = [
    Math.floor(minutes / 1440),
    Math.floor((minutes % 1440) / 60),
  ];
  if (days > 0) return `${String(days)} d ${String(hours)} h`;
  return hours > 0
    ? `${String(hours)} h ${String(minutes % 60)} min`
    : `${String(minutes)} min`;
}

function PoolShare({ share }: { readonly share: number }) {
  return (
    <span class="pressure">
      <span
        class="meter"
        role="img"
        aria-label={`${share.toFixed(1)}% of the token's liquidity`}
      >
        <span class="fill" style={{ width: `${share.toFixed(1)}%` }} />
      </span>
      <span class="num">{share.toFixed(1)}%</span>
    </span>
  );
}

export function PoolsCard(props: {
  readonly list: NonNullable<Mirror['pools']>;
  readonly mainPool: string | null;
}) {
  const { list, mainPool } = props;
  const total = list.pools.reduce((sum, p) => sum + (p.liquidityUsd ?? 0), 0);
  return (
    <section class="card pools-card" aria-labelledby="pools-h">
      <h2 id="pools-h">
        Pools <span class="count">{list.pools.length}</span>
      </h2>
      <p class="muted">
        Every pool this token trades in, deepest liquidity first. The share is
        the pool's part of the token's liquidity across all of them.
      </p>
      <div class="table-scroll">
        <table class="data">
          <thead>
            <tr>
              <th scope="col">Pool</th>
              <th scope="col">Venue</th>
              <th scope="col" class="n">
                Liquidity
              </th>
              <th scope="col" class="n">
                Volume 24h
              </th>
              <th scope="col" class="n">
                Trades 24h
              </th>
              <th scope="col" class="n">
                Change 24h
              </th>
              <th scope="col">Share of liquidity</th>
              <th scope="col">
                <span class="sr-only">Link</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.pools.map((pool) => (
              <PoolLine
                key={pool.address}
                pool={pool}
                main={pool.address === mainPool}
                share={
                  total > 0 && pool.liquidityUsd !== null
                    ? (pool.liquidityUsd / total) * 100
                    : null
                }
              />
            ))}
          </tbody>
        </table>
      </div>
      <p class="muted caption source-row">
        <span>Opens the pool on GeckoTerminal.</span>
        <SourcesMark
          line
          ariaLabel="Sources of the pools"
          entries={[{ label: 'Pools', source: list.source }]}
        />
      </p>
    </section>
  );
}

function PoolLine(props: {
  readonly pool: PoolRow;
  readonly main: boolean;
  readonly share: number | null;
}) {
  const { pool, main, share } = props;
  const name = pool.name ?? pool.address;
  return (
    <tr>
      <th scope="row">
        {name}
        {main && <span class="flag good">Main</span>}
        {pool.createdAt !== null && (
          <span class="sub">Created {formatUtc(pool.createdAt)}</span>
        )}
      </th>
      <td>{pool.dex === null ? DASH : dexName(pool.dex)}</td>
      <td class="n">
        {pool.liquidityUsd === null ? DASH : poolUsd(pool.liquidityUsd)}
      </td>
      <td class="n">
        {pool.volume24hUsd === null ? DASH : poolUsd(pool.volume24hUsd)}
      </td>
      <td class="n">{count(pool.trades24h)}</td>
      <td class="n">
        {pool.changeH24Pct === null ? (
          DASH
        ) : (
          <Change value={pool.changeH24Pct} />
        )}
      </td>
      <td>{share === null ? DASH : <PoolShare share={share} />}</td>
      <td class="n">
        <a
          href={poolPage(pool.address)}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${name} on GeckoTerminal`}
        >
          GeckoTerminal &#8599;
        </a>
      </td>
    </tr>
  );
}

/** The main pool's facts, from the same pools call as the list. */
export function MainPoolCard(props: {
  readonly list: NonNullable<Mirror['pools']>;
  readonly mainPool: string | null;
}) {
  const { list, mainPool } = props;
  const pool = list.pools.find((p) => p.address === mainPool);
  if (pool === undefined) return null;
  const fetched = list.source.fetchedAt;
  return (
    <section class="card pool-card" aria-labelledby="main-pool-h">
      <h2 id="main-pool-h">Main pool</h2>
      <dl class="pool-facts">
        <div class="cell">
          <dt>Pair</dt>
          <dd>{pool.name ?? DASH}</dd>
        </div>
        <div class="cell">
          <dt>Venue</dt>
          <dd>{pool.dex === null ? DASH : dexName(pool.dex)}</dd>
        </div>
        {pool.createdAt !== null && (
          <>
            <div class="cell">
              <dt>Created</dt>
              <dd>{formatUtc(pool.createdAt)}</dd>
            </div>
            <div class="cell">
              <dt>Age</dt>
              <dd>{formatAge(pool.createdAt, fetched)}</dd>
            </div>
          </>
        )}
        <div class="cell">
          <dt>Pool address</dt>
          <dd>
            <a href={poolPage(pool.address)} target="_blank" rel="noreferrer">
              <code>
                {pool.address.slice(0, 4)}...{pool.address.slice(-4)}
              </code>
            </a>
          </dd>
        </div>
      </dl>
      <p class="muted caption source-row">
        <span>Age at {formatFetched(fetched)}.</span>
        <SourcesMark
          line
          ariaLabel="Sources of the main pool"
          entries={[{ label: 'Main pool', source: list.source }]}
        />
      </p>
    </section>
  );
}
