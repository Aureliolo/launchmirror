import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import type { Figure } from '../shared/evidence';
import { getTrades, type Mirror, type CohortResult } from './api';
import { DEX_NAMES, dexName } from '../shared/format';
import {
  IDLE_PEERS,
  formatFetched,
  formatWindow,
  isIdleMedian,
} from '../shared/cohort-wording';
import { weakestRank } from '../shared/draft';
import {
  placeStripLabels,
  stripMarks,
  type CompareResult,
  type StripMark,
} from '../shared/compare';
import { MIN_LIVE_VOLUME_USD, stripAxis } from '../shared/rank';
import { sourcePage } from '../shared/evidence';
import { toSeries } from '../shared/chart';
import { ownFromMirror } from '../shared/cohort-align';
import {
  CurveProgress,
  DetailTabs,
  SAFETY_FIGURE_IDS,
  SafetyCard,
  SocialLinks,
} from './details-view';
import { PriceCard } from './price-chart';
import { Pane, ViewNav, useScrollCue, type ViewId } from './views';
import {
  formatAge,
  MainPoolCard,
  PoolsCard,
  quietRecent,
  TradingCard,
} from './trading-view';
import {
  FigureValue,
  SourcesMark,
  sourceTitle,
  useRemote,
  useWidth,
} from './ui';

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
};

/** The figures that lead the header. The market panel shows the rest. */
const HEADLINE = ['price_usd', 'price_change_24h_pct'];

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
const MARKET_IDS = ['fdv_usd', 'price_sol'];
/** The token-wide figures the header strip carries, so the rail does not repeat them. */
const STRIP = [
  ['market_cap_usd', 'Market cap'],
  ['total_liquidity_usd', 'Liquidity, all pools'],
  ['total_volume_24h_usd', 'Volume 24h, all pools'],
  ['holders_count', 'Holders'],
] as const;
const STRIP_IDS: readonly string[] = STRIP.map(([id]) => id);
const POOL_IDS = [
  'liquidity_usd',
  'volume_24h_usd',
  'buys_24h',
  'sells_24h',
  'unique_traders_24h',
];

