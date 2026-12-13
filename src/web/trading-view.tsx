import { poolPage } from '../shared/evidence';
import { formatFetched, formatUtc } from '../shared/cohort-wording';
import { dexName } from '../shared/format';
import type { Mirror, PoolRow, TradingWindow } from './api';
import type { Figure } from '../shared/evidence';
import {
  Change,
  FigureValue,
  formatValue,
  PHONE,
  SourcesMark,
  useMedia,
} from './ui';
import { useState } from 'preact/hooks';

const DASH = '-';

/** The one money format of the pools table: cents up to $1,000, then 3 figures with k or M. A dust pool holds fractions of a cent, which would read like a price. */
const poolUsd = (value: number): string =>
  value === 0
    ? '$0'
    : value < 0.01
      ? '< $0.01'
      : value < 999.5
        ? `$${value.toFixed(2)}`
        : formatValue(value, 'USD');

const POOL_LABELS = [
  ['liquidity_usd', 'Liquidity'],
  ['volume_24h_usd', 'Volume 24h'],
  ['buys_24h', 'Buys 24h'],
  ['sells_24h', 'Sells 24h'],
  ['unique_traders_24h', 'Unique traders 24h'],
] as const;

/** Pools on one page of the pools table, deepest liquidity first. */
export const POOLS_SHOWN = 8;

