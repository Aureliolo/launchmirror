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
import {
  stripMarks,
  type CompareResult,
  type StripMark,
} from '../shared/compare';
import { MIN_ACTIVE_PEERS } from '../shared/rank';
import { sourcePage } from '../shared/evidence';
import { toSeries } from '../shared/chart';
import { ownFromMirror } from '../shared/cohort-align';
import {
  CurveProgress,
  DetailTabs,
  SafetyCard,
  SocialLinks,
} from './details-view';
import { PriceCard } from './price-chart';
import { MainPoolCard, PoolsCard, TradingCard } from './trading-view';
import { FigureValue, SourcesMark, sourceTitle } from './ui';

/** The 24h chart's candle length in seconds. */
const DAY_STEP = 900;

const KNOWN_LABELS: Readonly<Record<string, string>> = {
  price_usd: 'Price',
  fdv_usd: 'Fully diluted value',
  market_cap_usd: 'Market cap',
  price_sol: 'Price in SOL',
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

/** Token-wide totals sit in Market, main pool figures in the Main pool card, the rest in Token. */
const MARKET_IDS = [
  'fdv_usd',
  'market_cap_usd',
  'price_sol',
  'total_liquidity_usd',
  'total_volume_24h_usd',
];
const POOL_IDS = [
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
  const lastTradeAt =
    chart === null
      ? null
      : toSeries(chart, Date.parse(chart.source.fetchedAt) / 1000, DAY_STEP)
          .lastTrade;
  return (
    <section class="token-top" aria-labelledby="mirror-h">
      <div class="token">
        {mirror.image !== null && (
          <img src={mirror.image} alt="" width="64" height="64" />
        )}
        <div class="who">
          <h2 id="mirror-h">
            {title}
            {mirror.symbol !== null && (
              <span class="sym">{mirror.symbol.toUpperCase()}</span>
            )}
          </h2>
          <Pills mirror={mirror} />
          <SocialLinks links={mirror.links} />
          <CurveProgress mirror={mirror} />
        </div>
        <div class="token-tools">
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
          <DetailTabs mirror={mirror} fetchFn={fetchFn} />
        </div>
        <div class="dash-rail">
          <div class="card info-card">
            <Group
              title="Market, whole token"
              figures={rest.filter((f) => MARKET_IDS.includes(f.id))}
              skipped={skipped.filter((id) => MARKET_IDS.includes(id))}
            />
            <Group
              title="Token"
              figures={rest.filter(
                (f) => !MARKET_IDS.includes(f.id) && !POOL_IDS.includes(f.id),
              )}
              skipped={skipped.filter(
                (id) => !MARKET_IDS.includes(id) && !POOL_IDS.includes(id),
              )}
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
          <SafetyCard mirror={mirror} />
          {mirror.pools && (
            <MainPoolCard
              list={mirror.pools}
              mainPool={mainPool}
              mint={mirror.mint}
              figures={mirror.figures.filter((f) => POOL_IDS.includes(f.id))}
            />
          )}
        </div>
      </div>
      {mirror.activity && (
        <TradingCard activity={mirror.activity} lastTradeAt={lastTradeAt} />
      )}
      {mirror.pools && (
        <PoolsCard list={mirror.pools} mainPool={mainPool} mint={mirror.mint} />
      )}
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

/** Percent along the strip, inside its end margins. */
const along = (fraction: number): string =>
  `${String(((STRIP_EDGE + fraction * (STRIP_W - 2 * STRIP_EDGE)) / STRIP_W) * 100)}%`;

/** Labels sit in the first row that is clear of the one before, so close ones do not print over each other. */
function stripLabels(marks: readonly StripMark[]) {
  const all = [
    { key: 'median', label: 'Median', cls: 'median', at: 0.5 },
    ...marks.map((m, i) => ({
      key: m.address,
      label: m.name,
      cls: `peer s${String(i + 1)}`,
      at: m.at,
    })),
  ].sort((a, b) => a.at - b.at);
  const ends: number[] = [];
  return all.map((t) => {
    const free = ends.findIndex((end) => t.at - end >= 0.18);
    const row = free === -1 ? ends.length : free;
    ends[row] = t.at;
    return { ...t, row };
  });
}

/** One mark per ranked pool, worst at the left and best at the right, with ours picked out, the median and the side-by-side peers labelled. */
function PoolStrip({
  rank,
  marks,
}: {
  readonly rank: Figure;
  readonly marks: readonly StripMark[];
}) {
  const { outOf } = rank;
  if (outOf === undefined) return null;
  const at = (position: number) =>
    outOf > 1
      ? STRIP_EDGE + (position / (outOf - 1)) * (STRIP_W - 2 * STRIP_EDGE)
      : STRIP_W / 2;
  return (
    <div class="strip-box">
      <svg
        class="strip"
        viewBox={`0 0 ${String(STRIP_W)} 20`}
        role="img"
        aria-label={`${rank.label}: rank ${String(rank.value)} of ${String(outOf)}`}
      >
        {Array.from({ length: outOf }, (_, i) => outOf - 1 - i).map(
          (position) =>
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
      <span class="ticks" aria-hidden="true">
        {stripLabels(marks).map((t) => (
          <span
            key={t.key}
            class={`tick ${t.cls} row${String(t.row)}${t.at < 0.08 ? ' first' : t.at > 0.92 ? ' last' : ''}`}
            style={{ left: along(t.at) }}
          >
            {t.label}
          </span>
        ))}
      </span>
    </div>
  );
}

export function CohortView(props: {
  readonly cohort: CohortResult;
  readonly figures: readonly Figure[];
  readonly compare?: CompareResult | null;
}) {
  const cohort = ownFromMirror(props.cohort, props.figures);
  const compare = props.compare ?? null;
  const { peers, launched } = cohort;
  const idleCount = launched.value - peers.value;
  const field = cohort.ranks[0]?.outOf;
  const weakest = weakestRank(cohort.ranks);
  const hasIdle = cohort.ranks.some((rank) => {
    const median = cohort.medians[rank.id];
    return median !== undefined && isIdleMedian(median);
  });
  return (
    <section class="card" aria-labelledby="cohort-h">
      <h2 id="cohort-h">Against its peers</h2>
      <p>
        {cohort.status === 'too_small' && cohort.incomplete
          ? 'The list of pools launched beside ours was too long to read to the end, so ours was never reached.'
          : cohort.status === 'too_small'
            ? `Only ${String(peers.value)} of the ${String(launched.value)} pools launched beside ours traded in the last day.`
            : `Ranked against ${String(peers.value)} ${brand(cohort.dex)} pools that traded in the last day, out of ${String(launched.value)} launched beside it.`}
      </p>
      <p class="muted">
        {field !== undefined &&
          `Ranks are out of ${String(field)} pools, ours included. `}
        {idleCount > 0 &&
          `${String(idleCount)} ${idleCount === 1 ? 'pool' : 'pools'} with no trades in the last day ${idleCount === 1 ? 'is' : 'are'} left out. `}
        Pools created {formatWindow(cohort.window.from, cohort.window.to)}.
      </p>
      {cohort.status === 'too_small' ? (
        <p class="notice">
          {cohort.incomplete
            ? 'The read stopped before it reached our pool, so no rank or peer median is shown.'
            : `Fewer than ${String(MIN_ACTIVE_PEERS)} peers traded, too few to rank this token fairly or give a peer median, so neither is shown and no rank is claimed.`}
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
                        class="badge"
                        aria-label={`Rank ${String(rank.value)}${rank.outOf === undefined ? '' : ` of ${String(rank.outOf)}`}`}
                      >
                        <strong>#{rank.value}</strong>
                      </span>
                    </td>
                    <td>
                      <PoolStrip
                        rank={rank}
                        marks={
                          compare
                            ? stripMarks(compare, rank.id.split('.')[1] ?? '')
                            : []
                        }
                      />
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
          {weakest && (
            <p class="muted">
              Our lowest standing is {weakest.label.toLowerCase()}, at #
              {weakest.value} of {String(weakest.outOf)}.
            </p>
          )}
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