function Cell({ figure }: { readonly figure: Figure }) {
  return (
    <div
      class="cell"
      data-figure={figure.id}
      title={`Source: ${sourceTitle(figure.source)}`}
    >
      <dt>{KNOWN_LABELS[figure.id] ?? figure.label}</dt>
      <dd>
        <FigureValue figure={figure} mark={false} />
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

/** Market cap, liquidity, volume, holders and token age, as the header of GeckoTerminal and DexScreener carry them. */
export function StatStrip({ mirror }: { readonly mirror: Mirror }) {
  const created = (mirror.pools?.pools ?? [])
    .map((p) => p.createdAt)
    .filter((at): at is string => at !== null)
    .sort()[0];
  const fetched = mirror.pools?.source.fetchedAt;
  return (
    <dl class="stat-strip">
      {STRIP.map(([id, name]) => {
        const own = mirror.figures.find((f) => f.id === id);
        const fallback =
          own === undefined && id === 'market_cap_usd'
            ? mirror.figures.find((f) => f.id === 'fdv_usd')
            : undefined;
        const figure = own ?? fallback;
        const label = fallback === undefined ? name : 'FDV';
        return (
          <div
            class="stat"
            key={id}
            data-figure={figure?.id ?? id}
            title={figure?.label}
          >
            <dt>{label}</dt>
            <dd>
              {figure === undefined ? (
                '-'
              ) : (
                <FigureValue figure={figure} mark={false} />
              )}
            </dd>
          </div>
        );
      })}
      {created !== undefined && fetched !== undefined && (
        <div
          class="stat"
          data-figure="age"
          title={`Counted to the time CoinGecko was read, ${formatFetched(fetched)}.`}
        >
          <dt>Age</dt>
          <dd>{formatAge(created, fetched)}</dd>
        </div>
      )}
    </dl>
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

/** The token header stays above every view. The other views arrive as children. */
export function MirrorView(props: {
  readonly mirror: Mirror;
  readonly fetchFn: typeof fetch;
  readonly view: ViewId;
  readonly available: readonly ViewId[];
  readonly onView: (id: ViewId) => void;
  readonly onRefresh?: () => void;
  readonly children?: ComponentChildren;
}) {
  const { mirror, fetchFn, view, available, onView, onRefresh, children } =
    props;
  const panes = useRef<HTMLDivElement>(null);
  useScrollCue(panes);
  const title = mirror.name ?? mirror.symbol ?? 'Unnamed token';
  const byId = new Map(mirror.figures.map((f) => [f.id, f]));
  const price = byId.get('price_usd');
  const change = byId.get('price_change_24h_pct');
  const inRail = (id: string) =>
    ![...HEADLINE, ...STRIP_IDS, ...SAFETY_FIGURE_IDS].includes(id);
  const rest = mirror.figures.filter((f) => inRail(f.id));
  const skipped = mirror.skipped.filter(inRail);
  const chart = mirror.chart ?? null;
  const oldest = [
    ...mirror.figures.map((f) => f.source.fetchedAt),
    ...(chart ? [chart.source.fetchedAt] : []),
  ].sort()[0];
  const headline = HEADLINE.map((id) => byId.get(id)).filter(
    (f): f is Figure => f !== undefined,
  );
  const mainPool = mirror.mainPool?.address ?? null;
  const series =
    chart === null
      ? null
      : toSeries(chart, Date.parse(chart.source.fetchedAt) / 1000, DAY_STEP);
  const quiet =
    (series !== null && series.real < series.points.length) ||
    quietRecent(mirror.activity?.windows ?? []);
  const [trades] = useRemote(quiet ? mainPool : null, () =>
    mainPool === null
      ? Promise.reject(new Error('no pool'))
      : getTrades(fetchFn, mirror.mint, mainPool),
  );
  const lastTradeAt =
    trades.status === 'ok' && trades.data.trades.length > 0
      ? Math.max(...trades.data.trades.map((t) => Date.parse(t.time))) / 1000
      : null;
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
        <StatStrip mirror={mirror} />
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
      <div class="shell">
        <ViewNav
          mint={mirror.mint}
          active={view}
          available={available}
          onSelect={onView}
        />
        <div class="panes" ref={panes}>
          <Pane id="overview" active={view}>
            <PriceCard
              mirror={mirror}
              fetchFn={fetchFn}
              price={price}
              change={change}
              headline={headline}
              lastTradeAt={lastTradeAt}
            />
            <div class="rail">
              <div class="card info-card">
                <Group
                  title="Market, whole token"
                  figures={rest.filter((f) => MARKET_IDS.includes(f.id))}
                  skipped={skipped.filter((id) => MARKET_IDS.includes(id))}
                />
                <Group
                  title="Token"
                  figures={rest.filter(
                    (f) =>
                      !MARKET_IDS.includes(f.id) && !POOL_IDS.includes(f.id),
                  )}
                  skipped={skipped.filter(
                    (id) => !MARKET_IDS.includes(id) && !POOL_IDS.includes(id),
                  )}
                />
                <p class="muted caption source-row">
                  <SourcesMark
                    line
                    ariaLabel="Sources of the market figures"
                    entries={[
                      ...rest,
                      ...mirror.figures.filter((f) => STRIP_IDS.includes(f.id)),
                    ].map((f) => ({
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
                  figures={mirror.figures.filter((f) =>
                    POOL_IDS.includes(f.id),
                  )}
                />
              )}
            </div>
          </Pane>
          <Pane id="trading" active={view}>
            <DetailTabs mirror={mirror} fetchFn={fetchFn} />
            {mirror.activity && (
              <TradingCard
                activity={mirror.activity}
                lastTradeAt={lastTradeAt}
              />
            )}
          </Pane>
          {mirror.pools && (
            <Pane id="pools" active={view}>
              <PoolsCard
                list={mirror.pools}
                mainPool={mainPool}
                mint={mirror.mint}
              />
            </Pane>
          )}
          {children}
        </div>
      </div>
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

const ROW_REM = 1.3;

/** Labels sit in the first row clear of the others at the strip's width on screen, so none touches another. */
function stripLabels(
  marks: readonly StripMark[],
  medianAt: number,
  stripPx: number,
) {
  const all = [
    { key: 'median', label: 'Median', cls: 'median', at: medianAt },
    ...marks.map((m, i) => ({
      key: m.address,
      label: m.name,
      cls: `peer s${String(i + 1)}`,
      at: m.at,
    })),
  ];
  const spots = placeStripLabels(
    all.map((t) => ({ key: t.key, text: t.label, at: t.at })),
    stripPx,
    STRIP_EDGE / STRIP_W,
  );
  return all.flatMap((t) => {
    const spot = spots.find((s) => s.key === t.key);
    return spot ? [{ ...t, row: spot.row, anchor: spot.anchor }] : [];
  });
}

/** One mark per ranked peer on a value axis, lowest at the left and highest at the right, with ours picked out, the median and the side-by-side peers labelled. */
function PoolStrip({
  rank,
  own,
  peerValues,
  median,
  marks,
}: {
  readonly rank: Figure;
  readonly own: Figure;
  readonly peerValues: readonly number[];
  readonly median: Figure | undefined;
  readonly marks: readonly StripMark[];
}) {
  const axis = stripAxis(
    [...peerValues, own.value],
    rank.id === 'cohort.priceChange24h.rank',
  );
  const at = (value: number) =>
    STRIP_EDGE + axis(value) * (STRIP_W - 2 * STRIP_EDGE);
  const { ref, width } = useWidth();
  const labels = stripLabels(marks, median ? axis(median.value) : 0.5, width);
  const rows = Math.max(2, ...labels.map((t) => t.row + 1));
  return (
    <div
      ref={ref}
      class="strip-box"
      style={{ paddingBottom: `${String(rows * ROW_REM + 0.2)}rem` }}
    >
      <svg
        class="strip"
        viewBox={`0 0 ${String(STRIP_W)} 20`}
        role="img"
        aria-label={`${rank.label}: rank ${String(rank.value)} of ${String(rank.outOf ?? peerValues.length + 1)}`}
      >
        {peerValues.map((value, i) => (
          <rect
            key={i}
            class="pool"
            x={at(value) - 0.75}
            y="5"
            width="1.5"
            height="10"
          />
        ))}
        <rect
          class="ours"
          x={at(own.value) - 2}
          y="0"
          width="4"
          height="20"
          rx="2"
        />
      </svg>
      <span class="ticks" aria-hidden="true">
        {labels.map((t) => (
          <span
            key={t.key}
            class={`tick ${t.cls}${t.anchor === 'start' ? ' first' : t.anchor === 'end' ? ' last' : ''}`}
            style={{
              left: along(t.at),
              bottom: `${String(t.row * ROW_REM)}rem`,
            }}
          >
            {t.label}
          </span>
        ))}
      </span>
    </div>
  );
}

const usd1k = (): string => `$${MIN_LIVE_VOLUME_USD.toLocaleString('en-US')}`;

/** One compact card when too few peers traded, in place of the rank table and the side-by-side comparison. */
function PeerNotice(props: {
  readonly cohort: CohortResult;
  readonly onWider?: ((halfMinutes: number) => void) | undefined;
}) {
  const { cohort, onWider } = props;
  const { peers, launched, wider } = cohort;
  const text = cohort.incomplete
    ? 'The list of pools launched beside it was too long to read to the end, so ours was never reached and there is no rank.'
    : launched.value === 0
      ? 'No other pools were launched beside it.'
      : peers.value === 0
        ? `None of the ${String(launched.value)} ${launched.value === 1 ? 'pool' : 'pools'} launched beside it traded ${usd1k()} or more in the last day.`
        : `Only ${String(peers.value)} of the ${String(launched.value)} pools launched beside it traded ${usd1k()} or more in the last day.`;
  return (
    <section class="card peer-notice" aria-labelledby="cohort-h">
      <h2 id="cohort-h">Against its peers</h2>
      <p class="notice">
        {text} {!cohort.incomplete && 'Too few peers traded to rank.'}
      </p>
      <p class="muted caption">
        Pools created {formatWindow(cohort.window.from, cohort.window.to)}. A
        peer counts once it trades {usd1k()} or more in a day.
      </p>
      {wider && onWider && (
        <button
          type="button"
          class="ghost"
          onClick={() => {
            onWider(wider.halfMinutes);
          }}
        >
          Try pools launched within {wider.label} either side
        </button>
      )}
    </section>
  );
}

export function CohortView(props: {
  readonly cohort: CohortResult;
  readonly figures: readonly Figure[];
  readonly compare?: CompareResult | null;
  readonly onWider?: (halfMinutes: number) => void;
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
  if (cohort.status === 'too_small')
    return <PeerNotice cohort={cohort} onWider={props.onWider} />;
  return (
    <section class="card" aria-labelledby="cohort-h">
      <h2 id="cohort-h">Against its peers</h2>
      <p>
        {`Ranked against ${String(peers.value)} ${brand(cohort.dex)} pools that traded ${usd1k()} or more in the last day, out of ${String(launched.value)} launched beside it.`}
      </p>
      <p class="muted">
        {field !== undefined &&
          `Ranks are out of ${String(field)} pools, ours included. `}
        {idleCount > 0 &&
          `${String(idleCount)} ${idleCount === 1 ? 'pool' : 'pools'} that traded less than ${usd1k()} in the last day ${idleCount === 1 ? 'is' : 'are'} left out. `}
        Pools created {formatWindow(cohort.window.from, cohort.window.to)}.
      </p>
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
                <span>Highest</span>
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {cohort.ranks.map((rank) => {
            const median = cohort.medians[rank.id];
            const own = cohort.owns?.[rank.id];
            const values = cohort.peerValues?.[rank.id];
            return (
              <tr key={rank.id}>
                <th scope="row" title={`Source: ${sourceTitle(rank.source)}`}>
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
                  {own !== undefined && values !== undefined && (
                    <PoolStrip
                      rank={rank}
                      own={own}
                      peerValues={values}
                      median={median}
                      marks={
                        compare
                          ? stripMarks(compare, rank.id.split('.')[1] ?? '')
                          : []
                      }
                    />
                  )}
                  <span class="scale phone-scale" aria-hidden="true">
                    <span>Lowest</span>
                    <span>Highest</span>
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
        <span>
          {hasIdle ? `Peer median 0: ${IDLE_PEERS}. ` : ''}
          Each strip is drawn by value, on a log scale where every figure is
          above zero, so a gap of 1,000 times shows as a gap.
        </span>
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
    </section>
  );
}
