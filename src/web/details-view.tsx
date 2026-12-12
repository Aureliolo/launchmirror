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
import type { Figure } from '../shared/evidence';
import { Async, FigureValue, SourcesMark, useRemote, type Remote } from './ui';

const DASH = '-';
const SOLSCAN = 'https://solscan.io';

function Wallet({ address }: { readonly address: string }) {
  return (
    <a
      href={`${SOLSCAN}/account/${address}`}
      target="_blank"
      rel="noreferrer"
      class="plain"
      title={address}
    >
      <code>{shortMint(address)}</code>
    </a>
  );
}

/** Time of day in UTC, with seconds so trades in one minute stay apart. */
const clock = (iso: string): string => iso.slice(11, 19);

/** The clock time, with the day in front when the trade is not from the day of `now`. */
export const tradeTime = (iso: string, now: string): string =>
  iso.slice(0, 10) === now.slice(0, 10)
    ? clock(iso)
    : `${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} ${clock(iso)}`;

/** How long before `now` a trade was, as one unit. */
export function formatAgo(iso: string, now: string): string {
  const seconds = Math.max(
    0,
    Math.floor((Date.parse(now) - Date.parse(iso)) / 1000),
  );
  if (seconds < 60) return `${String(seconds)}s ago`;
  if (seconds < 3600) return `${String(Math.floor(seconds / 60))}m ago`;
  if (seconds < 86400) return `${String(Math.floor(seconds / 3600))}h ago`;
  return `${String(Math.floor(seconds / 86400))}d ago`;
}

const SUBSCRIPTS = '₀₁₂₃₄₅₆₇₈₉';

const fixed = (value: number, places: number): string =>
  value.toLocaleString('en-US', {
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  });

/** Four significant digits, zeros included, so a column of prices lines up. Long zero runs become a subscript count. */
export function tradePrice(value: number): string {
  if (value === 0) return '$0';
  if (value >= 1) return `$${fixed(value, 4)}`;
  const [mantissa = '', exponent = '0'] = value.toExponential(3).split('e');
  const zeros = -Number(exponent) - 1;
  if (zeros < 4) return `$${value.toFixed(zeros + 4)}`;
  const marks = Array.from(String(zeros), (d) => SUBSCRIPTS[Number(d)]);
  return `$0.0${marks.join('')}${mantissa.replace('.', '')}`;
}

/** Trades shown before the table scrolls. */
const TRADES_VISIBLE = 10;