/** The windows up to 6 hours that saw no trade at all, as one line. */
export const quietRecent = (windows: readonly TradingWindow[]): boolean => {
  const recent = windows.filter((row) => row.window !== '24h');
  return (
    recent.length > 0 &&
    recent.every(
      (row) => (row.buys ?? 0) + (row.sells ?? 0) === 0 && !row.volumeUsd,
    )
  );
};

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
  lastTradeAt = null,
}: {
  readonly activity: NonNullable<Mirror['activity']>;
  /** Unix seconds of the latest trade's own timestamp, when known. */
  readonly lastTradeAt?: number | null;
}) {
  const quiet = quietRecent(activity.windows);
  return (
    <section class="card trading-card" aria-labelledby="trading-h">
      <h2 id="trading-h">Trading activity</h2>
      <p class="muted">
        The main pool by window. Buys and sells count trades, buyers and sellers
        count wallets.
      </p>
      <div class="table-scroll">
        <table class="data stack activity-table">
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
              <th scope="col" class="wide-col">
                Buy and sell pressure
              </th>
            </tr>
          </thead>
          <tbody>
            {quiet && (
              <tr class="quiet">
                <th scope="row">5m to 6h</th>
                <td colSpan={7}>
                  No trades in the last 6 hours
                  {lastTradeAt !== null &&
                    `, last trade at ${formatFetched(new Date(lastTradeAt * 1000).toISOString())}`}
                </td>
              </tr>
            )}
            {activity.windows
              .filter((row) => !quiet || row.window === '24h')
              .map((row) => (
                <tr key={row.window}>
                  <th scope="row">{row.window}</th>
                  <td class="n" data-label="Price change">
                    {row.changePct === null ? (
                      DASH
                    ) : (
                      <Change value={row.changePct} />
                    )}
                  </td>
                  <td class="n" data-label="Volume">
                    {row.volumeUsd === null
                      ? DASH
                      : formatValue(row.volumeUsd, 'USD')}
                  </td>
                  <td class="n buy-text" data-label="Buys">
                    {count(row.buys)}
                  </td>
                  <td class="n sell-text" data-label="Sells">
                    {count(row.sells)}
                  </td>
                  <td class="n" data-label="Buyers">
                    {count(row.buyers)}
                  </td>
                  <td class="n" data-label="Sellers">
                    {count(row.sellers)}
                  </td>
                  <td class="wide-col">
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

const SOL_MINT = 'So11111111111111111111111111111111111111112';

/** pump.fun pools quote in SOL, so another quote is shown as CoinGecko gives it, with a note. */
const quoteNote = (pool: PoolRow, mint: string): string | undefined =>
  pool.dex === 'pump-fun' &&
  pool.quoteMint !== null &&
  pool.quoteMint !== SOL_MINT &&
  pool.baseMint === mint
    ? `pump.fun pools normally quote in SOL. CoinGecko lists this pair against ${pool.name?.split(' / ')[1] ?? 'another token'}, shown as given.`
    : undefined;

export function PoolsCard(props: {
  readonly list: NonNullable<Mirror['pools']>;
  readonly mainPool: string | null;
  readonly mint: string;
}) {
  const { list, mainPool, mint } = props;
  const [page, setPage] = useState(0);
  const total = list.pools.reduce(
    (sum, p) => sum + (p.implausible ? 0 : (p.liquidityUsd ?? 0)),
    0,
  );
  const pages = Math.ceil(list.pools.length / POOLS_SHOWN);
  const from = page * POOLS_SHOWN;
  const shown = list.pools.slice(from, from + POOLS_SHOWN);
  return (
    <section class="card pools-card" aria-labelledby="pools-h">
      <h2 id="pools-h">
        Pools <span class="count">{list.pools.length}</span>
      </h2>
      <p class="muted">
        Every pool this token trades in, deepest liquidity first. The share is
        the pool's part of the token's liquidity across all of them. A reversed
        pool has our token as the quote, so its change is the other token's
        move.
      </p>
      <div class="table-scroll">
        <table class="data stack">
          <thead>
            <tr>
              <th scope="col">Pool</th>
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
              <th scope="col" class="share-col">
                Share of liquidity
              </th>
              <th scope="col">
                <span class="sr-only">Link</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((pool) => (
              <PoolLine
                key={pool.address}
                pool={pool}
                main={pool.address === mainPool}
                mint={mint}
                share={
                  total > 0 && pool.liquidityUsd !== null && !pool.implausible
                    ? (pool.liquidityUsd / total) * 100
                    : null
                }
              />
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <p class="pager">
          <button
            type="button"
            class="ghost"
            disabled={page === 0}
            onClick={() => {
              setPage(page - 1);
            }}
          >
            Previous
          </button>
          <span class="muted">
            {from + 1} to {from + shown.length} of {list.pools.length}
          </span>
          <button
            type="button"
            class="ghost"
            disabled={page === pages - 1}
            onClick={() => {
              setPage(page + 1);
            }}
          >
            Next
          </button>
        </p>
      )}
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
  readonly mint: string;
  readonly share: number | null;
}) {
  const { pool, main, mint, share } = props;
  const name = pool.name ?? pool.address;
  const reversed = pool.quoteMint === mint;
  const note = quoteNote(pool, mint);
  return (
    <tr>
      <th scope="row">
        <span title={note}>
          {name}
          {note !== undefined && <span class="note-mark">*</span>}
        </span>
        {main && <span class="flag good">Main</span>}
        {pool.implausible && (
          <span
            class="flag neutral"
            title="Its liquidity is far out of line with its volume and trades, so it counts in no total."
          >
            implausible liquidity
          </span>
        )}
        {reversed && (
          <span
            class="flag neutral"
            title="Our token is the quote here, so the change is the other token's move."
          >
            reversed
          </span>
        )}
        <span class="sub">
          {pool.dex === null ? DASH : dexName(pool.dex)}
          {pool.createdAt !== null && `, created ${formatUtc(pool.createdAt)}`}
        </span>
      </th>
      <td class="n" data-label="Liquidity">
        {pool.liquidityUsd === null ? DASH : poolUsd(pool.liquidityUsd)}
      </td>
      <td class="n" data-label="Volume 24h">
        {pool.volume24hUsd === null ? DASH : poolUsd(pool.volume24hUsd)}
      </td>
      <td class="n" data-label="Trades 24h">
        {count(pool.trades24h)}
      </td>
      <td class="n" data-label="Change 24h">
        {pool.changeH24Pct === null ? (
          DASH
        ) : (
          <>
            <Change value={pool.changeH24Pct} />
            {reversed && <span class="sub">other token</span>}
          </>
        )}
      </td>
      <td class="share-col">
        {share === null ? DASH : <PoolShare share={share} />}
      </td>
      <td class="n link-col">
        <a
          href={poolPage(pool.address)}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${name} on GeckoTerminal`}
          title="Open on GeckoTerminal"
        >
          &#8599;
        </a>
      </td>
    </tr>
  );
}

/** The main pool's facts, from the same pools call as the list. */
export function MainPoolCard(props: {
  readonly list: NonNullable<Mirror['pools']>;
  readonly mainPool: string | null;
  readonly mint: string;
  /** The main pool's own figures, from the same snapshot as the header. */
  readonly figures: readonly Figure[];
}) {
  const { list, mainPool, mint, figures } = props;
  const phone = useMedia(PHONE);
  const pool = list.pools.find((p) => p.address === mainPool);
  if (pool === undefined) return null;
  return (
    <section class="card pool-card" aria-labelledby="main-pool-h">
      <h2 id="main-pool-h">Main pool</h2>
      <details class="fold" open={!phone}>
        <summary>Show the pool's figures</summary>
        <dl class="pool-facts">
          <div class="cell">
            <dt>Pair</dt>
            <dd title={quoteNote(pool, mint)}>
              {pool.name ?? DASH}
              {quoteNote(pool, mint) !== undefined && (
                <span class="note-mark">*</span>
              )}
            </dd>
          </div>
          <div class="cell">
            <dt>Venue</dt>
            <dd>{pool.dex === null ? DASH : dexName(pool.dex)}</dd>
          </div>
          {pool.createdAt !== null && (
            <div class="cell">
              <dt>Created</dt>
              <dd>{formatUtc(pool.createdAt)}</dd>
            </div>
          )}
          {POOL_LABELS.map(([id, label]) => {
            const figure = figures.find((f) => f.id === id);
            return (
              <div class="cell" key={id} data-figure={id}>
                <dt>{label}</dt>
                <dd>
                  {figure === undefined ? (
                    DASH
                  ) : (
                    <FigureValue figure={figure} mark={false} />
                  )}
                </dd>
              </div>
            );
          })}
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
        {quoteNote(pool, mint) !== undefined && (
          <p class="muted pool-note">
            <span class="note-mark">*</span> {quoteNote(pool, mint)}
          </p>
        )}
      </details>
      <p class="muted caption source-row">
        <SourcesMark
          line
          ariaLabel="Sources of the main pool"
          entries={[{ label: 'Main pool', source: list.source }]}
        />
      </p>
    </section>
  );
}
