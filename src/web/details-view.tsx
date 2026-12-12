import { useState } from 'preact/hooks';
import { shortMint } from '../shared/activity';
import { formatUtc } from '../shared/cohort-wording';
import {
  getHolderTrend,
  getTrades,
  type Authority,
  type HolderList,
  type HolderTrend,
  type Links,
  type Mirror,
  type TradeList,
} from './api';
import { Async, SourcesMark, formatValue, useRemote, type Remote } from './ui';

const DASH = '-';
const SOLSCAN = 'https://solscan.io';

function Wallet({ address }: { readonly address: string }) {
  return (
    <a
      href={`${SOLSCAN}/account/${address}`}
      target="_blank"
      rel="noreferrer"
      title={address}
    >
      <code>{shortMint(address)}</code>
    </a>
  );
}

/** Time of day in UTC, with seconds so trades in one minute stay apart. */
const clock = (iso: string): string => iso.slice(11, 19);

const money = (value: number | null, unit: string): string =>
  value === null ? DASH : formatValue(value, unit);

function TradesPanel(props: { readonly remote: Remote<TradeList> }) {
  return (
    <Async remote={props.remote} what="recent trades">
      {({ trades, source }) =>
        trades.length === 0 ? (
          <p class="muted">CoinGecko lists no recent trades for this pool.</p>
        ) : (
          <>
            <div class="table-scroll">
              <table class="data">
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Side</th>
                    <th scope="col" class="n">
                      Size USD
                    </th>
                    <th scope="col" class="n">
                      Size tokens
                    </th>
                    <th scope="col" class="n">
                      Price
                    </th>
                    <th scope="col">Wallet</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.map((trade) => (
                    <tr key={trade.tx ?? trade.time + trade.wallet}>
                      <td title={formatUtc(trade.time)}>
                        {trade.tx === null ? (
                          clock(trade.time)
                        ) : (
                          <a
                            href={`${SOLSCAN}/tx/${trade.tx}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {clock(trade.time)}
                          </a>
                        )}
                      </td>
                      <td
                        class={trade.side === 'buy' ? 'buy-text' : 'sell-text'}
                      >
                        {trade.side === 'buy' ? 'Buy' : 'Sell'}
                      </td>
                      <td class="n">{money(trade.usd, 'USD')}</td>
                      <td class="n">{money(trade.tokens, 'tokens')}</td>
                      <td class="n">{money(trade.priceUsd, 'USD')}</td>
                      <td>
                        <Wallet address={trade.wallet} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p class="muted caption source-row">
              <span>The latest {trades.length} trades in the main pool.</span>
              <SourcesMark
                line
                ariaLabel="Source of the trades"
                entries={[{ label: 'Trades', source }]}
              />
            </p>
          </>
        )
      }
    </Async>
  );
}

const TREND_W = 220;
const TREND_H = 44;

function Trend({ trend }: { readonly trend: HolderTrend }) {
  const counts = trend.points.map(([, count]) => count);
  const [low, high] = [Math.min(...counts), Math.max(...counts)];
  const span = high - low || 1;
  const path = counts
    .map(
      (count, i) =>
        `${((i / (counts.length - 1)) * TREND_W).toFixed(1)},${(
          TREND_H -
          2 -
          ((count - low) / span) * (TREND_H - 4)
        ).toFixed(1)}`,
    )
    .join(' ');
  const [first, last] = [counts[0] ?? 0, counts[counts.length - 1] ?? 0];
  const days = trend.points.length;
  return (
    <div class="trend">
      <svg
        viewBox={`0 0 ${String(TREND_W)} ${String(TREND_H)}`}
        role="img"
        aria-label={`Holders over ${String(days)} days, from ${String(first)} to ${String(last)}`}
      >
        <polyline points={path} />
      </svg>
      <p class="muted">
        Holders over {days} days: {first.toLocaleString('en-US')} to{' '}
        <strong>{last.toLocaleString('en-US')}</strong>
        <SourcesMark
          ariaLabel="Source of the holder history"
          entries={[{ label: 'Holder history', source: trend.source }]}
        />
      </p>
    </div>
  );
}

function HoldersPanel(props: {
  readonly list: HolderList | null | undefined;
  readonly trend: Remote<HolderTrend | null>;
}) {
  const { list, trend } = props;
  return (
    <>
      <Async remote={trend} what="the holder history">
        {(data) => (data === null ? null : <Trend trend={data} />)}
      </Async>
      {list ? (
        <>
          <div class="table-scroll">
            <table class="data">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Wallet</th>
                  <th scope="col">Share of supply</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((row) => (
                  <tr key={row.address}>
                    <td>{row.rank}</td>
                    <td>
                      <Wallet address={row.address} />
                      {row.label !== null && (
                        <span
                          class="flag"
                          title="CoinGecko tags this wallet as a pool or vault, not a person."
                        >
                          {row.label}
                        </span>
                      )}
                    </td>
                    <td>
                      <span class="pressure">
                        <span
                          class="meter"
                          role="img"
                          aria-label={`${row.sharePct.toFixed(2)}% of supply`}
                        >
                          <span
                            class="fill"
                            style={{
                              width: `${Math.min(100, row.sharePct).toFixed(1)}%`,
                            }}
                          />
                        </span>
                        <span class="num">{row.sharePct.toFixed(2)}%</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p class="muted caption source-row">
            <span>
              Top holders of the token. Tagged wallets are pools or vaults.
            </span>
            <SourcesMark
              line
              ariaLabel="Source of the holders"
              entries={[{ label: 'Holders', source: list.source }]}
            />
          </p>
        </>
      ) : (
        <p class="muted">CoinGecko sent no holder list for this token.</p>
      )}
    </>
  );
}

/** Trades load with the page. The holder history waits until its tab is first opened. */
export function DetailTabs(props: {
  readonly mirror: Mirror;
  readonly fetchFn: typeof fetch;
}) {
  const { mirror, fetchFn } = props;
  const [tab, setTab] = useState<'trades' | 'holders'>('trades');
  const [holdersOpened, setHoldersOpened] = useState(false);
  const pool = mirror.mainPool?.address ?? null;
  const [trades] = useRemote(
    pool === null ? null : `${mirror.mint}/${pool}`,
    () => getTrades(fetchFn, mirror.mint, pool ?? ''),
  );
  const [trend] = useRemote(holdersOpened ? mirror.mint : null, () =>
    getHolderTrend(fetchFn, mirror.mint),
  );
  const choose = (next: 'trades' | 'holders') => () => {
    setTab(next);
    if (next === 'holders') setHoldersOpened(true);
  };
  return (
    <section class="card tabs-card" aria-label="Trades and holders">
      <div class="seg" role="tablist">
        {(['trades', 'holders'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            class={tab === id ? 'on' : undefined}
            aria-selected={tab === id}
            onClick={choose(id)}
          >
            {id === 'trades' ? 'Trades' : 'Holders'}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'trades' ? (
          pool === null ? (
            <p class="muted">This token has no pool to list trades for.</p>
          ) : (
            <TradesPanel remote={trades} />
          )
        ) : (
          <HoldersPanel list={mirror.holders} trend={trend} />
        )}
      </div>
    </section>
  );
}

function AuthorityState({ authority }: { readonly authority: Authority }) {
  if (authority.state === 'unknown')
    return <span class="muted">Not reported</span>;
  return (
    <>
      <span class={authority.state === 'revoked' ? 'chip good' : 'chip warn'}>
        {authority.state === 'revoked' ? 'Revoked' : 'Present'}
      </span>
      {authority.address !== null && <Wallet address={authority.address} />}
    </>
  );
}

export function SafetyCard({ mirror }: { readonly mirror: Mirror }) {
  const { safety } = mirror;
  if (safety === undefined) return null;
  return (
    <section class="card safety-card" aria-labelledby="safety-h">
      <h2 id="safety-h">Safety</h2>
      <dl class="pool-facts">
        <div class="cell">
          <dt>Mint authority</dt>
          <dd>
            <AuthorityState authority={safety.mintAuthority} />
          </dd>
        </div>
        <div class="cell">
          <dt>Freeze authority</dt>
          <dd>
            <AuthorityState authority={safety.freezeAuthority} />
          </dd>
        </div>
      </dl>
      <p class="muted caption source-row">
        <span>As reported by CoinGecko. Revoked means no one can use it.</span>
        <SourcesMark
          line
          ariaLabel="Source of the safety facts"
          entries={[{ label: 'Safety', source: safety.source }]}
        />
      </p>
    </section>
  );
}

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function SocialLinks({ links }: { readonly links: Links | undefined }) {
  if (links === undefined) return null;
  const items = [
    ...links.websites.map((url) => [host(url), url] as const),
    ...(links.twitter === null ? [] : [['X', links.twitter] as const]),
    ...(links.telegram === null ? [] : [['Telegram', links.telegram] as const]),
    ...(links.discord === null ? [] : [['Discord', links.discord] as const]),
  ];
  if (items.length === 0) return null;
  return (
    <p class="chips links">
      {items.map(([label, url]) => (
        <a key={url} class="chip" href={url} target="_blank" rel="noreferrer">
          {label} &#8599;
        </a>
      ))}
    </p>
  );
}

/** Only for a token still on its launch curve, when CoinGecko gives the progress. */
export function CurveProgress({ mirror }: { readonly mirror: Mirror }) {
  const pct = mirror.launchpad.graduationPct;
  if (mirror.launchpad.graduated !== false || pct == null) return null;
  return (
    <p class="curve">
      <span class="muted">Bonding curve</span>
      <span
        class="meter"
        role="img"
        aria-label={`${pct.toFixed(1)}% of the way to graduating`}
      >
        <span
          class="fill"
          style={{ width: `${Math.min(100, pct).toFixed(1)}%` }}
        />
      </span>
      <span class="num">{pct.toFixed(1)}%</span>
    </p>
  );
}