function TradesPanel(props: { readonly remote: Remote<TradeList> }) {
  return (
    <Async remote={props.remote} what="recent trades">
      {({ trades, source }) => {
        const places = trades.every((t) => (t.tokens ?? 1000) >= 1000) ? 0 : 2;
        return trades.length === 0 ? (
          <p class="muted">CoinGecko lists no recent trades for this pool.</p>
        ) : (
          <>
            <div
              class={
                trades.length > TRADES_VISIBLE
                  ? 'table-scroll more'
                  : 'table-scroll'
              }
            >
              <table class="data">
                <thead>
                  <tr>
                    <th scope="col" class="n">
                      Age
                    </th>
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
                      <td class="n muted">
                        {formatAgo(trade.time, source.fetchedAt)}
                      </td>
                      <td title={formatUtc(trade.time)}>
                        {trade.tx === null ? (
                          tradeTime(trade.time, source.fetchedAt)
                        ) : (
                          <a
                            class="plain"
                            href={`${SOLSCAN}/tx/${trade.tx}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {tradeTime(trade.time, source.fetchedAt)}
                          </a>
                        )}
                      </td>
                      <td
                        class={trade.side === 'buy' ? 'buy-text' : 'sell-text'}
                      >
                        {trade.side === 'buy' ? 'Buy' : 'Sell'}
                      </td>
                      <td class="n">
                        {trade.usd === null ? DASH : `$${fixed(trade.usd, 2)}`}
                      </td>
                      <td class="n">
                        {trade.tokens === null
                          ? DASH
                          : fixed(trade.tokens, places)}
                      </td>
                      <td class="n">
                        {trade.priceUsd === null
                          ? DASH
                          : tradePrice(trade.priceUsd)}
                      </td>
                      <td>
                        <Wallet address={trade.wallet} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p class="muted caption source-row">
              <span>
                The latest {trades.length} trades in the main pool.
                {trades.length > TRADES_VISIBLE &&
                  ' Scroll the table for older ones.'}
              </span>
              <SourcesMark
                line
                ariaLabel="Source of the trades"
                entries={[{ label: 'Trades', source }]}
              />
            </p>
          </>
        );
      }}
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

/** Top 10 wallets above this share of supply get a plain warning. */
const HIGH_TOP10_PCT = 50;
const HIGH_RULE = `High means the top 10 wallets hold more than ${String(HIGH_TOP10_PCT)}% of supply. Pool wallets are left out.`;

/** GeckoTerminal does not publish its score bands, so these are ours. */
const trustBand = (
  score: number,
): readonly [string, 'good' | 'warn' | 'bad'] =>
  score >= 70
    ? ['High', 'good']
    : score >= 40
      ? ['Medium', 'warn']
      : ['Low', 'bad'];

/** The ids the Safety card reads from the figures. */
export const SAFETY_FIGURE_IDS = ['top10_holder_share_pct', 'gt_score'];

/** What on the page deserves a second look, in plain words. */
export function safetyFlags(mirror: Mirror): string[] {
  const top10 = mirror.figures.find((f) => f.id === 'top10_holder_share_pct');
  const gt = mirror.figures.find((f) => f.id === 'gt_score');
  const { safety } = mirror;
  return [
    ...(top10 !== undefined && top10.value > HIGH_TOP10_PCT
      ? [`The top 10 wallets hold ${top10.value.toFixed(1)}% of supply`]
      : []),
    ...(gt !== undefined && trustBand(gt.value)[0] === 'Low'
      ? ['The trust score is low']
      : []),
    ...(safety?.mintAuthority.state === 'present'
      ? ['The mint authority is still present']
      : []),
    ...(safety?.freezeAuthority.state === 'present'
      ? ['The freeze authority is still present']
      : []),
  ];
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

function SafetyFigure({ figure }: { readonly figure: Figure }) {
  const [band, tone] = trustBand(figure.value);
  return (
    <div class="cell" data-figure={figure.id}>
      <dt
        class={figure.id === 'gt_score' ? 'hint' : undefined}
        title={
          figure.id === 'gt_score'
            ? "GeckoTerminal's trust score for the token, out of 100."
            : undefined
        }
      >
        {figure.id === 'gt_score'
          ? 'GeckoTerminal trust score'
          : 'Top 10 holder share'}
      </dt>
      <dd>
        {figure.id === 'gt_score' ? (
          <>
            <span class="num">
              {Math.round(figure.value)}
              <span class="muted"> / 100</span>
            </span>
            <span class={`flag ${tone}`}>{band}</span>
          </>
        ) : (
          <>
            <FigureValue figure={figure} mark={false} />
            {figure.value > HIGH_TOP10_PCT && (
              <span class="flag bad" title={HIGH_RULE}>
                High
              </span>
            )}
          </>
        )}
      </dd>
    </div>
  );
}

export function SafetyCard({ mirror }: { readonly mirror: Mirror }) {
  const { safety } = mirror;
  const figures = mirror.figures.filter((f) =>
    SAFETY_FIGURE_IDS.includes(f.id),
  );
  if (safety === undefined && figures.length === 0) return null;
  const neither =
    safety?.mintAuthority.state === 'unknown' &&
    safety.freezeAuthority.state === 'unknown';
  const flags = safetyFlags(mirror);
  const authoritiesKnown = safety !== undefined && !neither;
  const known = figures.length > 0 || authoritiesKnown;
  return (
    <section class="card safety-card" aria-labelledby="safety-h">
      <h2 id="safety-h">Safety</h2>
      {known && (
        <p class="safety-read">
          {flags.length === 0 ? (
            authoritiesKnown && <span class="chip good">No flags</span>
          ) : (
            <span class="chip warn">
              {flags.length} {flags.length === 1 ? 'flag' : 'flags'}
            </span>
          )}
          {flags.length > 0 && <span>{flags.join('. ')}.</span>}
        </p>
      )}
      <dl class="pool-facts">
        {figures.map((figure) => (
          <SafetyFigure key={figure.id} figure={figure} />
        ))}
        {safety !== undefined && !neither && (
          <>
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
          </>
        )}
      </dl>
      {neither && (
        <p class="muted">
          CoinGecko does not say whether this token has a mint or freeze
          authority.
        </p>
      )}
      <p class="muted caption source-row">
        <span>As reported by CoinGecko. Revoked means no one can use it.</span>
        <SourcesMark
          line
          ariaLabel="Source of the safety facts"
          entries={[
            ...(safety === undefined
              ? []
              : [{ label: 'Safety', source: safety.source }]),
            ...figures.map((f) => ({ label: f.label, source: f.source })),
          ]}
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
