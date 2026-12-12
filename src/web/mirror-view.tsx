import { useState } from 'preact/hooks';
import type { Figure } from '../shared/evidence';
import type { Mirror, CohortResult } from './api';
import { DEX_NAMES, dexName } from '../shared/format';
import {
  IDLE_PEERS,
  formatFetched,
  formatWindow,
  isIdleMedian,
} from '../shared/cohort-wording';
import { weakestRank } from '../shared/draft';
import { sourcePage } from '../shared/evidence';
import { shortMint } from '../shared/activity';
import { PriceCard } from './price-chart';
import { MainPoolCard, PoolsCard, TradingCard } from './trading-view';
import { FigureValue, SourcesMark, sourceTitle } from './ui';

const KNOWN_LABELS: Readonly<Record<string, string>> = {
  price_usd: 'Price',
  fdv_usd: 'Fully diluted value',
  liquidity_usd: 'Liquidity',
  volume_24h_usd: 'Volume 24h',
  price_change_24h_pct: 'Price change 24h',
  buys_24h: 'Buys 24h',
  sells_24h: 'Sells 24h',
  unique_traders_24h: 'Unique traders 24h',
  holders_count: 'Holders',
  top10_holder_share_pct: 'Top 10 holder share',
  gt_score: 'GeckoTerminal trust score',
};

/** The figures that lead the header. The market panel shows the rest. */
const HEADLINE = ['price_usd', 'price_change_24h_pct'];

/** Top 10 holders above this share of supply get a plain warning. */
const HIGH_TOP10_PCT = 50;
const HIGH_RULE = `High means the top 10 wallets hold more than ${String(HIGH_TOP10_PCT)}% of supply. Pool wallets are left out.`;

const HINTS: Readonly<Record<string, string>> = {
  gt_score: "GeckoTerminal's trust score for the token, out of 100.",
};

/** Brand names for dex ids that appear in a sentence. */
const brand = (text: string): string =>
  Object.entries(DEX_NAMES).reduce(
    // An id that is the start of a longer one, such as raydium in raydium-clmm, must not match it.
    (out, [id, name]) =>
      out.replace(new RegExp(`(?<![\\w-])${id}(?![\\w-])`, 'g'), name),
    text,
  );

function Pills(props: { readonly mirror: Mirror }) {
  const { dexId, graduated } = props.mirror.launchpad;
  return (
    <p class="chips">
      <span
        class="chip"
        title={
          dexId === null
            ? 'No launchpad was found for this token.'
            : `Launched on ${dexName(dexId)}`
        }
      >
        {dexId === null ? 'No launchpad' : dexName(dexId)}
      </span>
      {graduated !== null && (
        <span
          class={graduated ? 'chip good' : 'chip warn'}
          title={
            graduated
              ? `Left the launch curve${dexId === 'pump-fun' ? ' and now trades on PumpSwap' : ''}.`
              : 'Still on the launch curve.'
          }
        >
          {graduated ? 'Graduated' : 'Not graduated'}
        </span>
      )}
    </p>
  );
}

/** Pool figures sit in the Market group, token figures in the Token group. */
const MARKET_IDS = [
  'fdv_usd',
  'liquidity_usd',
  'volume_24h_usd',
  'buys_24h',
  'sells_24h',
  'unique_traders_24h',
];

/** GeckoTerminal does not publish its score bands, so these are ours. */
const trustBand = (
  score: number,
): readonly [string, 'good' | 'warn' | 'bad'] =>
  score >= 70
    ? ['High', 'good']
    : score >= 40
      ? ['Medium', 'warn']
      : ['Low', 'bad'];

function Cell({ figure }: { readonly figure: Figure }) {
  const [band, tone] = trustBand(figure.value);
  return (
    <div
      class="cell"
      data-figure={figure.id}
      title={`Source: ${sourceTitle(figure.source)}`}
    >
      <dt
        class={HINTS[figure.id] ? 'hint' : undefined}
        title={HINTS[figure.id]}
      >
        {KNOWN_LABELS[figure.id] ?? figure.label}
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
          <FigureValue figure={figure} mark={false} />
        )}
        {figure.id === 'top10_holder_share_pct' &&
          figure.value > HIGH_TOP10_PCT && (
            <span class="flag bad" title={HIGH_RULE}>
              High
            </span>
          )}
      </dd>
    </div>
  );
}

function Group(props: {
  readonly title: string;
  readonly figures: readonly Figure[];
  readonly skipped: readonly string[];
}) {
  const { title, figures, skipped } = props;
  if (figures.length === 0 && skipped.length === 0) return null;
  return (
    <>
      <h3>{title}</h3>
      <dl class="grid">
        {figures.map((figure) => (
          <Cell key={figure.id} figure={figure} />
        ))}
        {skipped.map((id) => (
          <div class="cell skipped" key={id}>
            <dt>{KNOWN_LABELS[id] ?? id.replaceAll('_', ' ')}</dt>
            <dd>not available from CoinGecko</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function CopyMint({ mint }: { readonly mint: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      class="ghost"
      aria-label="Copy the mint address"
      onClick={() => {
        void navigator.clipboard.writeText(mint).then(() => {
          setCopied(true);
        });
      }}
    >
      {copied ? 'Copied' : 'Copy mint'}
    </button>
  );
}

export function MirrorView(props: {
  readonly mirror: Mirror;
  readonly fetchFn: typeof fetch;
  readonly onRefresh?: () => void;
}) {
  const { mirror, fetchFn, onRefresh } = props;
  const title = mirror.name ?? mirror.symbol ?? 'Unnamed token';
  const byId = new Map(mirror.figures.map((f) => [f.id, f]));
  const price = byId.get('price_usd');
  const change = byId.get('price_change_24h_pct');
  const rest = mirror.figures.filter((f) => !HEADLINE.includes(f.id));
  const skipped = mirror.skipped.filter((id) => !HEADLINE.includes(id));
  const chart = mirror.chart ?? null;
  const oldest = [
    ...mirror.figures.map((f) => f.source.fetchedAt),
    ...(chart ? [chart.source.fetchedAt] : []),
  ].sort()[0];
  const headline = HEADLINE.map((id) => byId.get(id)).filter(
    (f): f is Figure => f !== undefined,
  );
  const mainPool = mirror.mainPool?.address ?? null;
  return (
    <section class="token-top" aria-labelledby="mirror-h">
      <div class="token">
        {mirror.image !== null && (
          <img src={mirror.image} alt="" width="64" height="64" />
        )}
        <div class="who">
          <h2 id="mirror-h">
            {title}
            {mirror.symbol !== null &&
              mirror.name !== null &&
              mirror.symbol !== mirror.name && (
                <span class="sym">{mirror.symbol.toUpperCase()}</span>
              )}
          </h2>
          <Pills mirror={mirror} />
        </div>
        <div class="token-tools">
          <code class="mint" title={mirror.mint}>
            {shortMint(mirror.mint)}
          </code>
          <CopyMint mint={mirror.mint} />
          <a
            class="button-link"
            href={sourcePage(mirror.mint, mainPool)}
            target="_blank"
            rel="noreferrer"
          >
            GeckoTerminal &#8599;
          </a>
        </div>
        {oldest !== undefined && (
          <p
            class="fresh muted"
            title="CoinGecko answers are kept for up to 10 minutes."
          >
            Updated {formatFetched(oldest)}
            {onRefresh && (
              <button type="button" class="ghost" onClick={onRefresh}>
                Refresh
              </button>
            )}
          </p>
        )}
      </div>
      <div class="dash">
        <div class="dash-main">
          <PriceCard
            mirror={mirror}
            fetchFn={fetchFn}
            price={price}
            change={change}
            headline={headline}
          />
        </div>
        <div class="dash-rail">
          <div class="card info-card">
            <Group
              title="Market"
              figures={rest.filter((f) => MARKET_IDS.includes(f.id))}
              skipped={skipped.filter((id) => MARKET_IDS.includes(id))}
            />
            <Group
              title="Token"
              figures={rest.filter((f) => !MARKET_IDS.includes(f.id))}
              skipped={skipped.filter((id) => !MARKET_IDS.includes(id))}
            />
            <p class="muted caption source-row">
              <SourcesMark
                line
                ariaLabel="Sources of the market figures"
                entries={rest.map((f) => ({
                  label: f.label,
                  source: f.source,
                }))}
              />
            </p>
          </div>
          {mirror.pools && (
            <MainPoolCard list={mirror.pools} mainPool={mainPool} />
          )}
        </div>
      </div>
      {mirror.activity && <TradingCard activity={mirror.activity} />}
      {mirror.pools && <PoolsCard list={mirror.pools} mainPool={mainPool} />}
    </section>
  );
}

export function NoPeers() {
  return (
    <p class="muted card">
      No peer rank: no launchpad was detected for this token, so there is no
      launch group to compare it with.
    </p>
  );
}

const STRIP_W = 320;
const STRIP_EDGE = 3;

/** One mark per ranked pool, worst at the left and best at the right, with ours picked out. */
function PoolStrip({ rank }: { readonly rank: Figure }) {
  const { outOf } = rank;
  if (outOf === undefined) return null;
  const at = (position: number) =>
    outOf > 1
      ? STRIP_EDGE + (position / (outOf - 1)) * (STRIP_W - 2 * STRIP_EDGE)
      : STRIP_W / 2;
  return (
    <svg
      class="strip"
      viewBox={`0 0 ${String(STRIP_W)} 20`}
      role="img"
      aria-label={`${rank.label}: rank ${String(rank.value)} of ${String(outOf)}`}
    >
      {Array.from({ length: outOf }, (_, i) => outOf - 1 - i).map((position) =>
        outOf - position === rank.value ? null : (
          <rect
            key={position}
            class="pool"
            x={at(position) - 0.75}
            y="5"
            width="1.5"
            height="10"
          />
        ),
      )}
      <rect
        class="ours"
        x={at(outOf - rank.value) - 2}
        y="0"
        width="4"
        height="20"
        rx="2"
      />
    </svg>
  );
}

export function CohortView({ cohort }: { readonly cohort: CohortResult }) {
  const { peers } = cohort;
  const field = cohort.ranks[0]?.outOf;
  const weakest = weakestRank(cohort.ranks);
  const hasIdle = cohort.ranks.some((rank) => {
    const median = cohort.medians[rank.id];
    return median !== undefined && isIdleMedian(median);
  });
  return (
    <section class="card" aria-labelledby="cohort-h">
      <h2 id="cohort-h">Against its peers</h2>
      <p>Ranked against {brand(peers.label)}.</p>
      <p class="muted">
        {field !== undefined &&
          `Ranks are out of ${String(field)} pools, ours included. `}
        Pools created {formatWindow(cohort.window.from, cohort.window.to)}. The
        window is the widest whose pools could all be read, up to 12 hours
        either side.
      </p>
      {cohort.status === 'too_small' ? (
        <p class="notice">
          Too few peers to rank this token fairly or give a peer median, so
          neither is shown.
        </p>
      ) : (
        <>
          <table class="bars">
            <thead>
              <tr>
                <th scope="col">Metric</th>
                <th scope="col">Ours</th>
                <th scope="col">Peer median</th>
                <th scope="col">Rank</th>
                <th scope="col">
                  {field === undefined
                    ? 'Position among the pools'
                    : `Where ours sits among ${String(field)} pools`}
                  <span class="scale" aria-hidden="true">
                    <span>Lowest</span>
                    <span>Best</span>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {cohort.ranks.map((rank) => {
                const median = cohort.medians[rank.id];
                const own = cohort.owns?.[rank.id];
                return (
                  <tr key={rank.id}>
                    <th
                      scope="row"
                      title={`Source: ${sourceTitle(rank.source)}`}
                    >
                      {rank.label}
                    </th>
                    <td data-label="Ours">
                      {own !== undefined && (
                        <FigureValue
                          figure={own}
                          change={own.unit === '%'}
                          mark={false}
                        />
                      )}
                    </td>
                    <td data-label="Peer median">
                      {median !== undefined && (
                        <FigureValue
                          figure={median}
                          change={median.unit === '%'}
                          mark={false}
                        />
                      )}
                    </td>
                    <td>
                      <span
                        class={rank === weakest ? 'badge weakest' : 'badge'}
                        aria-label={`Rank ${String(rank.value)}${rank.outOf === undefined ? '' : ` of ${String(rank.outOf)}`}`}
                      >
                        <strong>#{rank.value}</strong>
                      </span>
                      {rank === weakest && (
                        <span class="weak-tag">Weakest</span>
                      )}
                    </td>
                    <td>
                      <PoolStrip rank={rank} />
                      <span class="scale phone-scale" aria-hidden="true">
                        <span>Lowest</span>
                        <span>Best</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p class="muted caption source-row">
            <span>{hasIdle ? `Peer median 0: ${IDLE_PEERS}.` : ''}</span>
            <SourcesMark
              line
              ariaLabel="Sources of the peer comparison"
              entries={[
                { label: peers.label, source: peers.source },
                ...cohort.ranks.flatMap((rank) =>
                  [rank, cohort.owns?.[rank.id], cohort.medians[rank.id]]
                    .filter((f): f is Figure => f !== undefined)
                    .map((f) => ({ label: f.label, source: f.source })),
                ),
              ]}
            />
          </p>
        </>
      )}
    </section>
  );
}
